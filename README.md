# FOCUS OS

目前已提供響應式專注首頁、個人登入、快速收件匣、一句話自動 AI／本地解析、任務管理、Google Calendar 忙碌時段判斷，以及完成任務或結束專注時保存進度。推薦只按任務優先度選擇，目前空檔只決定本次專注多久。規格及目前驗收紀錄見 [TRD](docs/TRD.md) 和 [項目進度](docs/項目進度.md)。

## 本機開發

使用 Node.js 24.22.3 LTS 及 pnpm 11.25.0。本次在 Apple Silicon Mac 的工作目錄安裝了獨立工具。於專案根目錄執行下列指令即可在目前 shell 選用該版本。

```sh
export PATH="$PWD/.tools/node-v24.22.3-darwin-arm64/bin:$PWD/.tools/pnpm/node_modules/.bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.tools/browsers"
pnpm exec node -p process.execPath
```

新環境請先安裝上述版本，再執行 `pnpm install --frozen-lockfile`。以 `pnpm dev` 啟動首頁。執行 `pnpm lint`、`pnpm typecheck`、`pnpm test` 及 `pnpm build` 進行基本檢查。以 `pnpm exec playwright install chromium` 安裝測試瀏覽器，再依下節啟動本機 Supabase 並執行桌面和手機尺寸測試。

## DEV-005 資料模型與寫入規則

Zod DTO、canonical request hash 與 API response 格式位於 `src/contracts/` 及 `src/lib/api/`；資料庫 migration 位於 `supabase/migrations/`。業務寫入先驗證 Supabase cookie session 與 owner allowlist，再以 authenticated client 呼叫會檢查 `auth.uid()` 的 PostgreSQL 函式。

所有私有表皆啟用 RLS，並以 `(user_id, id)` 複合外鍵防止跨帳戶關聯。寫入需要 UUID `Idempotency-Key`：

- 同一帳戶、同一 key、同一 canonical payload 回傳原始結果；
- 同一 key、不同 payload 回 `409 IDEMPOTENCY_CONFLICT`；
- 任務、容量及設定更新需要目前 `version`，舊版本回 `409 VERSION_CONFLICT` 並附最新版本；
- 未知容量與 `0` 分鐘是不同值；`0` 會原樣保存。

目前可用的 API：

| Method + Path | 行為 |
| --- | --- |
| `GET /api/v1/bootstrap` | profile、尚待後續節點實作的 session／assessment 空值及資料筆數 |
| `GET /api/v1/inbox` | 分頁、狀態及分類篩選 |
| `POST /api/v1/inbox` | 原子保存原文與冪等回執 |
| `PATCH /api/v1/inbox/:id` | 版本化更新工作、邀請、靈感或待整理分類 |
| `POST /api/v1/inbox/:id/parse` | 產生並保存可修改草稿；AI 失敗時保留原文並使用本地解析 |
| `POST /api/v1/inbox/:id/confirm` | 原子建立任務並把原文標記為已確認 |
| `GET /api/v1/tasks` | 分頁、文字、狀態、承諾及封存篩選 |
| `POST /api/v1/tasks` | 建立經驗證的任務草稿 |
| `GET/PATCH/DELETE /api/v1/tasks/:id` | 讀取、版本化更新及封存 |
| `POST /api/v1/tasks/:id/focus-outcome` | 完成任務，或保存未完成專注的進度文字 |
| `GET/PUT/DELETE /api/v1/availability/:localDate` | Legacy 可用時間 API；新推薦不再使用每日容量或手動工作分鐘 |
| `GET/PATCH /api/v1/settings` | 讀取及版本化更新個人設定 |
| `POST /api/v1/assessments/refresh` | 以目前任務、依賴、日曆忙碌區間與裝置重新建立或重用當日評估 |
| `POST /api/v1/decisions/recommend` | 回傳本地 deterministic 推薦；可帶入 expected snapshot 防止使用過期結果 |

本機 Supabase 啟動後，先套用 migration：

```sh
SUPABASE_TELEMETRY_DISABLED=1 SUPABASE_EXPERIMENTAL_STACK=1 pnpm exec supabase db push --local
```

雙帳戶 RLS、冪等回執、舊版本回 409、容量 `0` 與循環依賴可直接驗證：

