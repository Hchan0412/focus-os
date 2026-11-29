# FOCUS OS

DEV-001 提供附示範資料的專注首頁及響應式導覽。規格及目前驗收紀錄見 [TRD](docs/TRD.md) 和 [項目進度](docs/項目進度.md)。

## 本機開發

使用 Node.js 24.22.3 LTS 及 pnpm 11.25.0。本次在 Apple Silicon Mac 的工作目錄安裝了獨立工具。於專案根目錄執行下列指令即可在目前 shell 選用該版本。

```sh
export PATH="$PWD/.tools/node-v24.22.3-darwin-arm64/bin:$PWD/.tools/pnpm/node_modules/.bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.tools/browsers"
pnpm exec node -p process.execPath
```

新環境請先安裝上述版本，再執行 `pnpm install --frozen-lockfile`。以 `pnpm dev` 啟動首頁。執行 `pnpm lint`、`pnpm typecheck`、`pnpm test` 及 `pnpm build` 進行基本檢查。以 `pnpm exec playwright install chromium` 安裝測試瀏覽器，再以 `pnpm test:e2e` 啟動桌面和手機視窗測試。
