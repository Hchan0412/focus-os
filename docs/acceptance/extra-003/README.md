# Extra-003 總覽數據統計與收件箱取捨驗收

此目錄保存 `/overview` 數據統計及 `/inbox` 取捨決定的桌面及手機尺寸畫面。

- `statistics-desktop.png`、`statistics-mobile.png`：總覽只顯示工時、圖表、工作紀錄及完成任務，不顯示承諾風險或取捨方案。
- `inbox-tradeoff-decision-desktop.png`、`inbox-tradeoff-decision-mobile.png`：承諾風險的三個處理方案在待處理收件箱中等待使用者決定。

畫面由 `tests/e2e/statistics.spec.ts` 及 `tests/e2e/overview.spec.ts` 使用隔離的本機 Supabase 測試帳戶產生。統計測試建立三筆分別位於近 7 日、近 30 日及近 1 年的已完成工作；取捨測試建立跨期限工作並核對方案沒有在總覽出現。

舊網址 `/overview/statistics` 會重新導向 `/overview`，確保數據統計只存在總覽頁。
