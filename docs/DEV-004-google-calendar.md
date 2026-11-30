# DEV-004　Google Calendar 實作與驗收

## 2026-11-30 狀態

DEV-004 PASS。DEV-004 已由 Apple Shortcuts 改為 Google Calendar API v3 PoC；程式、自動化測試、真實 Google OAuth、CalendarList、FreeBusy、refresh token 更新、授權撤銷及 iPhone 實機讀回均已驗證。

Shortcuts 程式保留為凍結的 legacy fallback，不再是 DEV-004 的驗收路徑，也不得為它建立新的 Vercel Automation Bypass Secret。

## 已完成範圍

| 子項 | 實作與自動化結果 | 真實驗收 |
| --- | --- | --- |
| DEV-004A OAuth／FreeBusy | PASS：只要求 `calendar.freebusy` 與 `calendar.calendarlist.readonly`，使用 offline access、`prompt=consent`、PKCE S256、短效單次 state 及 `form_post` callback；無 refresh token 時拒絕連接 | PASS：真實授權成功，回傳 scopes 與要求一致 |
| DEV-004B 多日曆與時間 | PASS：CalendarList 分頁、明確來源選擇、FreeBusy 正規化、重疊合併、DST offset、部分來源失敗不視為空閒 | PASS：列出 4 個可選日曆；3 個可用日曆取得 6 個原始／合併後忙碌區間；節假日來源 `notFound` 被正確保留為失敗 |
| DEV-004C Token 更新與裝置 | PASS：強制 refresh token 更新、`invalid_grant` 重新授權提示、撤銷流程及 serverless-safe 加密 state／refresh Cookie | 真實 token 更新與撤銷 PASS；Mac 及 iPhone 均取得 6 個忙碌區間 |

自動化驗證結果：

- `pnpm lint`：PASS
- 直接 TypeScript 檢查：PASS
- `pnpm test`：4 個 test files、16 tests PASS
- Google Calendar client Node integration tests：5/5 PASS
- production build（webpack）：PASS
- PoC 桌面與手機 E2E：2/2 PASS
- 完整桌面與手機回歸 E2E：6/6 PASS
- 真實 `form_post` callback：PASS；開發伺服器 log 只有 `POST /api/dev/google-calendar/callback`，未出現 code 或 state
- Vercel serverless 加密 state 測試：PASS；使用加密 state 與無效 code 時回傳 `oauth_failed`，而非 `state` 無效
- iPhone Safari 實機：PASS；顯示 14 日 coverage、原始 6／合併後 6 個忙碌區間、Access token 更新 PASS，並正確顯示節假日來源 `notFound`

目前代理執行環境的預設 Turbopack build 會因禁止子程序綁定連接埠而 `FAIL`；同一版本改用 `next build --webpack` 已完整通過。此限制不影響程式編譯、型別、單元測試或 E2E 結果。

[桌面 PoC 畫面](acceptance/dev-004/setup-state-desktop.png) · [手機 PoC 畫面](acceptance/dev-004/setup-state-mobile.png)

截圖顯示尚未提供 Google Cloud credentials 時的安全設定狀態；連接按鈕在桌面及手機均直接可見。

[iPhone 實機 FreeBusy 與 token 更新結果](acceptance/dev-004/iphone-live.png)

客戶端測試可重跑：

```sh
pnpm test:google-calendar
```

## 安全邊界

- Google OAuth 與 Supabase 登入獨立；Google 授權只綁定目前在 FOCUS OS 登入的 owner。
- Callback 使用 `form_post`，以短效、單次、伺服器端 `state → owner` 交易綁定發起者；不依賴跨站 POST 的 SameSite cookie。
- 本機 PoC token 只存在單一 Node.js 程序記憶體；Vercel Preview 使用 AES-256-GCM 加密的 HttpOnly、Secure、SameSite=Lax Cookie 保存 refresh token，OAuth state 也以 AES-256-GCM 加密後由 Google 原樣回傳，讓不同 serverless 實例可完成同一流程。兩者都不寫入資料庫或 log。
- PoC 不顯示、回傳或記錄明文 access token、refresh token、client secret、authorization code 或 PKCE verifier；Google callback 使用 `form_post`，避免 code 出現在 request URL 與 access log。
- 頁面只顯示日曆名稱、時區、存取角色及繁忙區間；不讀取行程標題、說明、地點、與會者或附件。
- PoC 不包含 Calendar events insert、patch、delete，因此不能修改 Google Calendar。
- 程序重啟會清除連接，需要重新授權；正式 DEV-018 才加入加密資料庫儲存。

