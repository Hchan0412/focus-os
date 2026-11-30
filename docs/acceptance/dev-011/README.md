# DEV-009–011 驗收畫面

此目錄保存每日評估與 Focus 首頁的桌面及手機尺寸畫面。

- `focus-start-desktop.png`、`focus-start-mobile.png`：按下開始前，開始按鈕上方提供一句話快速記錄，沒有其他推薦細節。
- `focus-desktop.png`、`focus-mobile.png`：按下開始後，只顯示當前任務、建議原因、預計完成時間及查看詳細任務按鈕。

畫面由 `tests/e2e/focus.spec.ts` 使用隔離的本機 Supabase 測試帳戶產生；帳號在測試結束後刪除。
