# DEV-025 任務同步至 Google Calendar

狀態：2026-12-02 產品擁有人最終驗收通過（香港時間）。

## 可核對結果

- 任務詳情顯示明確的日曆開始／結束時間、同步目的地及「已同步」狀態。
- 設定頁只列出具 owner／writer 權限的任務同步目的地。
- 第一次同步建立一個 Google event；修改任務後再次同步，回傳相同 `externalEventId`，確認使用 PATCH 更新而非重複建立。
- 同一 idempotency key 重送兩次仍回傳相同 event，沒有建立重複事件。
- 另一測試帳戶看不到 owner 任務；直接呼叫同步 RPC 回傳 `NOT_FOUND`。
- OAuth 實際授予 FreeBusy、CalendarList readonly 及 `calendar.events`；列出 4 個日曆，主要日曆可作任務同步目的地。
- 產品擁有人已在登入後確認任務頁、Google Calendar 同步狀態及設定目的地。

## 畫面

- [桌面任務同步](task-synced-desktop.png)
- [手機任務同步](task-synced-mobile.png)
- [桌面同步目的地](calendar-destination-desktop.png)
- [手機同步目的地](calendar-destination-mobile.png)

## 自動化與環境證據

- 隔離資料庫：`focus-os-test`
- Migrations `031`–`041` 已同步；`supabase db lint --linked` 沒有 schema errors，只保留 3 個既有 unused-variable warnings。
- `pnpm lint`：PASS。
- `pnpm exec tsc --noEmit`：PASS。
- `pnpm test:google-calendar`：6/6 PASS。
- 任務時區及 DST 測試：2/2 PASS。
- 桌面 1440 × 1000 及手機 390 × 844 viewport 截圖成功，沒有水平溢出。

## 已知限制

- 截圖使用 Preview production-rendered HTML 與 CSS；Chromium 在截圖時停用 client JavaScript，以避開 Vercel SSO 對個別靜態資產的阻擋。
- 手機畫面為 Chromium viewport，不是實體 iPhone。
- Google 同意及 callback 使用一次性本機轉送代理；正式部署仍需依正式主機設定 Google OAuth callback。
- `pnpm test` 及 Turbopack build 仍被本機原生 binary 的 macOS Team ID 簽章衝突阻擋；Vercel Preview production build 已 READY。
