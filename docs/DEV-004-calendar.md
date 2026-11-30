# DEV-004　Apple Calendar 實機驗收

## 2026-11-30 驗證結果

| 檢查 | 實際結果 |
| --- | --- |
| 兩個獨立 HTTPS 用戶端讀回同一份忙碌資料 | 本機合成測試 PASS。兩次 GET 都取得相同 UUID 與完整時段 |
| 權限與私隱 | 交換讀寫 token 回 401，加入行程標題回 422，當前快照保留 |
| 重送、取消與過期寫入 | 重送同一快照回原 UUID；空快照取代舊資料，重送較早快照回 409 |
| DST | 合成的紐約秋季兩個 01:30（UTC 偏移不同）可通過驗證並原樣讀回 |
| Mac 原生捷徑讀取指定日曆 | PASS。已從日曆選擇器選取「測試日曆」，執行「FOCUS OS 測試日曆筆數」成功，開始日期在未來 7 日的行程共 0 筆。僅輸出筆數 |
| iPhone 讀取、兩台裝置上傳與跨裝置讀回 | NOT RUN。尚待雙裝置的實際結果 |

接收器僅供 DEV-004 使用。每個程序代表單一測試者、單一來源、同一覆蓋範圍，記憶體保存最近一次成功快照。停止程序會清除快照並停止接受該組憑證。DEV-018 的持久化及來源相容性決策仍待真機證據。

## Vercel Preview 真機路徑

