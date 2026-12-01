import { describe, expect, it } from "vitest";
import manifest from "../../src/app/manifest";
import { accountDeleteInput } from "../../src/contracts/data-control";
import {
  parseDeploymentConfig,
  verifyEnvironmentIsolation,
} from "../../src/contracts/deployment";
import { buildCachedRecommendation } from "../../src/features/pwa/cache-model";
import type { AssessmentEnvelope } from "../../src/server/services/assessments";

describe("DEV-021 private recommendation cache", () => {
  it("exposes the required installable manifest", () => {
    expect(manifest()).toMatchObject({
      name: "FOCUS OS",
      short_name: "Focus OS",
      start_url: "/focus",
      scope: "/",
      display: "standalone",
      icons: expect.arrayContaining([
        expect.objectContaining({ sizes: "192x192" }),
        expect.objectContaining({ sizes: "512x512" }),
        expect.objectContaining({ purpose: "maskable" }),
      ]),
    });
  });

  it("stores only the minimal recommendation fields and no task description", () => {
    const assessment = {
      calendar: { state: "ready" },
      result: {
        kind: "recommendation",
        decisionId: "decision-1",
        snapshotHash: "a".repeat(64),
        recommendation: {
          taskId: "task-1",
          taskTitle: "交客戶報告",
          reason: "真實期限最近，先完成一個可交付段落。",
          suggestedMinutes: 25,
          nudge: "唔好再拖，先寫第一段。",
          description: "客戶機密內容不應進入離線快取",
        },
      },
    } as unknown as AssessmentEnvelope;
    const cached = buildCachedRecommendation(
      assessment,
      "user-1",
      new Date("2026-12-01T04:00:00.000Z"),
    );
    expect(cached).toMatchObject({
      kind: "recommendation",
      userId: "user-1",
      taskId: "task-1",
      suggestedMinutes: 25,
    });
    expect(JSON.stringify(cached)).not.toContain("客戶機密內容");
    expect(JSON.stringify(cached)).not.toContain("description");
  });

  it("caches a no-action decision without inventing a task", () => {
    const assessment = {
      calendar: { state: "disabled" },
      result: { kind: "no_action", reason: "今日完成，沒有需要開始的工作。" },
    } as unknown as AssessmentEnvelope;
    expect(buildCachedRecommendation(assessment, "user-1")).toMatchObject({
      kind: "no_action",
      reason: "今日完成，沒有需要開始的工作。",
    });
  });
});

describe("DEV-022 data controls and environment isolation", () => {
  it("requires an exact destructive confirmation and a non-empty password", () => {
    expect(
      accountDeleteInput.safeParse({
        password: "local-test-password",
        confirmation: "DELETE MY ACCOUNT",
      }).success,
    ).toBe(true);
    expect(
      accountDeleteInput.safeParse({
        password: "local-test-password",
        confirmation: "delete my account",
      }).success,
    ).toBe(false);
    expect(
      accountDeleteInput.safeParse({
        password: "",
        confirmation: "DELETE MY ACCOUNT",
      }).success,
    ).toBe(false);
  });

  it("accepts a loopback test environment and rejects shared origins", () => {
    const testConfig = parseDeploymentConfig({
      APP_ENV: "test",
      APP_ORIGIN: "http://127.0.0.1:3100",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
      FOCUS_OWNER_ID: "11111111-1111-4111-8111-111111111111",
    });
    expect(testConfig.ok).toBe(true);
    if (!testConfig.ok) throw new Error(testConfig.problems.join("\n"));
    const productionConfig = {
      ...testConfig.config,
      environment: "production" as const,
      appOrigin: "https://focus.example.com",
      supabaseOrigin: "https://focus-data.example.com",
      ownerId: "22222222-2222-4222-8222-222222222222",
    };
    expect(
      verifyEnvironmentIsolation([testConfig.config, productionConfig]),
    ).toEqual({ ok: true, problems: [] });
    expect(
      verifyEnvironmentIsolation([
        testConfig.config,
        { ...productionConfig, supabaseOrigin: testConfig.config.appOrigin },
      ]).ok,
    ).toBe(false);
  });

  it("rejects production settings that point at localhost or HTTP", () => {
    const result = parseDeploymentConfig({
      APP_ENV: "production",
      APP_ORIGIN: "http://localhost:3000",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
      FOCUS_OWNER_ID: "11111111-1111-4111-8111-111111111111",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems.join(" ")).toContain("HTTPS");
  });
});
