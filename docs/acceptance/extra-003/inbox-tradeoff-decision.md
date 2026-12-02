# Extra-003 風險取捨移至收件箱

此目錄保存使用者需要在收件箱決定取捨方案的桌面及手機畫面。

- `inbox-tradeoff-decision-desktop.png`：1440 × 900 viewport。
- `inbox-tradeoff-decision-mobile.png`：390 × 844 viewport。

流程由 `tests/e2e/overview.spec.ts` 使用隔離的本機 Supabase 測試帳戶產生。測試先開啟 `/overview`，確認只顯示數據統計且沒有承諾風險或方案卡，再前往 `/inbox` 核對三個取捨方案。選擇方案後會建立跟進行動，但不會自動修改任務期限、承諾、容量或工時。
