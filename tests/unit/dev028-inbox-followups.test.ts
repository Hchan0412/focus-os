import { describe, expect, it } from "vitest";
import { parseTaskText } from "../../src/domain/tasks/text-parser";
import { interpretInboxFollowup } from "../../src/server/ai/service";
import { clarificationQuestions } from "../../src/server/services/inbox-followups";

describe("待處理收件箱", () => {
  it("快速紀錄缺少估時、期限及完成定義時會建立 AI 追問", () => {
    const draft = parseTaskText("整理客戶資料", {
      now: new Date("2026-12-01T04:00:00Z"),
      timezone: "Asia/Hong_Kong",
    });
    const questions = clarificationQuestions(draft, "整理客戶資料");
    expect(questions.map((item) => item.field)).toEqual([
      "estimate",
      "deadline",
      "completion",
    ]);
    expect(questions[0].question).toContain("多少時間");
    expect(
      questions.every((item) => item.question.includes("整理客戶資料")),
    ).toBe(true);
  });

  it("AI 關閉時仍可用本地規則解讀推遲期限及補充估時", async () => {
    const result = await interpretInboxFollowup({} as never, {
      task: {
        id: "11111111-1111-4111-8111-111111111111",
        title: "客戶報告",
        description: null,
        category: "工作",
        deadlineKind: "hard",
        deadlineLocalDate: "2026-12-02",
        targetDate: null,
        originalEstimateMin: 120,
        remainingMin: 120,
      },
      itemType: "tradeoff_follow_up",
      question: "請更新方案進度及實際需要時間",
      response: "已經跟客戶溝通，同意推遲 2 天交，工作還需要 3 小時。",
      profile: { aiConsent: false, timezone: "Asia/Hong_Kong" },
      runtime: {
        enabled: false,
        configured: false,
        apiKey: null,
        model: "deepseek-flash",
        baseUrl: "https://api.deepseek.com",
        timeoutMs: 8_000,
        dailyTokenLimit: 50_000,
        rateLimitPerMinute: 6,
      },
    });
    expect(result.ai.used).toBe(false);
    expect(result.output.patch).toMatchObject({
      deadlineKind: "hard",
      deadlineLocalDate: "2026-12-04",
      originalEstimateMin: 180,
    });
    expect(result.output.changes).toContain("真實期限延後 2 天");
    expect(result.output.changes).toContain("估時更新為 180 分鐘");
  });
});
