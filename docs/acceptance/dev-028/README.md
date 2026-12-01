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
| 真實 DeepSeek `clarifyTask` | PASS；兩個不同任務產生不同、含任務內容的提問 |
| 真實 DeepSeek `updateTask` | PASS；回答「90 分鐘＋買禮物／寫生日卡」正確套用估時及完成條件 |
| 單元測試 | PASS, 81/81 |
| 整合測試 | PASS, 3/3 |
| 完整桌面＋手機 E2E | PASS, 28/28 |
| lint、typecheck、webpack production build | PASS |

## 畫面

- [AI 追問套用後，桌面](inbox-clarification-desktop.png)
- [AI 追問套用後，手機](inbox-clarification-mobile.png)
## 2026-12-01 AI 提問修正

原本的 clarification 建立流程只使用固定本地模板；即使 AI 已開啟，亦沒有獨立的問題生成步驟。現已新增 `clarifyTask` provider、Zod output、prompt version、AI budget 記錄及任務專屬 fallback。

實際測試：

- 「整理客戶季度簡報」→「針對『整理客戶季度簡報』，你預估需要多少時間才能完成一次整理並交付初版？」
- 「準備朋友生日驚喜」→「為了規劃朋友生日驚喜（例如構思驚喜形式、採買與當天佈置），你估計總共需要投入多少分鐘？」

The screenshot is intentionally excluded because the same page contained a
personal task title.

遠端測試專案的 AI 用量記錄顯示 `parseTask`、`clarifyTask`、`recommend` 及 `updateTask` 均為 `completed`。Preview 已設定 server-only `DEEPSEEK_API_KEY`、`AI_ENABLED=true` 及既有 token／rate limits。

## 已知限制

- E2E 仍使用本地 deterministic fallback；live DeepSeek 已驗證成功，但未量度正式 P95。
- Safari、iPhone 實機、staging／production migration 及部署為 `NOT RUN`。