```sh
pnpm test:data-integrity
pnpm test:inbox
SUPABASE_TELEMETRY_DISABLED=1 SUPABASE_EXPERIMENTAL_STACK=1 pnpm exec supabase db query --local -f tests/integration/audit-dev005.sql
```

API 的桌面及手機尺寸 E2E 由 `pnpm test:e2e` 執行。

## DEV-006 快速收件匣

`/focus` 在開始按鈕上方提供一句話快速記錄，原文立即保存到收件匣，不需要 AI、DeepSeek key 或日曆授權。`/inbox` 提供工作、邀請、靈感及待整理四類手動分類；使用者可稍後把原文確認為待管理任務，原文與連結會保留。分類及確認均使用版本控制與冪等回執。

DEV-006 的桌面及手機操作畫面保存在 [`docs/acceptance/dev-006/`](docs/acceptance/dev-006/)。

## DEV-007 任務管理

`/tasks` 可搜尋任務並編輯承諾、狀態、真實期限、非承諾目標日期、估時、剩餘工時及前置依賴。任務與依賴在同一個版本化資料庫交易中更新；循環依賴會在資料庫層被拒絕。封存採軟刪除，預設清單會隱藏任務，但歷史、依賴及已封存版本仍可重新顯示和核對。

任務更新沿用 `Idempotency-Key` 及伺服器版本。相同請求重送會回傳原結果，舊版本回 `409 VERSION_CONFLICT`；循環依賴回 `422 TASK_DEPENDENCY_CYCLE`。本機 Supabase 套用 migration 後可執行：

```sh
pnpm test:tasks
```

桌面及手機操作畫面保存在 [`docs/acceptance/dev-007/`](docs/acceptance/dev-007/)。每日容量表單已由後續日曆空檔政策取代。

## DEV-008 每日容量已退出使用流程

每日手動工作分鐘不再參與推薦。`/capacity` 只保留作舊書籤相容，會重新導向 `/focus`；設定頁也不再提供容量表單。Google Calendar 的忙碌時段只用於兩個用途：

- 判斷目前是否正在忙，正在忙時不允許開始新的工作 session。
- 計算現在到下一個行程的實際空檔，作為本次建議專注分鐘，不要求完成整項工作。

期限風險仍會使用未來日曆空檔作預測，但它不會因為一次空檔較短而排除更優先的任務。舊資料表及 migration 保留以免破壞已保存資料，但新快照不再讀取 `planned_minutes`、手動可用時段或手動忙碌區間。

## DEV-009–011 決策核心與 Focus 首頁

DEV-009 會先排除完成、取消、封存、未承諾、受阻、依賴未完成、尚未到最早開始時間及裝置不符的工作。目前空檔不會令高優先工作失去資格；即使只剩 30 分鐘而工作還需一小時，系統仍會推薦該工作，只把本次 session 裁短。

DEV-010 以剩餘工時、日曆空檔及真實期限做 deadline-first 模擬，並測試先做候選工作一個 chunk 會否令其他重要承諾由可行變成高風險。風險會保留 `unknown`，空白日曆使用的開放日假設會明確標示。排序固定使用風險帶、分數、期限、建立時間及 ID；目前時間不會令推薦或 snapshot hash 每 15 分鐘改變。

DEV-011 以 `(user_id, local_date)` 唯一鍵共用每日評估。相同快照的多個裝置請求會重用同一個 decision；任務或日曆忙碌區間改變時才建立新 decision。`/focus` 初次進入只顯示開始按鈕；按下後才呈現一項任務、建議原因、本次建議專注時間及查看詳細任務入口。目前正在日曆行程中時顯示等待狀態；工作中行程開始則提示但不自動停止。無 DeepSeek API key 仍可使用。

本機 Supabase 套用 migration 後可執行：

```sh
pnpm test:decision
```

桌面及手機操作畫面保存在 [`docs/acceptance/dev-011/`](docs/acceptance/dev-011/)。Google Calendar 正式同步與工作 session 仍分別屬 DEV-018 及後續節點。

## DEV-012–014 AI 服務、快速草稿與專注結果

AI 預設關閉。使用者需在 `/settings` 明確同意後，系統才會把必要的工作摘要送至 DeepSeek；候選清單、期限風險及帳戶權限仍由本地程式決定。任何超時、限流、空白、非法 JSON、未知任務 ID、超出目前空檔或格式不合規的回應，都會回到既有的 deterministic 推薦與本地微型步驟。

