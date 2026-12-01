import { z } from "zod";
import type {
  AiClarificationOutput,
  AiDecompositionOutput,
  AiNudgeOutput,
  AiParseOutput,
  AiRecommendationOutput,
  AiTaskUpdateOutput,
  AiUsage,
} from "@/contracts/ai";
import {
  aiClarificationOutput,
  aiDecompositionOutput,
  aiNudgeOutput,
  aiParseOutput,
  aiRecommendationOutput,
  aiTaskUpdateOutput,
} from "@/contracts/ai";
import type { Device } from "@/contracts/domain";
import type { RiskLevel as DecisionRiskLevel } from "@/domain/decision/types";
import {
  clarifyTaskSystemPrompt,
  decomposeSystemPrompt,
  nudgeSystemPrompt,
  parseTaskSystemPrompt,
  promptVersions,
  recommendSystemPrompt,
  updateTaskSystemPrompt,
} from "./prompts";
import type { AiRuntime } from "./runtime";

export type AiCallResult<T> = {
  data: T;
  usage: AiUsage;
  model: string;
  promptVersion: string;
  latencyMs: number;
};

export type AiErrorCode =
  | "timeout"
  | "rate_limited"
  | "unavailable"
  | "invalid_json"
  | "invalid_output"
  | "invalid_response"
  | "http_error";

export class AiProviderError extends Error {
  constructor(
    readonly code: AiErrorCode,
    readonly retryable: boolean,
    readonly latencyMs: number,
    readonly usage: AiUsage | null,
    readonly httpStatus: number | null = null,
    readonly retryAfterMs: number | null = null,
  ) {
    super(code);
  }
}

export type ParseTaskInput = {
  rawText: string;
  now: string;
  localDate: string;
  timezone: string;
};

export type RecommendationCandidate = {
  taskId: string;
  title: string;
  category: string | null;
  remainingMinutes: number | null;
  risk: DecisionRiskLevel;
  score: number;
  maxChunkMinutes: number;
  deadlineDate: string | null;
};

export type RecommendInput = {
  now: string;
  timezone: string;
  device: Device;
  availableMinutes: number | null;
  energy: "low" | "normal" | "high" | null;
  candidates: RecommendationCandidate[];
};

export type DecomposeInput = {
  taskId: string;
  title: string;
  category: string | null;
  remainingMinutes: number | null;
  risk: DecisionRiskLevel;
  availableMinutes: number | null;
  device: Device;
  energy: "low" | "normal" | "high" | null;
};

export type NudgeInput = {
  taskTitle: string;
  category: string | null;
  risk: DecisionRiskLevel;
  remainingMinutes: number | null;
  availableMinutes: number | null;
  candidateCount: number;
  nearestDeadline: string | null;
  previousNudge: string | null;
  variationSeed: string;
};

export type TaskUpdateInput = {
  taskId: string;
  task: {
    title: string;
    description: string | null;
    category: string | null;
    commitment: "unaccepted" | "personal" | "committed";
    deadlineKind: "none" | "hard" | "soft";
    deadlineLocalDate: string | null;
    targetDate: string | null;
    originalEstimateMin: number | null;
    remainingMin: number | null;
  };
  itemType: "tradeoff_follow_up" | "clarification";
  question: string;
  response: string;
  now: string;
  localDate: string;
  timezone: string;
};

export type ClarifyTaskInput = {
  taskId: string;
  title: string;
  description: string | null;
  category: string | null;
  deadlineKind: "none" | "hard" | "soft";
  deadlineLocalDate: string | null;
  targetDate: string | null;
  originalEstimateMin: number | null;
  missingFields: Array<"estimate" | "deadline" | "category" | "completion">;
  assumptions: string[];
  localDate: string;
  timezone: string;
};

