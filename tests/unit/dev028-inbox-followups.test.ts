import { describe, expect, it, vi } from "vitest";
import { parseTaskText } from "../../src/domain/tasks/text-parser";
import type { AIProvider } from "../../src/server/ai/provider";
import { interpretInboxFollowup } from "../../src/server/ai/service";
import { clarificationQuestions } from "../../src/server/services/inbox-followups";

describe("待處理收件箱", () => {
  it("把學校多日工作解析成學業類別及可落庫估時", () => {
    const draft = parseTaskText(
      "這是學校RCM科的Assignment3，我大概需要3天完成",
      {
        now: new Date("2026-12-01T04:00:00Z"),
        timezone: "Asia/Hong_Kong",
      },
    );

    expect(draft.category).toBe("學業");
    expect(draft.originalEstimateMin).toBe(4_320);

    const threeMinutes = parseTaskText("學校Assignment3大概需要3分鐘完成", {
      now: new Date("2026-12-01T04:00:00Z"),
      timezone: "Asia/Hong_Kong",
    });
    expect(threeMinutes.originalEstimateMin).toBe(3);
  });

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
        commitment: "personal",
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
    expect(result.output.changes).toContain("估時更新為 3 小時（180 分鐘）");
  });

  it("從整段回答一次更新類別、承諾、估時及剩餘工時", async () => {
    const result = await interpretInboxFollowup({} as never, {
      task: {
        id: "11111111-1111-4111-8111-111111111111",
        title: "Assignment 3",
        description: null,
        category: null,
        commitment: "unaccepted",
        deadlineKind: "none",
        deadlineLocalDate: null,
        targetDate: null,
        originalEstimateMin: null,
        remainingMin: null,
      },
      itemType: "clarification",
      question: "這項工作應歸入哪個類別及需要多少時間？",
      response: "這是學校RCM科的Assignment3，我大概需要3天完成",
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
      now: new Date("2026-12-01T04:00:00Z"),
    });

    expect(result.output.patch).toMatchObject({
      category: "學業",
      commitment: "personal",
      originalEstimateMin: 4_320,
      remainingMin: 4_320,
    });
    expect(result.output.patch).not.toHaveProperty("description");
    expect(result.output.changes).toContain("估時更新為 3 日（4,320 分鐘）");
    expect(result.output.nextQuestion).toContain("實際截止日期");
  });

  it("AI 漏掉單位時仍由本地解析補齊，不把回答當成進度", async () => {
    const provider = {
      updateTask: vi.fn(async () => ({
        data: {
          taskId: "11111111-1111-4111-8111-111111111111",
          summary: "AI 辨識到這是學業工作。",
          patch: { category: "學業" },
          changes: ["類別更新為「學業」"],
          nextQuestion: null,
        },
        usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 },
        model: "deepseek-flash",
        promptVersion: "test-update",
        latencyMs: 40,
      })),
    } as unknown as AIProvider;
    const client = {
      rpc: vi.fn(async () => ({ data: { ok: true }, error: null })),
    };

    const result = await interpretInboxFollowup(client as never, {
      task: {
        id: "11111111-1111-4111-8111-111111111111",
        title: "Assignment 3",
        description: null,
        category: null,
        commitment: "unaccepted",
        deadlineKind: "none",
        deadlineLocalDate: null,
        targetDate: null,
        originalEstimateMin: null,
        remainingMin: null,
      },
      itemType: "clarification",
      question: "這項工作需要多少時間？",
      response: "這是學校RCM科的Assignment3，我大概需要3天完成",
      profile: { aiConsent: true, timezone: "Asia/Hong_Kong" },
      runtime: {
        enabled: true,
        configured: true,
        apiKey: "test-key",
        model: "deepseek-flash",
        baseUrl: "https://api.deepseek.com",
        timeoutMs: 8_000,
        dailyTokenLimit: 50_000,
        rateLimitPerMinute: 6,
      },
      provider,
      now: new Date("2026-12-01T04:00:00Z"),
    });

    expect(result.ai.used).toBe(true);
    expect(result.output.patch).toMatchObject({
      category: "學業",
      commitment: "personal",
      originalEstimateMin: 4_320,
      remainingMin: 4_320,
    });
    expect(result.output.patch).not.toHaveProperty("description");
  });

  it("回答追問的明確日期時會設為真實期限", async () => {
    const result = await interpretInboxFollowup({} as never, {
      task: {
        id: "11111111-1111-4111-8111-111111111111",
        title: "Assignment 3",
        description: null,
        category: "學業",
        commitment: "personal",
        deadlineKind: "none",
        deadlineLocalDate: null,
        targetDate: null,
        originalEstimateMin: 4_320,
        remainingMin: 4_320,
      },
      itemType: "clarification",
      question: "請補充實際截止日期。",
      response: "2026年12月20日",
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
      now: new Date("2026-12-01T04:00:00Z"),
    });

    expect(result.output.patch).toMatchObject({
      deadlineKind: "hard",
      deadlineLocalDate: "2026-12-20",
      targetDate: null,
    });
  });
});