2026-11-30 已在指定的 Supabase 雲端測試專案執行初始化交易，建立快照表及寫入函式。交易提交後查詢回傳 `initialized_sources = 1`。Vercel 已成功建置 commit `655f7a1`，部署環境為 Preview，狀態為 Ready。已核對四項 Preview 專用變數。以無登入狀態從 Mac GET 快照網址，實際回傳 HTTP 302、text/plain；雲端資料寫入與讀回仍待驗證。[部署紀錄](https://vercel.com/hud-c/focus-os/8ECek1gMkuBYK1MGi4kbLcPMPwY6)

目標為 HudC 的 focus-os 專案。Preview 使用獨立的免費 Supabase 測試專案，僅供一個測試者和一個日曆來源。先在測試資料庫執行 [preview.sql](../tests/integration/calendar-spike/preview.sql)，再於 Vercel 的 Preview 環境設定 CALENDAR_TEST_SUPABASE_URL、CALENDAR_TEST_SUPABASE_SECRET（測試專案的 server secret）、CALENDAR_UPLOAD_HASH 與 CALENDAR_READ_HASH。兩個 hash 的產生方式見下節。資料列及寫入函式僅授權 service_role。端點只在 VERCEL_ENV 為 preview 時啟用。

兩台裝置沿用下方捷徑流程，網址分別使用同一 Preview 部署的 `/api/v1/calendar/ingest` 與 `/api/v1/calendar/snapshot`。若有 Vercel Deployment Protection，捷徑另需具權限的預覽存取方式。兩台先後上傳同一覆蓋範圍，核對每輪讀回的 snapshotId。本次 Preview 主機為 `focus-mp9r47y8z-hud-c.vercel.app`。雙裝置驗收待執行。

### 實機憑證與安全設定（2026-11-30）

既有憑證的用途標籤為 `DEV-004 Mac and iPhone calendar test`，位置是 HudC → focus-os → Settings → Deployment Protection → Protection Bypass for Automation。專案維持 Standard Protection。Vercel 將此項標示為 System Environment Variable，伺服器部署可取得該值。金鑰的技術範圍涵蓋 focus-os 各受保護部署，使用約定限於本人的 Mac 與 iPhone 測試捷徑。持有它可通過部署保護及部分平台安全檢查，未取得其他專案或 Vercel 帳戶管理權限。[Vercel 的權限說明](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation)

已評估更小範圍的方案。分享連結能把存取限於指定部署，但透過網址交付存取權，不符合本次 Header 要求。本機 HTTPS 接收器可驗證捷徑格式，但無法驗證 Vercel 到 Supabase 的路徑。使用專案級憑證時，兩台捷徑均固定連到本次部署的同一個 HTTPS 主機。[Vercel 分享連結](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/sharable-links)

| 憑證 | 目前儲存位置及用途 |
| --- | --- |
| Vercel 自動化憑證 | Vercel 專案設定。Mac 預留的 preview-access.txt 為空，一次性本機接收程式已停止。 |
| 日曆上傳／讀取 token | Mac 專案內的 `.tools/calendar-spike/device.env`，權限 0600，Git 忽略。Vercel Preview 保存兩個獨立的 SHA-256 雜湊。 |
| Supabase server secret | 位於 Supabase 及 Vercel Preview 敏感變數。由通過驗證的伺服器端點使用。裝置只需要上一列的對應日曆 token 及 Vercel 憑證。 |

**兩台裝置的操作。** 將三個裝置端測試值存入本人使用的加密密碼管理器，透過其加密同步在兩台裝置取用。捷徑執行時選取或輸入值，以變數填入「取得 URL 內容」的標頭。捷徑定義、分享副本、截圖與執行紀錄只保留變數名稱。目的地主機固定為 `focus-mp9r47y8z-hud-c.vercel.app`，兩個網址均無查詢參數。若跳到登入頁或其他網域即停止，勿向新位置重送標頭。

| 操作 | HTTP 路徑 | 必要 Header |
| --- | --- | --- |
| 上傳 | POST `/api/v1/calendar/ingest` | `x-vercel-protection-bypass` 取自 Vercel 測試項；`Authorization` 為 Bearer 加上上傳 token；`Content-Type` 為 application/json |
| 讀回 | GET `/api/v1/calendar/snapshot` | 同一 Vercel 標頭；`Authorization` 為 Bearer 加上讀取 token |

日曆端點在 Preview 驗證各自的 bearer、比對雜湊，再以 service_role 存取測試資料庫。該角色能略過 RLS，因此伺服器的 bearer 驗證也是必要的存取控制。快照表已啟用 RLS，anon 與 authenticated 的直接表權限及寫入函式權限已收回。FOCUS OS 私人頁面沿用既有帳戶驗證。

**收尾提醒。** 待 Mac／iPhone 雙向讀回驗收完成，在上述 Protection Bypass for Automation 頁依用途標籤撤銷這把 secret。使用舊標頭再讀一次，預期由 Vercel 拒絕或導向登入。停用日曆測試時一併移除 Preview 的讀寫雜湊並重新部署；核對仍可存取的舊部署。再清理密碼管理器和裝置上的測試值。驗收報告僅記錄 HTTP 狀態、快照 UUID、時段數及預期結果。真機驗收及撤銷驗證均待執行。

## 在 Mac 啟動接收器

使用 README 內的 Node 24 環境。先準備兩台裝置信任、且符合測試主機名稱的 TLS 憑證與私鑰。以下指令在同一個終端執行。兩個 token 分別放到上傳與讀回捷徑的 Authorization 標頭，只在本機查看或複製。伺服器環境只需 hash。

```sh
upload_token=$(openssl rand -base64 32 | tr '/+' '_-' | tr -d '=')
read_token=$(openssl rand -base64 32 | tr '/+' '_-' | tr -d '=')
export CALENDAR_UPLOAD_HASH=$(printf %s "$upload_token" | shasum -a 256 | cut -d' ' -f1)
export CALENDAR_READ_HASH=$(printf %s "$read_token" | shasum -a 256 | cut -d' ' -f1)
export CALENDAR_TLS_CERT=/path/to/test-host-cert.pem
export CALENDAR_TLS_KEY=/path/to/test-host-key.pem
export CALENDAR_HOST=0.0.0.0
node tests/integration/calendar-spike/receiver.mjs
```

預設連接埠 8443。兩台裝置在同一測試網絡使用同一主機名。以 Ctrl-C 停止。重跑本機合成測試時，將 CALENDAR_TLS_CERT 與 CALENDAR_TLS_KEY 指向含 localhost 主機名的測試憑證與私鑰，執行 `node --test tests/integration/calendar-spike/receiver.test.mjs`。

## 在「捷徑」建立兩個動作流程

1. 在兩台裝置選定同一個專用測試日曆。建立自訂測試事件並確認已同步。先固定起訖與 IANA 時區，兩台沿用同一段範圍。準備一筆落在範圍內及一筆橫跨起點的行程。
2. 「尋找日曆行程」依日曆篩選，保留開始早於 coverageEnd 且結束晚於 coverageStart 的行程。取消筆數上限。先決定是否納入全天事件，以及如何處理標示為 free 的行程。若該裝置或來源未提供所需屬性，記錄缺口並限用全為 busy 的專用測試日曆。
3. 逐項建立辭典，僅含匿名 UUID 型 key、ISO 8601 格式的 start、end（含 UTC 偏移）、布林值 allDay。每個事件實例一筆。此固定範圍測試每次完整取代，允許為本次實例生成隨機 UUID；重送須沿用原封包，包括各 UUID 與 generatedAt。
4. 依 TRD §9.1 建立外層辭典，schemaVersion 為數字 1，snapshotId 為新 UUID，timezone 為選定時區，coverageStart／coverageEnd 為固定起訖，generatedAt 為現在，intervals 為上述辭典陣列。授權失敗、中斷或無法辨認讀取結果時立即停止。只有確認讀取成功、確實零筆時才傳空陣列。
5. 用「取得 URL 內容」，以 POST 將 JSON 傳至 `https://測試主機:8443/calendar/ingest`，標頭 Authorization 為 `Bearer 上傳token`。顯示傳回的 snapshotId。首次依裝置提示授予日曆讀取及測試主機連線權限。
6. 第二個捷徑使用 GET 讀取 `https://測試主機:8443/calendar/snapshot`，標頭改用讀取 token。用「快速查看」顯示 UUID 與時段。Mac 上傳後，兩台各自讀回；再由 iPhone 上傳、兩台讀回。每輪核對 UUID、起訖、全天旗標與筆數。

## 真機紀錄

每輪記錄 OS 版本、來源類型、權限提示、是否由使用者手動觸發、預期與實際筆數、兩台讀回的 snapshotId。僅記錄合成測試資料。

| 真機案例 | 預期結果 |
| --- | --- |
| 指定 iCloud 日曆、另一帳戶來源、未選日曆 | 分別記錄前兩者可見性，未選者不進入快照 |
| 重複、跨日、DST、全天、free | 核對實例筆數、時刻、偏移及使用者選項 |
| 取消一筆、取消至零筆 | 兩台讀回同一份較新快照，取消的時段消失 |
| 撤銷日曆權限、離線 | 失敗可見，兩台恢復連線後仍可讀回先前成功快照 |
| 手動執行及可接受的觸發方式 | 記下使用者可接受的操作與裝置限制；PWA 開啟時自動同步尚待驗證 |

DEV-018 應以兩台真機結果判斷可採用的來源與觸發方式。無法匯入時沿用手動容量與忙碌區間的產品方案。