`/focus` 的一句話快速記錄會在保存原文後立即解析，自動填好任務類別、承諾、估時、實際日期及真實期限。使用者核對摘要後只按一次「建立這個任務」即可，不必另開任務表；AI 失敗時仍會用本地解析產生同一張可確認卡片。

`/inbox` 的「整理成草稿」會把原文轉成可修改的標題、說明、類別、承諾、估時及日期。相對日期會顯示實際日期供確認；「下星期五交報告」可存為真實期限草稿，只有「下星期五」則存成獨立建議目標日期。解析失敗不會丟失原文。

`/focus` 不再顯示任務分段建議。任務名稱下方會顯示一句根據期限風險、剩餘候選與容量生成的毒舌廣東話提醒，旁邊的「換句鬧我」會要求 AI 重新生成；提醒必須包含廣東話粗口並直接指向拖延行為，AI 太禮貌或格式不合規時會改用本地粗口句。建議原因則保持為一句短句。任務卡提供「完成任務」與「結束專注」；選擇結束但未完成時，必須輸入本次進度，系統會在資料庫交易中保存筆記而不改動任務狀態。選擇完成則把任務標記為 completed，並把剩餘工時設為 0。

伺服器設定：

```dotenv
AI_ENABLED=false
DEEPSEEK_API_KEY=
DEEPSEEK_MODEL=deepseek-flash
DEEPSEEK_BASE_URL=https://api.deepseek.com
AI_TIMEOUT_MS=8000
AI_DAILY_TOKEN_LIMIT=50000
AI_RATE_LIMIT_PER_MINUTE=6
```

套用 migration 後可執行：

```sh
pnpm test:ai
```

桌面及手機的草稿與本地備援畫面保存在 [`docs/acceptance/dev-012-014/`](docs/acceptance/dev-012-014/)。

## DEV-015–017 工作階段、回饋切換與跨裝置接續

`/focus` 的「開始專注」會建立伺服器權威工作階段。工作階段區只顯示一個中央計時器，不重複任務名稱、狀態標籤或建議分鐘。開始、暫停、恢復、結束及工時寫入均經交易式 RPC；同一帳戶以 partial unique index 保證最多一個未結束 session，兩部裝置同時開始只會得到同一個 session。第二部裝置必須明確接管，舊裝置使用過期版本繼續操作會收到 `409`。

計時器只顯示由資料庫 interval 與伺服器時間計算的時長，不以 `setInterval` 累加秒數。暫停會關閉目前 interval，恢復時建立新 interval；頁面重新整理、返回前景或重新連線後會重新取得伺服器狀態。離開或鎖屏不會自動暫停，但結束專注只需記錄本次進度；剩餘分鐘為選填，不再要求選擇結束狀態或另外確認長間隔。「完成任務」會直接完成，「結束專注」代表停止尚未完成的工作。

建議時間到達後會詢問繼續、回報部分完成、調整剩餘時間或結束。部分完成需要進度及更新後剩餘工時；受阻需要原因。切換工作會先顯示下一項候選及建議時間，只有再次確認才結束目前 session、記錄切換原因並開始新工作。

本機 Supabase 套用 migration 後可執行：

```sh
pnpm test:sessions
```

主要 session API：

| Method + Path | 行為 |
| --- | --- |
| `POST /api/v1/sessions/start` | 以推薦 decision、task、device 及目前 snapshot 開始或取回唯一 session |
| `GET /api/v1/sessions/active` | 讀取目前 active／paused session 及伺服器時間 |
| `GET /api/v1/sessions/:id` | 返回權威 session、intervals 及重新計算後秒數 |
| `POST /api/v1/sessions/:id/pause` | 關閉活動 interval 並暫停任務 |
| `POST /api/v1/sessions/:id/resume` | 開啟新 interval 並恢復任務 |
| `POST /api/v1/sessions/:id/takeover` | 更新 session 的持有裝置與版本 |
| `POST /api/v1/sessions/:id/feedback` | 記錄繼續、部分完成、受阻或估時調整 |
| `POST /api/v1/sessions/:id/finish` | 交易式結束 session、寫入工時、進度及任務狀態 |
| `POST /api/v1/decisions/:id/switch` | `confirm=false` 預覽；`confirm=true` 才切換 |

