# FOCUS OS

DEV-001 提供附示範資料的專注首頁及響應式導覽。規格及目前驗收紀錄見 [TRD](docs/TRD.md) 和 [項目進度](docs/項目進度.md)。

## 本機開發

使用 Node.js 24.22.3 LTS 及 pnpm 11.25.0。本次在 Apple Silicon Mac 的工作目錄安裝了獨立工具。於專案根目錄執行下列指令即可在目前 shell 選用該版本。

```sh
export PATH="$PWD/.tools/node-v24.22.3-darwin-arm64/bin:$PWD/.tools/pnpm/node_modules/.bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.tools/browsers"
pnpm exec node -p process.execPath
```

新環境請先安裝上述版本，再執行 `pnpm install --frozen-lockfile`。以 `pnpm dev` 啟動首頁。執行 `pnpm lint`、`pnpm typecheck`、`pnpm test` 及 `pnpm build` 進行基本檢查。以 `pnpm exec playwright install chromium` 安裝測試瀏覽器，再依下節啟動本機 Supabase 並執行桌面和手機尺寸測試。

## DEV-004 Google Calendar PoC

PoC 頁面位於 `/dev/google-calendar-poc`，由 `GOOGLE_CALENDAR_POC_ENABLED=true` 啟用。它只要求 Google Calendar 的 FreeBusy 與 CalendarList read-only scopes。本機 token 保留於單一伺服器程序記憶體；Vercel Preview 因 serverless 執行特性，使用 AES-256-GCM 加密的 HttpOnly Cookie 保存 refresh token。兩者都不會把明文 token 寫入資料庫或瀏覽器可讀儲存。

先在 Google Cloud Console 啟用 Google Calendar API，建立 Web OAuth client，並將 `http://localhost:3000/api/dev/google-calendar/callback` 加入 Authorized redirect URI。接著在 `.env.local` 更新：

```dotenv
GOOGLE_CALENDAR_POC_ENABLED=true
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_OAUTH_REDIRECT_URI=http://localhost:3000/api/dev/google-calendar/callback
```

登入 FOCUS OS 後開啟 `/dev/google-calendar-poc`，連接 Google、選擇多個日曆，再按「同步所選日曆」或「更新 Token 並查詢」。完整設定、合成測試資料、Mac／iPhone 驗收及撤銷步驟見 [DEV-004 Google Calendar 驗收](docs/DEV-004-google-calendar.md)。

不呼叫 Google API 的 OAuth／CalendarList／FreeBusy 客戶端測試可執行 `pnpm test:google-calendar`。

## DEV-002 個人帳戶登入

在專案根目錄使用已鎖定的 Supabase CLI 2.122.1。以下指令適用於 Apple Silicon Mac；CI 使用同一 CLI 的 Docker 執行環境。首次啟動需要下載服務。

```sh
export SUPABASE_EXPERIMENTAL_STACK=1
LC_ALL=en_US.UTF-8 pnpm exec supabase start --runtime native
pnpm exec supabase status
```

1. 開啟狀態輸出中的本機 Studio，在 Authentication → Users → Add user → Create new user 建立自己的電郵密碼帳戶並確認電郵。複製該使用者的 UUID。專案已關閉公開及匿名註冊。
2. 在專案根目錄建立 `.env.local`，將 `NEXT_PUBLIC_SUPABASE_URL` 設為本機 Project URL，`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` 設為 Publishable key，`FOCUS_OWNER_ID` 設為上述 UUID。若已有環境檔，直接更新這三個欄位。管理員金鑰只用於本機帳戶管理。
3. 啟動或重新啟動 `pnpm dev`，開啟 `/focus`。首次登入後會進入設定頁，確認瀏覽器建議的 IANA 時區，或自行修改。時區存於該 Supabase 使用者的 metadata；再次登入會沿用已確認的值。設定頁也提供登出。
4. 在本機服務運作期間執行 `pnpm build` 再執行 `pnpm test:e2e`。測試程式會在本機建立兩個臨時帳戶、啟動獨立的正式版網站，並於結束後清理測試帳戶。完成開發後可用 `SUPABASE_EXPERIMENTAL_STACK=1 pnpm exec supabase stop` 停止服務。

登入使用官方 SSR SDK 0.12.7 及 supabase-js 2.119.2。受保護頁面和寫入操作均由伺服器核對 Supabase 身分與指定 UUID。DEV-002 僅使用 Auth；業務資料表與 RLS 的驗收屬 DEV-005。
