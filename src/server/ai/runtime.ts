export type AiRuntime = {
  enabled: boolean;
  configured: boolean;
  apiKey: string | null;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  dailyTokenLimit: number;
  rateLimitPerMinute: number;
};

const defaultDailyTokenLimit = 50_000;
const defaultRateLimitPerMinute = 6;
const defaultTimeoutMs = 8_000;

function positiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function aiRuntime(): AiRuntime {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim() || null;
  const enabled = process.env.AI_ENABLED === "true";
  return {
    enabled,
    configured: enabled && apiKey !== null,
    apiKey,
    model: process.env.DEEPSEEK_MODEL?.trim() || "deepseek-flash",
    baseUrl:
      process.env.DEEPSEEK_BASE_URL?.trim().replace(/\/+$/, "") ||
      "https://api.deepseek.com",
    timeoutMs: positiveInteger(process.env.AI_TIMEOUT_MS, defaultTimeoutMs),
    dailyTokenLimit: positiveInteger(
      process.env.AI_DAILY_TOKEN_LIMIT,
      defaultDailyTokenLimit,
    ),
    rateLimitPerMinute: positiveInteger(
      process.env.AI_RATE_LIMIT_PER_MINUTE,
      defaultRateLimitPerMinute,
    ),
  };
}

export function publicAiStatus(runtime: AiRuntime) {
  return {
    enabled: runtime.enabled,
    configured: runtime.configured,
    model: runtime.configured ? runtime.model : null,
    dailyTokenLimit: runtime.dailyTokenLimit,
    rateLimitPerMinute: runtime.rateLimitPerMinute,
  };
}