export interface AIProvider {
  parseTask(input: ParseTaskInput): Promise<AiCallResult<AiParseOutput>>;
  recommend(
    input: RecommendInput,
  ): Promise<AiCallResult<AiRecommendationOutput>>;
  decompose(
    input: DecomposeInput,
  ): Promise<AiCallResult<AiDecompositionOutput>>;
  nudge(input: NudgeInput): Promise<AiCallResult<AiNudgeOutput>>;
  updateTask(input: TaskUpdateInput): Promise<AiCallResult<AiTaskUpdateOutput>>;
  clarifyTask(
    input: ClarifyTaskInput,
  ): Promise<AiCallResult<AiClarificationOutput>>;
}

type FetchLike = typeof fetch;

type ChatCompletion = {
  model?: unknown;
  usage?: unknown;
  choices?: Array<{
    finish_reason?: unknown;
    message?: { content?: unknown };
  }>;
};

const usageSchema = z
  .object({
    prompt_tokens: z.int().nonnegative(),
    completion_tokens: z.int().nonnegative(),
    total_tokens: z.int().nonnegative(),
  })
  .refine(
    (usage) =>
      usage.total_tokens === usage.prompt_tokens + usage.completion_tokens,
  );

function normalizedUsage(raw: unknown): AiUsage | null {
  const parsed = usageSchema.safeParse(raw);
  if (!parsed.success) return null;
  return {
    inputTokens: parsed.data.prompt_tokens,
    outputTokens: parsed.data.completion_tokens,
    totalTokens: parsed.data.total_tokens,
  };
}

function addUsage(left: AiUsage | null, right: AiUsage | null) {
  if (!left) return right;
  if (!right) return left;
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    totalTokens: left.totalTokens + right.totalTokens,
  };
}

function canRetry(error: AiProviderError) {
  return (
    error.retryable ||
    error.code === "invalid_json" ||
    error.code === "invalid_output"
  );
}

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function retryAfterMilliseconds(value: string | null) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? Math.max(0, instant - Date.now()) : null;
}

export class DeepSeekProvider implements AIProvider {
  private readonly fetchImpl: FetchLike;

  constructor(
    private readonly runtime: Pick<
      AiRuntime,
      "apiKey" | "baseUrl" | "model" | "timeoutMs"
    >,
    fetchImpl: FetchLike = fetch,
  ) {
    this.fetchImpl = fetchImpl;
  }

  parseTask(input: ParseTaskInput) {
    return this.completeJson(
      "parseTask",
      promptVersions.parseTask,
      parseTaskSystemPrompt,
      {
        currentDateTime: input.now,
        currentLocalDate: input.localDate,
        timezone: input.timezone,
        capturedText: input.rawText,
        outputSchema: {
          kind: "work|invitation|inspiration|unsorted",
          title: "string",
          description: "string|null",
          category: "string|null",
          commitmentDraft: "unaccepted|personal",
          deadlineDraft: { localDate: "YYYY-MM-DD", evidence: "string" },
          targetDateSuggestion: {
            localDate: "YYYY-MM-DD",
            reason: "string",
          },
          estimateMinutes: "integer|null",
          dateEvidence: "string|null",
          unknownFields: ["string"],
          assumptions: ["string"],
        },
        rules: [
          "deadlineDraft and targetDateSuggestion must not both be non-null",
          "use null when uncertain",
        ],
      },
      aiParseOutput,
      900,
    );
  }

  recommend(input: RecommendInput) {
    return this.completeJson(
      "recommend",
      promptVersions.recommend,
      recommendSystemPrompt,
      {
        now: input.now,
        timezone: input.timezone,
        device: input.device,
        availableMinutes: input.availableMinutes,
        energy: input.energy,
        candidates: input.candidates,
        workload: {
          candidateCount: input.candidates.length,
          nearestDeadline:
            input.candidates
              .map((candidate) => candidate.deadlineDate)
              .filter((date): date is string => date !== null)
              .sort()[0] ?? null,
        },
        constraints: {
          noFixedSchedule: true,
          noLeisureScheduling: true,
          maximumRecommendations: 1,
          microActionMinutes: { minimum: 1, maximum: 5 },
        },
        outputSchema: {
          kind: "recommendation",
          taskId: "UUID from candidates",
          nextAction: "string",
          suggestedMinutes: "integer 1-90",
          completionCriteria: "string",
          reason: "one short sentence",
          nudge: "one witty Cantonese colloquial sentence",
          microActions: [
            {
              text: "string",
              estimatedMinutes: "integer 1-5",
              completionCriteria: "string",
            },
          ],
        },
      },
      aiRecommendationOutput,
      650,
    );
  }