桌面及手機測試畫面保存在 [`docs/acceptance/dev-015-017/`](docs/acceptance/dev-015-017/)。Safari、真機鎖屏及 Realtime 仍為 `NOT RUN`。

## DEV-018–020 Google Calendar、風險取捨與估時校準

正式 Google Calendar 整合沿用 DEV-004 已驗證的 FreeBusy 路徑，只要求 `calendar.freebusy` 與 `calendar.calendarlist.readonly`。設定頁可連接 Google、重新讀取日曆清單、選擇最多 50 個來源、手動同步及撤銷連接。Refresh token 只在資料庫保存 AES-256-GCM 密文；Google 輪替 refresh token 時會重新加密保存最新值；access token 只存在伺服器程序記憶體。任何頁面或 API 都不回傳明文 token、authorization code、PKCE verifier 或 client secret。

同步會在每日首次開啟、設定頁手動操作或推薦請求指定時觸發。同一程序及資料庫層均有單飛保護；超過 50 個來源會分批 FreeBusy。部分來源失敗時，成功來源更新忙碌區段，失敗來源保留最近成功資料並標記 stale，不會被當成空閒。`invalid_grant`、限流、超時及網絡錯誤只影響日曆狀態，核心推薦仍可使用並明確標示日曆資料不完整。

`/overview` 以既有 deadline simulation 顯示承諾剩餘工時、短缺、資料不確定性及三個可行取捨：縮減範圍、增加可用時間或協商期限。選擇方案只建立 `pending_confirmation` 行動；期限、承諾、任務狀態及日曆不會被自動修改。已選方案會在重新整理後保留，顯示具體下一步及後果；確認方案後可轉入待處理收件箱，或直接取消。

同類工作累積至少 5 筆可靠完成樣本後，`estimation_profiles` 使用最近最多 20 筆 `actual / original` 的中位數，倍率限制於 1.0–3.0。取消、範圍變更、無效估算、少於 1 秒或無有效計時的樣本會排除。校準只影響新任務的 `adjusted_estimate_min`，不覆寫已確認的 `remaining_min`。

正式日曆同步的伺服器設定：

```dotenv
GOOGLE_CALENDAR_SYNC_ENABLED=true
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_OAUTH_REDIRECT_URI=http://localhost:3000/api/v1/calendar/google/callback
GOOGLE_TOKEN_ENCRYPTION_KEY=
```

`GOOGLE_TOKEN_ENCRYPTION_KEY` 必須是 32-byte 金鑰的 Base64。Google Cloud Console 的 Authorized redirect URI 必須與 `GOOGLE_OAUTH_REDIRECT_URI` 完全一致；正式整合使用 `/api/v1/calendar/google/callback`，不是 DEV-004 PoC 的 `/api/dev/google-calendar/callback`。

新增 API：

| Method + Path | 行為 |
| --- | --- |
| `POST /api/v1/calendar/google/connect` | 建立短效、單次、伺服器綁定的 Google OAuth state |
| `POST /api/v1/calendar/google/callback` | Google `form_post` callback；不以 Google 登入 FOCUS OS |
| `GET/PUT /api/v1/calendar/google/sources` | 讀取或版本化更新已選日曆 |
| `POST /api/v1/calendar/google/sync` | 手動或按需分批 FreeBusy 同步 |
| `GET /api/v1/calendar/status` | 同步狀態、最近成功、coverage 及來源錯誤 |
| `DELETE /api/v1/calendar/google/connection` | 撤銷 Google token 並清除忙碌區段 |
| `GET /api/v1/overview` | 承諾短缺、取捨方案、不確定性及估時檔案 |
| `POST /api/v1/tradeoffs/:id/select` | 建立待確認取捨行動，不修改任務承諾 |
| `POST /api/v1/tradeoffs/:id/resolve` | 將待確認方案轉入收件箱，或取消方案 |

本機 Supabase 套用 migration 後可執行：

```sh
pnpm test:calendar-risk-estimation
```

桌面及手機畫面保存在 [`docs/acceptance/dev-018-020/`](docs/acceptance/dev-018-020/)。真實 Google OAuth、Refresh token 更新與 Google 端撤銷需先補上上述環境設定；未完成前介面會顯示「設定未完成」，核心推薦仍會按未列入日曆的時間估算。

## 待處理收件箱與 AI 任務更新

