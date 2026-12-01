import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AiCallStatus, AiUsage } from "@/contracts/ai";
import { databaseProblem } from "@/server/repositories/mutations";
import type { AiRuntime } from "./runtime";

const reservedTokens = {
  parseTask: 900,
  recommend: 650,
  decompose: 650,
  nudge: 300,
  updateTask: 900,
  clarifyTask: 600,
} as const;

export type AiOperation = keyof typeof reservedTokens;

export class AiBudgetError extends Error {
  constructor(
    readonly code: "AI_RATE_LIMIT" | "AI_DAILY_LIMIT",
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(code);
  }
}

export async function reserveAiCall(
  client: SupabaseClient,
  options: {
    runtime: AiRuntime;
    operation: AiOperation;
    promptVersion: string;
    localDate: string;
  },
) {
  const requestId = randomUUID();
  const { data, error } = await client.rpc("reserve_ai_usage", {
    p_request_id: requestId,
    p_operation: options.operation,
    p_model: options.runtime.model,
    p_prompt_version: options.promptVersion,
    p_local_date: options.localDate,
    p_reserved_tokens: reservedTokens[options.operation],
    p_daily_token_limit: options.runtime.dailyTokenLimit,
    p_rate_limit_per_minute: options.runtime.rateLimitPerMinute,
  });
  if (error) throw databaseProblem(error);
  if (!data || typeof data !== "object")
    throw new AiBudgetError("AI_DAILY_LIMIT");
  const response = data as {
    ok?: unknown;
    code?: unknown;
    retryAfterSeconds?: unknown;
  };
  if (response.ok !== true) {
    if (response.code === "AI_RATE_LIMIT")
      throw new AiBudgetError(
        "AI_RATE_LIMIT",
        typeof response.retryAfterSeconds === "number"
          ? response.retryAfterSeconds
          : 60,
      );
    throw new AiBudgetError("AI_DAILY_LIMIT");
  }
  return requestId;
}

export async function finishAiCall(
  client: SupabaseClient,
  options: {
    requestId: string;
    status: AiCallStatus;
    usage: AiUsage | null;
    latencyMs: number;
    fallbackReason: string | null;
    decisionId?: string | null;
  },
) {
  const { data, error } = await client.rpc("finish_ai_usage", {
    p_request_id: options.requestId,
    p_status: options.status,
    p_input_tokens: options.usage?.inputTokens ?? 0,
    p_output_tokens: options.usage?.outputTokens ?? 0,
    p_latency_ms: options.latencyMs,
    p_fallback_reason: options.fallbackReason,
    p_decision_id: options.decisionId ?? null,
  });
  return !error && data?.ok === true;
}