  decompose(input: DecomposeInput) {
    return this.completeJson(
      "decompose",
      promptVersions.decompose,
      decomposeSystemPrompt,
      {
        ...input,
        constraints: {
          microActionCount: { minimum: 1, maximum: 5 },
          microActionMinutes: { minimum: 1, maximum: 5 },
          mustUseSuppliedTaskId: true,
        },
        outputSchema: {
          taskId: "the supplied taskId",
          nextAction: "string",
          suggestedMinutes: "integer 1-5",
          completionCriteria: "string",
          microActions: [
            {
              text: "string",
              estimatedMinutes: "integer 1-5",
              completionCriteria: "string",
            },
          ],
        },
      },
      aiDecompositionOutput,
      650,
    );
  }

  nudge(input: NudgeInput) {
    return this.completeJson(
      "nudge",
      promptVersions.nudge,
      nudgeSystemPrompt,
      {
        ...input,
        constraints: {
          oneSentence: true,
          avoidPreviousWording: true,
          targetBehaviourOnly: true,
        },
        outputSchema: {
          nudge: "one sharp Cantonese sentence",
        },
      },
      aiNudgeOutput,
      260,
    );
  }

  updateTask(input: TaskUpdateInput) {
    return this.completeJson(
      "updateTask",
      promptVersions.updateTask,
      updateTaskSystemPrompt,
      {
        ...input,
        constraints: {
          mustUseSuppliedTaskId: true,
          patchOnlySuppliedFields: true,
          preserveUnmentionedFields: true,
        },
        outputSchema: {
          taskId: "the supplied taskId",
          summary: "string",
          patch: {
            title: "optional string",
            description: "optional string|null",
            category: "optional string|null",
            commitment: "optional unaccepted|personal|committed",
            deadlineKind: "optional none|hard|soft",
            deadlineLocalDate: "optional YYYY-MM-DD|null",
            targetDate: "optional YYYY-MM-DD|null",
            originalEstimateMin: "optional integer 0-1000000|null",
            remainingMin: "optional integer 0-1000000|null",
          },
          changes: ["string"],
          nextQuestion: "string|null",
        },
      },
      aiTaskUpdateOutput,
      900,
    );
  }

  clarifyTask(input: ClarifyTaskInput) {
    return this.completeJson(
      "clarifyTask",
      promptVersions.clarifyTask,
      clarifyTaskSystemPrompt,
      {
        ...input,
        constraints: {
          minimumQuestions: 1,
          maximumQuestions: 3,
          askOnlyMissingFields: true,
          uniqueWording: true,
          taskSpecificWording: true,
        },
        outputSchema: {
          questions: [
            {
              field: "estimate|deadline|category|completion|context",
              question: "one task-specific Traditional Chinese question",
            },
          ],
        },
      },
      aiClarificationOutput,
      600,
    );
  }

  private async completeJson<T>(
    operation: string,
    promptVersion: string,
    systemPrompt: string,
    input: unknown,
    schema: z.ZodType<T>,
    maximumTokens: number,
  ): Promise<AiCallResult<T>> {
    const startedAt = Date.now();
    const deadline = startedAt + this.runtime.timeoutMs;
    let totalUsage: AiUsage | null = null;
    let lastError: AiProviderError | null = null;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new AiProviderError(
          "timeout",
          false,
          Date.now() - startedAt,
          totalUsage,
        );
      }