取捨方案確認後會建立 `tradeoff_follow_up` 待處理項目並轉到 `/inbox`。快速紀錄建立任務後，系統會檢查缺少的估時、期限、類別及完成定義，建立最多 3 條 `clarification` 提問；同一個任務及問題不會重複建立。

使用者可在待處理收件箱回答自由文字或回報方案進展，例如「已經跟客戶溝通，同意推遲 2 天交，還需要 3 小時完成」。回覆經 Zod 及任務規則驗證後，AI 會更新有明確證據的任務標題、說明、類別、期限、估時或剩餘工時。AI 關閉、限流或格式錯誤時，本地規則仍會處理常見的估時、延期、類別及進度文字。

每次回答、AI 解讀、實際欄位 patch、更新前後任務版本都會保存於 `inbox_followup_updates`，並同步加入任務進度記錄。未能確認的資料會轉成下一條追問，不會猜測或虛構期限。已處理項目可由收件箱的「顯示已處理」重新核對。

新增 API：

| Method + Path | 行為 |
| --- | --- |
| `POST /api/v1/inbox/:id/follow-up` | 解讀回答、驗證 patch、交易式更新任務及跟進狀態 |

桌面及手機證據保存在 [`docs/acceptance/dev-028/`](docs/acceptance/dev-028/)。

## DEV-021–023 PWA、資料控制與 MVP 驗收

`/focus` 與 `/settings` 會註冊版本化 Service Worker；只快取不含私人資料的離線 shell 及靜態資產，不快取 API、Auth 或私人 SSR HTML。最近推薦摘要與原文 outbox 使用按帳戶隔離的 IndexedDB namespace。離線時可重新載入 `/offline.html` 查看上次推薦及保存原文；恢復連線或返回前景後以原始 UUID 重送，資料庫冪等回執保證只建立一筆收件匣項目。登出、帳戶切換或刪除帳戶時會清除本機私人快取。Vercel Functions 以 `vercel.json` 固定在東京 `hnd1`，與 Supabase 測試專案同區；AI 追問在建立任務回應後背景生成，不阻塞按鈕。

`/settings` 提供資料 JSON 下載。帳戶刪除要求重新輸入密碼及 `DELETE MY ACCOUNT`；已連接 Google 時先撤銷 token，撤銷失敗會阻止刪除。成功後以 Supabase Auth cascade 清除所有個人資料。

新增設定：

```dotenv
APP_ENV=local
APP_ORIGIN=http://localhost:3000
```

新增 API：

| Method + Path | 行為 |
| --- | --- |
| `GET /api/v1/export` | 下載不含 token／授權秘密的帳戶 JSON |
| `DELETE /api/v1/account` | 密碼重新驗證、Google 撤銷、Auth 帳戶 cascade 刪除 |

本機資料復原演練可執行：

```sh
pnpm test:backup
```

環境隔離、保留期限、備份證據、Vercel Preview 的 Shortcuts 憑證清理及尚未完成的實機／Production 檢查見 [部署與資料控制](docs/deployment.md)；完整 FR/T/NFR 矩陣見 [DEV-021–023 驗收](docs/acceptance/dev-021-023/README.md)。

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

## AUTH-001 Google 登入與 DEV-002 密碼備援

在專案根目錄使用已鎖定的 Supabase CLI 2.122.1。以下指令適用於 Apple Silicon Mac；CI 使用同一 CLI 的 Docker 執行環境。首次啟動需要下載服務。

```sh
export SUPABASE_EXPERIMENTAL_STACK=1
LC_ALL=en_US.UTF-8 pnpm exec supabase start --runtime native
pnpm exec supabase status
```

1. 開啟狀態輸出中的本機 Studio，在 Authentication → Users → Add user → Create new user 建立自己的電郵密碼帳戶並確認電郵。複製該使用者的 UUID。專案已關閉公開及匿名註冊。
2. 在 Google Cloud 建立一個專門給 Supabase 登入使用的 **FOCUS OS Login** Web OAuth client。它的 Authorized redirect URI 是 Supabase Auth callback，不是 FOCUS OS 的 `/auth/callback`，例如 `http://127.0.0.1:54321/auth/v1/callback`。在 Supabase Auth 的 Google provider 啟用該 client，並開啟 Manual Linking。若同時使用 Google Calendar，應另建 **FOCUS OS Calendar** OAuth client，不要把登入與日曆授權共用同一個 client。
3. 在 Supabase Auth 的 URL configuration 加入 FOCUS OS callback，例如 `http://localhost:3000/auth/callback**` 及測試 host。Production 使用完整 HTTPS host。`APP_ORIGIN` 必須與使用者實際開啟的 origin 完全一致。
4. 在專案根目錄建立 `.env.local`，設定：

