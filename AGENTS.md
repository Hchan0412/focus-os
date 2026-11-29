# Repository Guidelines

## 工作規則

1. 刪除任何檔案前，先詢問使用者，取得同意後才可刪除。
2. 只執行使用者交代的工作。
3. 完成修改後自動存檔。

## Project Structure

FOCUS OS is a web-first task recommendation app. Start with [TRD.md](docs/TRD.md), the current development baseline. This checkout contains the specification only. The first implementation task, `DEV-001`, covers the responsive `/focus` shell, navigation, and development tooling.

Follow the planned layout in TRD §2.1 as each module is introduced.

- Put Next.js routes in `src/app/`, feature UI in `src/features/`, and shared components in `src/components/`.
- Keep recommendation and risk logic in `src/domain/`. Inject the clock and task snapshot so the same inputs produce the same recommendation.
- Define Zod schemas in `src/contracts/`. Keep provider calls in `src/server/` and database migrations in `supabase/migrations/`.
- Place PWA icons in `public/icons/` and shared test data in `tests/fixtures/`.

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

This checkout has no Git history to establish a message convention. Use a concise subject identifying the task, such as `DEV-001 Add responsive focus shell`. Keep each change within one verifiable phase. In the PR, link the relevant requirement IDs, summarize the change, and record commands run, results, and known limitations. Mark skipped checks `NOT RUN` and failures `FAIL` with the reason.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