      try {
        const result = await this.attempt<T>(
          operation,
          systemPrompt,
          input,
          schema,
          maximumTokens,
          deadline,
        );
        totalUsage = addUsage(totalUsage, result.usage) ?? result.usage;
        return {
          ...result,
          usage: totalUsage,
          promptVersion,
          latencyMs: Date.now() - startedAt,
        };
      } catch (error) {
        const providerError =
          error instanceof AiProviderError
            ? error
            : new AiProviderError(
                "unavailable",
                true,
                Date.now() - startedAt,
                totalUsage,
              );
        totalUsage = addUsage(totalUsage, providerError.usage);
        lastError = new AiProviderError(
          providerError.code,
          providerError.retryable,
          Date.now() - startedAt,
          totalUsage,
          providerError.httpStatus,
          providerError.retryAfterMs,
        );
        if (
          attempt === 1 ||
          !canRetry(lastError) ||
          deadline - Date.now() < 250
        )
          break;
        await wait(
          Math.min(
            lastError.retryAfterMs ?? 180,
            Math.max(0, deadline - Date.now()),
          ),
        );
      }
    }

    throw (
      lastError ??
      new AiProviderError(
        "unavailable",
        false,
        Date.now() - startedAt,
        totalUsage,
      )
    );
  }

  private async attempt<T>(
    _operation: string,
    systemPrompt: string,
    input: unknown,
    schema: z.ZodType<T>,
    maximumTokens: number,
    deadline: number,
  ) {
    if (!this.runtime.apiKey)
      throw new AiProviderError("unavailable", false, 0, null);
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      Math.max(1, deadline - Date.now()),
    );
    try {
      const response = await this.fetchImpl(
        `${this.runtime.baseUrl}/chat/completions`,
        {
          method: "POST",
          redirect: "error",
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${this.runtime.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: this.runtime.model,
            response_format: { type: "json_object" },
            thinking: { type: "disabled" },
            max_tokens: maximumTokens,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: JSON.stringify(input) },
            ],
          }),
        },
      );

      const responseText = await response.text();
      let responseBody: ChatCompletion;
      try {
        responseBody = JSON.parse(responseText) as ChatCompletion;
      } catch {
        throw new AiProviderError(
          "invalid_response",
          false,
          Date.now(),
          null,
          response.status,
        );
      }
      const usage = normalizedUsage(responseBody.usage);
      if (response.status === 429)
        throw new AiProviderError(
          "rate_limited",
          true,
          Date.now(),
          usage,
          429,
          retryAfterMilliseconds(response.headers.get("retry-after")),
        );
      if (response.status >= 500)
        throw new AiProviderError(
          "unavailable",
          true,
          Date.now(),
          usage,
          response.status,
        );
      if (!response.ok)
        throw new AiProviderError(
          "http_error",
          false,
          Date.now(),
          usage,
          response.status,
        );

      const choice = responseBody.choices?.[0];
      if (
        choice?.finish_reason !== "stop" ||
        typeof choice.message?.content !== "string" ||
        !choice.message.content.trim()
      )
        throw new AiProviderError(
          "invalid_response",
          false,
          Date.now(),
          usage,
          response.status,
        );

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(choice.message.content);
      } catch {
        throw new AiProviderError(
          "invalid_json",
          true,
          Date.now(),
          usage,
          response.status,
        );
      }
      const parsed = schema.safeParse(parsedJson);
      if (!parsed.success)
        throw new AiProviderError(
          "invalid_output",
          true,
          Date.now(),
          usage,
          response.status,
        );
      if (typeof responseBody.model !== "string" || !usage)
        throw new AiProviderError(
          "invalid_response",
          false,
          Date.now(),
          usage,
          response.status,
        );

      return {
        data: parsed.data,
        usage,
        model: responseBody.model,
      };
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      if (
        controller.signal.aborted ||
        (error instanceof Error && error.name === "AbortError")
      )
        throw new AiProviderError("timeout", false, Date.now(), null);
      throw new AiProviderError("unavailable", true, Date.now(), null);
    } finally {
      clearTimeout(timeout);
    }
  }
}