## 需要產品擁有人完成的 Google Cloud Console 設定

1. 開啟 [Google Cloud Console](https://console.cloud.google.com/)，建立或選用 FOCUS OS 專用的測試專案。
2. 在「API 和服務 → 程式庫」啟用 **Google Calendar API**。
3. 在「OAuth 同意畫面」設定應用名稱、支援電郵及開發者聯絡資料。個人測試可先使用 External／Testing，並把本人 Google 帳戶加入 Test users。
4. 在 OAuth consent screen 的 Data access 加入：
   - `https://www.googleapis.com/auth/calendar.freebusy`
   - `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
5. 建立 OAuth client，Application type 選 **Web application**。
6. 加入完全一致的 Authorized redirect URI：
   - 本機：`http://localhost:3000/api/dev/google-calendar/callback`
   - 若使用 `127.0.0.1` 或不使用 3000 port，必須使用實際 origin，不能更換成不同 host。
   - Vercel Preview：`https://<本次-preview-host>/api/dev/google-calendar/callback`
7. 複製 Client ID。若 Console 同時提供 Client secret，可以填入本機環境；目前 Web application 可能不提供 secret，PoC 會以 PKCE 完成授權，因此 secret 屬可選。不要把 secret 或 token 提交到 Git。
8. 在 `.env.local` 填寫：

```dotenv
GOOGLE_CALENDAR_POC_ENABLED=true
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_OAUTH_REDIRECT_URI=http://localhost:3000/api/dev/google-calendar/callback
```

External／Testing 狀態的 OAuth app 可能只獲發有效期 7 日的 refresh token。這是測試狀態限制，不是程式錯誤。

## 執行 PoC

```sh
pnpm dev
```

1. 登入 FOCUS OS owner 帳戶。
2. 前往 `/dev/google-calendar-poc`。
3. 按「連接 Google Calendar」，只同意上述兩個 scopes。
4. 選擇至少兩個日曆。建議在 Google Calendar 準備以下合成測試資料：
   - 兩個日曆上部分重疊的忙碌行程。
   - 一筆全天忙碌行程。
   - 一筆週期性行程。
   - 一筆跨午夜行程。
5. 按「同步所選日曆」，核對繁忙區間筆數及合併結果。
6. 按「更新 Token 並查詢」，應顯示「Token 更新與 FreeBusy 查詢皆成功」及「Access token 更新：PASS」。
7. 由 Mac 與 iPhone 載入 FOCUS OS 的同一個伺服器程序及同一 owner 帳戶，核對兩邊讀到的 coverage、筆數及合併時段一致。
8. 在 Apple Calendar 已加入同一個 Google 帳戶的前提下，核對測試事件確實在裝置可見；FOCUS OS 的事實來源仍是 Google API，不是 Apple Calendar 的本機副本。

## 撤銷驗收

1. 在 PoC 頁按「撤銷並清除 Google 連接」。
2. 重新整理，應回到「尚未連接」。
3. 到 Google 帳戶的「第三方應用程式與服務」核對 FOCUS OS 授權已撤銷。
4. 如需重新測試，重新連接即可。

## Preview 狀態

2026-11-30：Vercel CLI 已連結 `hud-c/focus-os`，Preview 沿用先前建立的 Supabase 測試專案、建立臨時 owner，固定測試 host 為 `https://focus-os-dev-004.vercel.app`。Google OAuth client 已加入該固定 host 的 test callback。Preview 設定只寫入 Preview，不修改 production。

測試期間曾暫時關閉 Vercel SSO 以允許 Google 的跨站 POST callback；完成後已恢復原本的 `all_except_custom_domains` 模式。另建的臨時 Vercel project 已刪除。

iPhone 實機結果與 Mac 結果一致：同一組可用日曆得到 6 個原始忙碌區間及 6 個合併後區間；節假日日曆的 `notFound` 被明確保留為來源失敗。DEV-004 已完成，可進入 DEV-005；正式持久化、正式來源設定與推薦整合仍屬 DEV-018。