```dotenv
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
FOCUS_OWNER_ID=
APP_ORIGIN=http://localhost:3000
AUTH_GOOGLE_ENABLED=true
AUTH_PASSWORD_FALLBACK_ENABLED=true
AUTH_REAUTH_SECRET=
AUTH_GOOGLE_LOGIN_CLIENT_ID=
AUTH_GOOGLE_LOGIN_CLIENT_SECRET=
```

`AUTH_GOOGLE_LOGIN_CLIENT_ID` 與 `AUTH_GOOGLE_LOGIN_CLIENT_SECRET` 只供本機 Supabase Google Login provider 使用，必須是獨立的 Login OAuth client，不可與 Calendar client 共用。`AUTH_REAUTH_SECRET` 只用於短期、單次帳戶刪除重新驗證，必須是 32-byte 金鑰的 Base64，可用 `openssl rand -base64 32` 產生，不可提交。`AUTH_PASSWORD_FALLBACK_ENABLED` 只在既有帳戶遷移及本機測試期間設為 `true`。
5. 以密碼備援登入一次，在 `/settings` 的「連接 Google 登入」把 Google identity 連到目前帳戶。完成後登出，再使用「使用 Google 登入」確認會回到同一個使用者 ID；既有任務、設定及日曆連接不會被搬移或重建。
6. 首次登入會先確認 IANA 時區，再進入 `/onboarding/calendar`。連結 Google Calendar 是獨立、可略過的授權；選「稍後在設定連接」後會直接前往 `/focus`，日曆失敗不會阻止登入或核心推薦。
7. 完成遷移後將 `AUTH_PASSWORD_FALLBACK_ENABLED=false`。此時登入頁只保留 Google，舊密碼登入及密碼刪除路徑亦停止提供；帳戶刪除改用 Google 重新驗證。
8. 啟動或重新啟動 `pnpm dev`，開啟 `/login`。設定頁提供登出，日曆可在日曆引導或 `/settings` 稍後連接。
9. 在本機服務運作期間執行 `pnpm build` 再執行 `pnpm test:e2e`。測試程式會建立互不相關的臨時 owner、啟動正式版網站，並於結束後清理測試帳戶。完成開發後可用 `SUPABASE_EXPERIMENTAL_STACK=1 pnpm exec supabase stop` 停止服務。

登入使用官方 SSR SDK 0.12.7 及 supabase-js 2.119.2。Google 登入使用 PKCE callback `/auth/callback`；callback 會再次核對 owner 或有效邀請會員資格。日曆 OAuth 仍使用獨立的 `/api/v1/calendar/google/callback`，不能用來登入 FOCUS OS。受保護頁面和寫入操作均由伺服器核對 Supabase 身分與存取資格。

### AUTH-002 邀請制 Google 自動開戶

Owner 登入後可在 `/settings` 的「允許新的 Google 帳戶首次登入」加入批准使用的 Google email。首次登入流程如下：

1. 新使用者按「使用 Google 登入」。
2. Supabase 建立新的 Auth identity。
3. `claim_account_invite` 核對已確認 email、pending invite 及 Google identity。
4. 只在三者都符合時接受邀請，沿用 trigger 建立的新 profile。
5. 使用者進入時區確認及可略過的 Calendar onboarding。

具備相同受邀 email 的密碼帳戶不能領取邀請；`GOOGLE_IDENTITY_REQUIRED` 會阻止 email-only 冒領。未受邀 Auth session 不能讀取 FOCUS OS 頁面或 API。

邀請管理需要只在伺服器使用的 `SUPABASE_SECRET_KEY`。本機 Supabase 設定保留 email/password provider 供既有帳戶登入，並開啟一般 sign-up 讓受邀 Google user 建立 identity。邀請 alpha 的已知限制是未受邀 email/password 仍可能在 Supabase Auth 建立無權限列；公開 launch 前應加入 `before_user_created` hook 作前置拒絕。
