# 待處理收件箱與 AI 任務更新

Status: accepted by the product owner on 2026-12-01 as part of the DEV-019 workflow extension.

## 流程

- 取捨方案確認後，不再只停留在 `/overview`；系統建立 `tradeoff_follow_up` 項目並轉到待處理收件箱。
- 快速紀錄建立任務後，會就缺少的估時、期限、類別及完成定義建立最多 3 條 `clarification` 提問。
- 使用者回答後，AI 或本地規則只產生受支援的任務 patch；伺服器驗證版本及欄位後，以同一個資料庫交易更新任務、寫入任務進度與跟進歷史。
- 未能確認的資料會保留為下一條追問；已處理項目可用「顯示已處理」重新核對。

## 實際驗證

| 檢查 | 結果 |
| --- | --- |
| 取捨方案轉入收件箱 | PASS |
| 「推遲 2 天」更新真實期限 | PASS；`2026-12-01` → `2026-12-03` |
| 缺乏估時建立追問 | PASS |
| 回答「2 小時」更新估時 | PASS；`originalEstimateMin=120`、`adjustedEstimateMin=180` |
| AI 輸出格式及任務 ID 驗證 | PASS，mock provider 單元測試 |
| 單元測試 | PASS, 74/74 |
| 整合測試 | PASS, 3/3 |
| 完整桌面＋手機 E2E | PASS, 28/28 |
| lint、typecheck、webpack production build | PASS |

## 畫面

- [AI 追問套用後，桌面](inbox-clarification-desktop.png)
- [AI 追問套用後，手機](inbox-clarification-mobile.png)

## 已知限制

- E2E 使用本地 deterministic fallback；真實 DeepSeek `updateTask` 以 mock provider 驗證格式，未量度新的 live latency／P95。
- Safari、iPhone 實機、staging／production migration 及部署為 `NOT RUN`。
