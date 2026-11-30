# DEV-009–011 驗收畫面

此目錄保存每日評估與 Focus 首頁的桌面及手機尺寸畫面。

- `focus-desktop.png`：桌面推薦，顯示一項任務、下一步、理由、建議分鐘、完成條件、風險與容量來源。
- `focus-mobile.png`：手機尺寸推薦，驗證同一資訊層級與操作入口。

畫面由 `tests/e2e/focus.spec.ts` 使用隔離的本機 Supabase 測試帳戶產生；帳號在測試結束後刪除。
