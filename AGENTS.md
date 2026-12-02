# Repository Guidelines

## 工作規則

1. 刪除任何檔案前，先詢問使用者，取得同意後才可刪除。
2. 只執行使用者交代的工作。
3. 完成修改後自動存檔。
4. 每項任務準備交付驗收前，使用「可視化驗收」技能（`$visual-acceptance`）評估是否有適合的可視化方案；若有，提供使用者可直接核對的成果與預期結果。
5. 每次詢問使用者是否「可以驗收」、「驗收通過」或要求其他形式的驗收確認前，必須先確認功能已有使用者可直接開啟並登入的測試環境，並在回覆中直接提供：(a) 完整且可點擊的網址；(b) 可用的測試帳號與密碼，或等價的登入方式；(c) 登入後的起始頁；(d) 必要的前置資料、權限或裝置條件；(e) 逐步操作；(f) 每步預期結果；(g) 必要時的重置方式。若只在本機執行，必須先啟動服務並提供可連線的本機網址及測試帳密；若網址另有存取限制，也必須提供相應的測試存取方式。不得只列測試結果、截圖、檔案連結或啟動指令。若無法提供可登入環境或相應憑證，不得詢問使用者驗收，應改為報告阻塞及需要的協助。測試憑證只可在本次對話提供，不得寫入 `AGENTS.md`、原始碼、Git、log 或任何提交內容。
6. 為提供上述可登入驗收環境，下列操作屬於使用者預先核准，不需再逐次詢問：建立或更新專用測試帳號；在該測試帳號下建立、更新或重置測試資料；啟動或重啟本機 Supabase 與網站服務；建立必要的本機網址及存取設定。上述操作只可影響隔離的測試帳號及測試資料，不得接觸正式資料、其他使用者資料或部署 production；測試憑證的安全限制仍適用第 5 項。
7. 當使用者明確最後確認「可以驗收」、「驗收通過」或同義指示時，完成下列自動收尾，不需再次詢問：更新 `docs/項目進度.md`、提交本次任務相關變更，並推送到目前 GitHub 分支。

8. 每次設計新頁面前，先閱讀專案根目錄的 [design.md](design.md)，並依其配色、字體、間距、元件、動效與響應式版面規範實作。

## Final Acceptance Workflow

Only start this workflow after the user explicitly gives final acceptance. Passing tests, screenshots, or a review request are not final acceptance by themselves.

When final acceptance is confirmed:

1. Update `docs/項目進度.md` before committing:
   - change the accepted task and completed sub-items to `[x]`;
   - update the completed-task count and next single task;
   - record the acceptance date in `Asia/Hong_Kong`;
   - summarize actual verification evidence, commands/tests, and known limitations;
   - mark skipped checks `NOT RUN` and failures `FAIL` with reasons.
2. Confirm no secrets, private credentials, generated deployment artifacts, or unrelated user changes are being committed.
3. Stage only files belonging to the accepted task, including `docs/項目進度.md`, and create one concise commit using the task ID, for example `DEV-004 Validate Google Calendar API`.
4. Push the current branch to its existing GitHub remote with a non-force `git push`. Do not create a PR or deploy production unless separately requested.
5. Report the commit hash, branch, push result, updated completion count, and next task. If push fails, report `NOT PUSHED`, include the reason, and do not claim the task is synced.

## Project Structure

FOCUS OS is a web-first task recommendation app. Start with [TRD.md](docs/TRD.md), the current development baseline. This checkout contains the specification only. The first implementation task, `DEV-001`, covers the responsive `/focus` shell, navigation, and development tooling.

Follow the planned layout in TRD §2.1 as each module is introduced.

- Put Next.js routes in `src/app/`, feature UI in `src/features/`, and shared components in `src/components/`.
- Keep recommendation and risk logic in `src/domain/`. Inject the clock and task snapshot so the same inputs produce the same recommendation.
- Define Zod schemas in `src/contracts/`. Keep provider calls in `src/server/` and database migrations in `supabase/migrations/`.
- Place PWA icons in `public/icons/` and shared test data in `tests/fixtures/`.

## Calendar Integration

- Google Calendar API v3 is the primary calendar provider. Keep its OAuth connection independent from Supabase authentication.
- Request only `calendar.freebusy` and `calendar.calendarlist.readonly` by default. FreeBusy is the source of truth for busy intervals; never add Google Calendar write operations.
- Never expose Google client secrets, authorization codes, access tokens, refresh tokens, or PKCE verifiers to the browser, Git, logs, analytics, support payloads, or DeepSeek.
- Keep provider access behind the CalendarProvider boundary so iCloud CalDAV or another provider can be added later.
- Apple Shortcuts is frozen as a legacy fallback. Do not extend it or create a new Vercel Automation Bypass Secret for it.
- DEV-004 uses process-memory tokens locally and an AES-256-GCM encrypted HttpOnly refresh-token cookie on Vercel Preview so state survives serverless invocations. Durable database token storage belongs to the later formal integration task; do not treat the PoC as production-ready.

## Development Commands

Build and test scripts become available during `DEV-001`. The TRD proposes pnpm. If adopted, pin its version alongside Node, commit the lockfile, and document the verified commands in the README. Suggested script names are:

- `pnpm dev` starts the local app for desktop and mobile viewport checks.
- `pnpm lint` checks style and `pnpm typecheck` checks strict TypeScript types.
- `pnpm test` runs unit tests. `pnpm build` creates the production build.

## Coding Style and Naming

Use strict TypeScript and English identifiers. Preserve Traditional Chinese when updating the TRD. Formatting and indentation are currently unspecified. When scaffolding, configure the formatter and linter together and apply their rules consistently.

## Testing Guidelines

Map test names to the acceptance scenarios in TRD §12. For example, a Vitest case for `T06` should verify that refreshing with the same snapshot preserves the recommendation. Put Vitest cases in `tests/unit/`, local Supabase checks in `tests/integration/`, and Playwright flows in `tests/e2e/`. Use the phase gates in §13 to determine required coverage. Verify iPhone PWA installation and lock-screen recovery on a real device.

## Commits and Pull Requests

Use a concise subject identifying the task, such as `DEV-001 Add responsive focus shell`. Keep each change within one verifiable phase. Include the relevant requirement IDs, summarize the change, and record commands run, results, and known limitations. Mark skipped checks `NOT RUN` and failures `FAIL` with the reason.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
