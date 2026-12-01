import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type AiClarificationOutput,
  type AiMetadata,
  type AiTaskUpdateOutput,
  type AiUsage,
  type MicroActionSet,
  type ParsedInboxDraft,
  parsedInboxDraft,
} from "@/contracts/ai";
import type { Device, InboxKind } from "@/contracts/domain";
import { formatDateInTimeZone } from "@/domain/availability";
import type {
  DecisionResult,
  DecisionSnapshot,
  RecommendationDecision,
} from "@/domain/decision/types";
import { inferTaskCategory, parseTaskText } from "@/domain/tasks/text-parser";
import { promptVersions } from "./prompts";
import {
  type AIProvider,
  AiProviderError,
  type ClarifyTaskInput,
  type DecomposeInput,
  DeepSeekProvider,
  type NudgeInput,
  type RecommendationCandidate,
  type TaskUpdateInput,
} from "./provider";
import type { AiRuntime } from "./runtime";
import { AiBudgetError, finishAiCall, reserveAiCall } from "./usage";

type AiProfile = {
  aiConsent: boolean;
  timezone: string;
};

export type InboxAiSource = {
  id: string;
  rawText: string;
  kind: InboxKind;
};

export type FollowupTaskSnapshot = {
  id: string;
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

type ClarificationField = AiClarificationOutput["questions"][number]["field"];

export type GeneratedClarificationQuestion = {
  field: ClarificationField;
  question: string;
};

function disabledMetadata(reason: string): AiMetadata {
  return {
    requested: false,
    used: false,
    model: null,
    promptVersion: null,
    latencyMs: null,
    usage: null,
    fallbackReason: reason,
  };
}

function usedMetadata(options: {
  model: string;
  promptVersion: string;
  latencyMs: number;
  usage: AiUsage;
}): AiMetadata {
  return {
    requested: true,
    used: true,
    ...options,
    fallbackReason: null,
  };
}

function failedMetadata(options: {
  model: string;
  promptVersion: string;
  latencyMs: number;
  usage: AiUsage | null;
  reason: string;
}): AiMetadata {
  return {
    requested: true,
    used: false,
    model: options.model,
    promptVersion: options.promptVersion,
    latencyMs: options.latencyMs,
    usage: options.usage,
    fallbackReason: options.reason,
  };
}

function safeFallbackReason(error: unknown) {
  if (error instanceof AiBudgetError)
    return error.code === "AI_RATE_LIMIT"
      ? "AI 請求太頻繁，已改用本地結果。"
      : "已達今日 AI 用量上限，已改用本地結果。";
  if (error instanceof AiProviderError) {
    if (error.code === "timeout") return "AI 回應超時，已改用本地結果。";
    if (error.code === "rate_limited") return "AI 服務限流，已改用本地結果。";
    if (
      error.code === "invalid_json" ||
      error.code === "invalid_output" ||
      error.code === "invalid_response"
    )
      return "AI 輸出未通過格式驗證，已改用本地結果。";
    return "AI 服務暫時無法使用，已改用本地結果。";
  }
  return "AI 服務暫時無法使用，已改用本地結果。";
}

function addDays(localDate: string, days: number) {
  const [year, month, day] = localDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

const chineseDigits: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  兩: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

function parseSmallChineseNumber(value: string) {
  if (/^\d+$/.test(value)) return Number(value);
  if (value === "十") return 10;
  if (value.includes("十")) {
    const [tens, ones] = value.split("十");
    return (
      (tens ? (chineseDigits[tens] ?? 0) : 1) * 10 +
      (ones ? (chineseDigits[ones] ?? 0) : 0)
    );
  }
  return chineseDigits[value] ?? null;
}

function formatTaskDuration(minutes: number) {
  const formattedMinutes = minutes.toLocaleString("en-US");
  if (minutes % (24 * 60) === 0)
    return `${minutes / (24 * 60)} 日（${formattedMinutes} 分鐘）`;
  if (minutes % 60 === 0)
    return `${minutes / 60} 小時（${formattedMinutes} 分鐘）`;
  return `${formattedMinutes} 分鐘`;
}

function localFollowupUpdate(
  input: {
    task: FollowupTaskSnapshot;
    question: string;
    response: string;
    now: Date;
    timezone: string;
  },
  reason: string,
): { output: AiTaskUpdateOutput; ai: AiMetadata } {
  const patch: AiTaskUpdateOutput["patch"] = {};
  const changes: string[] = [];
  const response = input.response.trim();
  const delay =
    /(?:推遲|延後|延期|押後|delay(?:ed)?)[^\d一二兩三四五六七八九十]{0,8}(\d+|[一二兩三四五六七八九十]{1,3})\s*(天|日|days?)/i.exec(
      response,
    );
  let nextQuestion: string | null = null;

  if (delay) {
    const days = parseSmallChineseNumber(delay[1]);
    if (days != null && days > 0 && days <= 365) {
      if (input.task.deadlineKind !== "none" && input.task.deadlineLocalDate) {
        patch.deadlineLocalDate = addDays(input.task.deadlineLocalDate, days);
        patch.deadlineKind = input.task.deadlineKind;
        changes.push(`真實期限延後 ${days} 天`);
      } else if (input.task.targetDate) {
        patch.targetDate = addDays(input.task.targetDate, days);
        changes.push(`建議目標日期延後 ${days} 天`);
      }
    }
  }

  const parsedResponse = parseTaskText(response, {
    now: input.now,
    timezone: input.timezone,
  });
  const estimateMinutes = parsedResponse.originalEstimateMin;
  if (estimateMinutes != null) {
    patch.originalEstimateMin = estimateMinutes;
    if (input.task.remainingMin == null) patch.remainingMin = estimateMinutes;
    changes.push(`估時更新為 ${formatTaskDuration(estimateMinutes)}`);
  }

  const category = inferTaskCategory(response, "unsorted");
  if (category && category !== input.task.category) {
    patch.category = category;
    changes.push(`類別更新為「${category}」`);
  }

  const belongsToUser =
    /(屬於我(?:本人|自己)?|係我(?:本人|自己)?|我嘅|我的(?:工作|任務)|我(?:本人|自己)?[^，。！？]{0,12}(?:要|需要|負責|完成|做))/.test(
      response,
    );
  if (belongsToUser && input.task.commitment !== "personal") {
    patch.commitment = "personal";
    changes.push("承諾更新為「個人承諾」");
  }

  const asksForDeadline = /(哪一天|期限|日期|截止)/.test(input.question);
  const answersWithTargetIntent = /(目標|希望|打算|理想)/.test(response);
  if (
    parsedResponse.deadlineKind !== "none" &&
    parsedResponse.deadlineLocalDate
  ) {
    patch.deadlineKind = parsedResponse.deadlineKind;
    patch.deadlineLocalDate = parsedResponse.deadlineLocalDate;
    patch.targetDate = null;
    changes.push(`真實期限更新為 ${parsedResponse.deadlineLocalDate}`);
  } else if (
    asksForDeadline &&
    !answersWithTargetIntent &&
    parsedResponse.targetDate
  ) {
    patch.deadlineKind = "hard";
    patch.deadlineLocalDate = parsedResponse.targetDate;
    patch.targetDate = null;
    changes.push(`真實期限更新為 ${parsedResponse.targetDate}`);
  } else if (parsedResponse.targetDate && input.task.deadlineKind === "none") {
    patch.targetDate = parsedResponse.targetDate;
    changes.push(`建議目標日期更新為 ${parsedResponse.targetDate}`);
  }

  if (Object.keys(patch).length === 0) {
    changes.push("回覆已記錄，但沒有找到可安全自動更新的任務欄位");
  }

  const asksForEstimate =
    /(多久|多少時間|估時|幾小時|幾分鐘|幾天|多少天|時間)/.test(input.question);
  const impliesAcademicDeadline =
    /(assignment|功課|作業|論文|專題|project|課程|學校|學院|deadline|截止|提交)/i.test(
      response,
    );
  if (asksForEstimate && patch.originalEstimateMin == null)
    nextQuestion = "請再具體一點：這項工作大約需要多少分鐘、小時或日？";
  else if (
    asksForDeadline &&
    patch.deadlineLocalDate == null &&
    patch.targetDate == null
  )
    nextQuestion = "請提供明確日期，並說明它是真實期限還是建議目標日期。";
  else if (
    impliesAcademicDeadline &&
    input.task.deadlineKind === "none" &&
    patch.deadlineLocalDate == null
  )
    nextQuestion =
      "我已辨識這是需要按期限交付的工作。請補充實際截止日期；我會把期限類型設為真實期限。";

  return {
    output: {
      taskId: input.task.id,
      summary:
        changes.length > 0
          ? `已根據你的回覆${changes.join("、")}。`
          : "已記錄回覆，但仍需要更多資料才能更新任務。",
      patch,
      changes,
      nextQuestion,
    },
    ai: disabledMetadata(reason),
  };
}

function providerFor(
  runtime: AiRuntime,
  provider?: AIProvider,
): AIProvider | null {
  if (!runtime.configured) return null;
  return provider ?? new DeepSeekProvider(runtime);
}

function mergeParsedDraft(options: {
  rawText: string;
  now: Date;
  timezone: string;
  output: Awaited<ReturnType<AIProvider["parseTask"]>>["data"];
  metadata: AiMetadata;
}) {
  const fallback = parseTaskText(options.rawText, {
    now: options.now,
    timezone: options.timezone,
  });
  const softIntent = /(希望|想|目標|理想|打算)/.test(options.rawText);
  const fallbackHasDeadline = fallback.deadlineKind !== "none";
  const aiDeadline = options.output.deadlineDraft;
  const recognizedDate =
    fallback.deadlineLocalDate ?? fallback.targetDate ?? null;
  const deadlineKind = aiDeadline
    ? softIntent
      ? "soft"
      : "hard"
    : fallbackHasDeadline
      ? fallback.deadlineKind
      : "none";
  const deadlineLocalDate =
    aiDeadline || fallbackHasDeadline
      ? (recognizedDate ?? aiDeadline?.localDate ?? null)
      : null;
  const targetDate =
    deadlineKind === "none"
      ? (recognizedDate ??
        options.output.targetDateSuggestion?.localDate ??
        fallback.targetDate)
      : null;
  const assumptions = [
    ...options.output.assumptions,
    ...options.output.unknownFields.map((field) => `待確認：${field}`),
  ].slice(0, 10);
  if (targetDate && deadlineKind === "none")
    assumptions.push("目標日期由建議產生，不是真實期限。");
  if (deadlineKind !== "none") assumptions.push("請在建立任務前確認真實期限。");

  return parsedInboxDraft.parse({
    schemaVersion: 1,
    title: options.output.title,
    description: options.output.description,
    category: options.output.category ?? fallback.category,
    kind: options.output.kind,
    commitmentDraft: options.output.commitmentDraft,
    deadlineKind,
    deadlineLocalDate,
    targetDate,
    originalEstimateMin: options.output.estimateMinutes,
    dateEvidence:
      fallback.dateEvidence ??
      aiDeadline?.evidence ??
      options.output.targetDateSuggestion?.reason ??
      options.output.dateEvidence,
    assumptions: assumptions.slice(0, 10),
    source: "ai",
    ai: options.metadata,
  });
}

export async function parseInboxDraft(
  client: SupabaseClient,
  options: {
    item: InboxAiSource;
    profile: AiProfile;
    runtime: AiRuntime;
    now?: Date;
    provider?: AIProvider;
  },
): Promise<ParsedInboxDraft> {
  const now = options.now ?? new Date();
  const fallback = parseTaskText(options.item.rawText, {
    now,
    timezone: options.profile.timezone,
  });
  const provider = providerFor(options.runtime, options.provider);
  if (!provider) {
    return {
      ...fallback,
      kind:
        options.item.kind === "unsorted" ? fallback.kind : options.item.kind,
      ai: disabledMetadata(
        options.runtime.enabled
          ? "AI 服務尚未完成設定，使用本地解析。"
          : "AI 功能目前關閉，使用本地解析。",
      ),
    };
  }
  if (!options.profile.aiConsent) {
    return {
      ...fallback,
      kind:
        options.item.kind === "unsorted" ? fallback.kind : options.item.kind,
      ai: disabledMetadata("尚未同意傳送必要工作摘要至 AI，使用本地解析。"),
    };
  }

  const localDate = formatDateInTimeZone(now, options.profile.timezone);
  let requestId: string | null = null;
  try {
    requestId = await reserveAiCall(client, {
      runtime: options.runtime,
      operation: "parseTask",
      promptVersion: promptVersions.parseTask,
      localDate,
    });
    const result = await provider.parseTask({
      rawText: options.item.rawText,
      now: now.toISOString(),
      localDate,
      timezone: options.profile.timezone,
    });
    await finishAiCall(client, {
      requestId,
      status: "completed",
      usage: result.usage,
      latencyMs: result.latencyMs,
      fallbackReason: null,
    });
    return mergeParsedDraft({
      rawText: options.item.rawText,
      now,
      timezone: options.profile.timezone,
      output: result.data,
      metadata: usedMetadata({
        model: result.model,
        promptVersion: result.promptVersion,
        latencyMs: result.latencyMs,
        usage: result.usage,
      }),
    });
  } catch (error) {
    const reason = safeFallbackReason(error);
    if (requestId) {
      const providerError = error instanceof AiProviderError ? error : null;
      await finishAiCall(client, {
        requestId,
        status: "failed",
        usage: providerError?.usage ?? null,
        latencyMs: providerError?.latencyMs ?? 0,
        fallbackReason: reason,
      });
    }
    return {
      ...fallback,
      kind:
        options.item.kind === "unsorted" ? fallback.kind : options.item.kind,
      ai: failedMetadata({
        model: options.runtime.model,
        promptVersion: promptVersions.parseTask,
        latencyMs: error instanceof AiProviderError ? error.latencyMs : 0,
        usage: error instanceof AiProviderError ? error.usage : null,
        reason,
      }),
    };
  }
}

function validTaskUpdate(
  task: FollowupTaskSnapshot,
  output: AiTaskUpdateOutput,
) {
  if (output.taskId !== task.id) return false;
  const nextDeadlineKind = output.patch.deadlineKind ?? task.deadlineKind;
  const nextDeadlineDate =
    output.patch.deadlineLocalDate === undefined
      ? task.deadlineLocalDate
      : output.patch.deadlineLocalDate;
  const nextTargetDate =
    output.patch.targetDate === undefined
      ? task.targetDate
      : output.patch.targetDate;
  if (nextDeadlineKind !== "none" && !nextDeadlineDate) return false;
  if (nextDeadlineKind === "none" && nextDeadlineDate) return false;
  if (nextDeadlineKind !== "none" && nextTargetDate) return false;
  if (
    output.patch.originalEstimateMin != null &&
    (!Number.isInteger(output.patch.originalEstimateMin) ||
      output.patch.originalEstimateMin < 0)
  )
    return false;
  if (
    output.patch.remainingMin != null &&
    (!Number.isInteger(output.patch.remainingMin) ||
      output.patch.remainingMin < 0)
  )
    return false;
  return true;
}

export async function interpretInboxFollowup(
  client: SupabaseClient,
  options: {
    task: FollowupTaskSnapshot;
    itemType: "tradeoff_follow_up" | "clarification";
    question: string;
    response: string;
    profile: AiProfile;
    runtime: AiRuntime;
    provider?: AIProvider;
    now?: Date;
  },
): Promise<{ output: AiTaskUpdateOutput; ai: AiMetadata }> {
  const now = options.now ?? new Date();
  const fallback = localFollowupUpdate(
    {
      task: options.task,
      question: options.question,
      response: options.response,
      now,
      timezone: options.profile.timezone,
    },
    "AI 未使用，已用本地規則解讀回覆。",
  );
  const provider = providerFor(options.runtime, options.provider);
  if (!provider) return fallback;
  if (!options.profile.aiConsent)
    return localFollowupUpdate(
      {
        task: options.task,
        question: options.question,
        response: options.response,
        now,
        timezone: options.profile.timezone,
      },
      "尚未同意使用 AI，已用本地規則解讀回覆。",
    );

  const localDate = formatDateInTimeZone(now, options.profile.timezone);
  let requestId: string | null = null;
  try {
    requestId = await reserveAiCall(client, {
      runtime: options.runtime,
      operation: "updateTask",
      promptVersion: promptVersions.updateTask,
      localDate,
    });
    const input: TaskUpdateInput = {
      taskId: options.task.id,
      task: {
        title: options.task.title,
        description: options.task.description,
        category: options.task.category,
        commitment: options.task.commitment,
        deadlineKind: options.task.deadlineKind,
        deadlineLocalDate: options.task.deadlineLocalDate,
        targetDate: options.task.targetDate,
        originalEstimateMin: options.task.originalEstimateMin,
        remainingMin: options.task.remainingMin,
      },
      itemType: options.itemType,
      question: options.question,
      response: options.response,
      now: now.toISOString(),
      localDate,
      timezone: options.profile.timezone,
    };
    const result = await provider.updateTask(input);
    const mergedPatch = {
      ...result.data.patch,
      ...fallback.output.patch,
    };
    if (
      mergedPatch.deadlineKind !== undefined &&
      mergedPatch.deadlineKind !== "none"
    )
      mergedPatch.targetDate = null;
    const mergedOutput: AiTaskUpdateOutput = {
      ...result.data,
      patch: mergedPatch,
      changes: Array.from(
        new Set([...result.data.changes, ...fallback.output.changes]),
      ).slice(0, 10),
      nextQuestion: result.data.nextQuestion ?? fallback.output.nextQuestion,
    };
    if (!validTaskUpdate(options.task, mergedOutput))
      throw new AiProviderError(
        "invalid_output",
        false,
        result.latencyMs,
        result.usage,
      );
    await finishAiCall(client, {
      requestId,
      status: "completed",
      usage: result.usage,
      latencyMs: result.latencyMs,
      fallbackReason: null,
    });
    return {
      output: mergedOutput,
      ai: usedMetadata({
        model: result.model,
        promptVersion: result.promptVersion,
        latencyMs: result.latencyMs,
        usage: result.usage,
      }),
    };
  } catch (error) {
    const reason = safeFallbackReason(error);
    if (requestId) {
      const providerError = error instanceof AiProviderError ? error : null;
      await finishAiCall(client, {
        requestId,
        status: "failed",
        usage: providerError?.usage ?? null,
        latencyMs: providerError?.latencyMs ?? 0,
        fallbackReason: reason,
      });
    }
    return localFollowupUpdate(
      {
        task: options.task,
        question: options.question,
        response: options.response,
        now,
        timezone: options.profile.timezone,
      },
      `${reason} 已用本地規則解讀回覆。`,
    );
  }
}

function missingClarificationFields(
  task: FollowupTaskSnapshot,
): Array<"estimate" | "deadline" | "category" | "completion"> {
  const missing: Array<"estimate" | "deadline" | "category" | "completion"> =
    [];
  if (task.originalEstimateMin == null) missing.push("estimate");
  if (task.deadlineKind === "none" && task.targetDate == null)
    missing.push("deadline");
  if (!task.category?.trim()) missing.push("category");
  if (!task.description?.trim()) missing.push("completion");
  return missing;
}

export async function generateClarificationQuestions(
  client: SupabaseClient,
  options: {
    task: FollowupTaskSnapshot;
    draft: ParsedInboxDraft | null;
    profile: AiProfile;
    runtime: AiRuntime;
    provider?: AIProvider;
    now?: Date;
  },
): Promise<GeneratedClarificationQuestion[] | null> {
  const missingFields = missingClarificationFields(options.task);
  if (missingFields.length === 0) return [];
  const provider = providerFor(options.runtime, options.provider);
  if (!provider || !options.profile.aiConsent) return null;

  const now = options.now ?? new Date();
  const localDate = formatDateInTimeZone(now, options.profile.timezone);
  const input: ClarifyTaskInput = {
    taskId: options.task.id,
    title: options.task.title,
    description: options.task.description,
    category: options.task.category,
    deadlineKind: options.task.deadlineKind,
    deadlineLocalDate: options.task.deadlineLocalDate,
    targetDate: options.task.targetDate,
    originalEstimateMin: options.task.originalEstimateMin,
    missingFields,
    assumptions: options.draft?.assumptions.slice(0, 10) ?? [],
    localDate,
    timezone: options.profile.timezone,
  };
  let requestId: string | null = null;
  try {
    requestId = await reserveAiCall(client, {
      runtime: options.runtime,
      operation: "clarifyTask",
      promptVersion: promptVersions.clarifyTask,
      localDate,
    });
    const result = await provider.clarifyTask(input);
    const allowed = new Set<ClarificationField>(missingFields);
    const seen = new Set<string>();
    const questions = result.data.questions.filter((question) => {
      const normalized = question.question.replace(/\s+/g, "").trim();
      if (!allowed.has(question.field) || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    });
    if (questions.length === 0)
      throw new AiProviderError(
        "invalid_output",
        false,
        result.latencyMs,
        result.usage,
      );
    await finishAiCall(client, {
      requestId,
      status: "completed",
      usage: result.usage,
      latencyMs: result.latencyMs,
      fallbackReason: null,
    });
    return questions;
  } catch (error) {
    if (requestId) {
      const providerError = error instanceof AiProviderError ? error : null;
      await finishAiCall(client, {
        requestId,
        status: "failed",
        usage: providerError?.usage ?? null,
        latencyMs: providerError?.latencyMs ?? 0,
        fallbackReason: safeFallbackReason(error),
      });
    }
    return null;
  }
}

function recommendationCandidates(
  snapshot: DecisionSnapshot,
  result: DecisionResult,
): RecommendationCandidate[] {
  const tasks = new Map(snapshot.tasks.map((task) => [task.id, task]));
  return result.candidates
    .filter((candidate) => candidate.eligible)
    .slice(0, 5)
    .flatMap((candidate) => {
      const task = tasks.get(candidate.taskId);
      if (!task) return [];
      return [
        {
          taskId: task.id,
          title: task.title,
          category: task.category,
          remainingMinutes: task.remainingMin,
          risk: candidate.risk,
          score: candidate.score,
          maxChunkMinutes: Math.max(
            task.minChunkMin,
            Math.min(45, task.remainingMin ?? 45),
          ),
          deadlineDate: candidate.deadlineDate,
        },
      ];
    });
}

export function conciseRecommendationReason(value: string, fallback: string) {
  const firstSentence = value.split(/[。！？\n]/)[0]?.trim();
  if (!firstSentence) return fallback;
  const characters = Array.from(firstSentence);
  return characters.length > 80
    ? `${characters.slice(0, 80).join("")}…`
    : firstSentence;
}

export async function enhanceRecommendation(
  client: SupabaseClient,
  options: {
    result: RecommendationDecision;
    snapshot: DecisionSnapshot;
    profile: AiProfile;
    runtime: AiRuntime;
    energy?: "low" | "normal" | "high" | null;
    provider?: AIProvider;
    now?: Date;
  },
): Promise<{ result: RecommendationDecision; ai: AiMetadata }> {
  const provider = providerFor(options.runtime, options.provider);
  if (!provider)
    return {
      result: options.result,
      ai: disabledMetadata(
        options.runtime.enabled
          ? "AI 服務尚未完成設定，使用本地推薦。"
          : "AI 功能目前關閉，使用本地推薦。",
      ),
    };
  if (!options.profile.aiConsent)
    return {
      result: options.result,
      ai: disabledMetadata("尚未同意使用 AI，使用本地推薦。"),
    };

  const candidates = recommendationCandidates(options.snapshot, options.result);
  if (candidates.length === 0)
    return {
      result: options.result,
      ai: disabledMetadata("沒有可供 AI 選擇的合格候選，使用本地推薦。"),
    };

  const now = options.now ?? new Date();
  const localDate = formatDateInTimeZone(now, options.profile.timezone);
  let requestId: string | null = null;
  try {
    requestId = await reserveAiCall(client, {
      runtime: options.runtime,
      operation: "recommend",
      promptVersion: promptVersions.recommend,
      localDate,
    });
    const result = await provider.recommend({
      now: now.toISOString(),
      timezone: options.profile.timezone,
      device: options.snapshot.device,
      availableMinutes: options.result.capacity.availableMinutes,
      energy: options.energy ?? null,
      candidates,
    });
    const allowedIds = new Set(candidates.map((candidate) => candidate.taskId));
    if (!allowedIds.has(result.data.taskId))
      throw new AiProviderError(
        "invalid_output",
        false,
        result.latencyMs,
        result.usage,
      );
    if (
      options.result.capacity.availableMinutes != null &&
      result.data.suggestedMinutes > options.result.capacity.availableMinutes
    )
      throw new AiProviderError(
        "invalid_output",
        false,
        result.latencyMs,
        result.usage,
      );
    if (!acceptableNudge(result.data.nudge))
      throw new AiProviderError(
        "invalid_output",
        false,
        result.latencyMs,
        result.usage,
      );
    await finishAiCall(client, {
      requestId,
      status: "completed",
      usage: result.usage,
      latencyMs: result.latencyMs,
      fallbackReason: null,
    });

    return {
      result: {
        ...options.result,
        recommendation: {
          ...options.result.recommendation,
          taskId: result.data.taskId,
          nextAction: result.data.nextAction,
          suggestedMinutes: result.data.suggestedMinutes,
          completionCriteria: result.data.completionCriteria,
          reason: conciseRecommendationReason(
            result.data.reason,
            options.result.recommendation.reason,
          ),
          nudge: result.data.nudge,
          source: "ai",
          assumptions: [
            options.result.capacity.assumption,
            "AI 只從本地規則已認定的合格候選中選擇，風險等級仍由本地引擎計算。",
          ],
          microActions: result.data.microActions,
        },
      },
      ai: usedMetadata({
        model: result.model,
        promptVersion: result.promptVersion,
        latencyMs: result.latencyMs,
        usage: result.usage,
      }),
    };
  } catch (error) {
    const reason = safeFallbackReason(error);
    if (requestId) {
      const providerError = error instanceof AiProviderError ? error : null;
      await finishAiCall(client, {
        requestId,
        status: "failed",
        usage: providerError?.usage ?? null,
        latencyMs: providerError?.latencyMs ?? 0,
        fallbackReason: reason,
      });
    }
    return {
      result: options.result,
      ai: failedMetadata({
        model: options.runtime.model,
        promptVersion: promptVersions.recommend,
        latencyMs: error instanceof AiProviderError ? error.latencyMs : 0,
        usage: error instanceof AiProviderError ? error.usage : null,
        reason,
      }),
    };
  }
}

export function deterministicMicroActions(task: {
  id: string;
  title: string;
}): MicroActionSet {
  const ai = disabledMetadata("AI 功能關閉或未同意，使用本地步驟。");
  const microActions = [
    {
      text: `打開「${task.title}」並找到現在要處理的位置`,
      estimatedMinutes: 1,
      completionCriteria: "文件、頁面或材料已打開，並找到下一個要處理的位置。",
    },
    {
      text: "寫下這一個小步驟要完成的第一個具體動作",
      estimatedMinutes: 3,
      completionCriteria: "已留下至少一個可立即執行、可核對的具體動作。",
    },
    {
      text: "完成這個小動作並保存目前結果",
      estimatedMinutes: 5,
      completionCriteria: "結果已保存，或已明確記錄下一步需要甚麼。",
    },
  ];
  return {
    taskId: task.id,
    generatedBy: "deterministic",
    nextAction: microActions[0].text,
    suggestedMinutes: microActions[0].estimatedMinutes,
    completionCriteria: microActions[0].completionCriteria,
    microActions,
    ai,
  };
}

const localNudges = [
  "仲撚未開始？你係咪等件事自己識做？",
  "拖到咁真係好撚離譜，而家即刻開工。",
  "咪撚再扮忙啦，成件事畀你拖到臭晒。",
  "你個拖延藉口真係撚廢到笑，做咗先講。",
  "再撚拖落去，個死線就真係追到你氣都喘。",
  "屌，仲喺度避？開咗個任務先再扮可憐。",
  "你唔係冇時間，你係懶到扮撚晒睇唔到。",
  "再滑手機，件事就真係畀你拖到仆街。",
];

function localNudge(seed: string) {
  let value = 0;
  for (const character of seed)
    value = (value * 31 + character.charCodeAt(0)) | 0;
  return localNudges[Math.abs(value) % localNudges.length];
}

function acceptableNudge(value: string) {
  const prohibited =
    /(下世|去死|自殺|殺死|殺你|強姦|強暴|性侵|輟學|退學|殘廢|智障|弱智|白痴)/i.test(
      value,
    );
  return !prohibited && /(屌|撚|仆街)/i.test(value);
}

export async function generateNudge(
  client: SupabaseClient,
  options: {
    input: NudgeInput;
    profile: AiProfile;
    runtime: AiRuntime;
    provider?: AIProvider;
    now?: Date;
  },
): Promise<{ nudge: string; ai: AiMetadata }> {
  const fallback = localNudge(options.input.variationSeed);
  const provider = providerFor(options.runtime, options.provider);
  if (!provider)
    return {
      nudge: fallback,
      ai: disabledMetadata(
        options.runtime.enabled
          ? "AI 服務尚未完成設定，使用本地毒舌提醒。"
          : "AI 功能目前關閉，使用本地毒舌提醒。",
      ),
    };
  if (!options.profile.aiConsent)
    return {
      nudge: fallback,
      ai: disabledMetadata("尚未同意使用 AI，使用本地毒舌提醒。"),
    };

  const now = options.now ?? new Date();
  const localDate = formatDateInTimeZone(now, options.profile.timezone);
  let requestId: string | null = null;
  try {
    requestId = await reserveAiCall(client, {
      runtime: options.runtime,
      operation: "nudge",
      promptVersion: promptVersions.nudge,
      localDate,
    });
    const result = await provider.nudge(options.input);
    if (
      !acceptableNudge(result.data.nudge) ||
      result.data.nudge === options.input.previousNudge
    )
      throw new AiProviderError(
        "invalid_output",
        false,
        result.latencyMs,
        result.usage,
      );
    await finishAiCall(client, {
      requestId,
      status: "completed",
      usage: result.usage,
      latencyMs: result.latencyMs,
      fallbackReason: null,
    });
    return {
      nudge: result.data.nudge,
      ai: usedMetadata({
        model: result.model,
        promptVersion: result.promptVersion,
        latencyMs: result.latencyMs,
        usage: result.usage,
      }),
    };
  } catch (error) {
    const reason = safeFallbackReason(error);
    if (requestId) {
      const providerError = error instanceof AiProviderError ? error : null;
      await finishAiCall(client, {
        requestId,
        status: "failed",
        usage: providerError?.usage ?? null,
        latencyMs: providerError?.latencyMs ?? 0,
        fallbackReason: reason,
      });
    }
    return {
      nudge: fallback,
      ai: failedMetadata({
        model: options.runtime.model,
        promptVersion: promptVersions.nudge,
        latencyMs: error instanceof AiProviderError ? error.latencyMs : 0,
        usage: error instanceof AiProviderError ? error.usage : null,
        reason,
      }),
    };
  }
}

export async function generateMicroActions(
  client: SupabaseClient,
  options: {
    task: {
      id: string;
      title: string;
      category: string | null;
      remainingMin: number | null;
      risk: DecomposeInput["risk"];
    };
    profile: AiProfile;
    runtime: AiRuntime;
    device: Device;
    availableMinutes: number | null;
    energy?: "low" | "normal" | "high" | null;
    provider?: AIProvider;
    now?: Date;
  },
): Promise<MicroActionSet> {
  const fallback = deterministicMicroActions(options.task);
  const provider = providerFor(options.runtime, options.provider);
  if (!provider) return fallback;
  if (!options.profile.aiConsent)
    return {
      ...fallback,
      ai: disabledMetadata("尚未同意使用 AI，使用本地步驟。"),
    };

  const now = options.now ?? new Date();
  const localDate = formatDateInTimeZone(now, options.profile.timezone);
  let requestId: string | null = null;
  try {
    requestId = await reserveAiCall(client, {
      runtime: options.runtime,
      operation: "decompose",
      promptVersion: promptVersions.decompose,
      localDate,
    });
    const result = await provider.decompose({
      taskId: options.task.id,
      title: options.task.title,
      category: options.task.category,
      remainingMinutes: options.task.remainingMin,
      risk: options.task.risk,
      availableMinutes: options.availableMinutes,
      device: options.device,
      energy: options.energy ?? null,
    });
    if (result.data.taskId !== options.task.id)
      throw new AiProviderError(
        "invalid_output",
        false,
        result.latencyMs,
        result.usage,
      );
    await finishAiCall(client, {
      requestId,
      status: "completed",
      usage: result.usage,
      latencyMs: result.latencyMs,
      fallbackReason: null,
    });
    return {
      taskId: options.task.id,
      generatedBy: "ai",
      nextAction: result.data.nextAction,
      suggestedMinutes: result.data.suggestedMinutes,
      completionCriteria: result.data.completionCriteria,
      microActions: result.data.microActions,
      ai: usedMetadata({
        model: result.model,
        promptVersion: result.promptVersion,
        latencyMs: result.latencyMs,
        usage: result.usage,
      }),
    };
  } catch (error) {
    const reason = safeFallbackReason(error);
    if (requestId) {
      const providerError = error instanceof AiProviderError ? error : null;
      await finishAiCall(client, {
        requestId,
        status: "failed",
        usage: providerError?.usage ?? null,
        latencyMs: providerError?.latencyMs ?? 0,
        fallbackReason: reason,
      });
    }
    return {
      ...fallback,
      ai: failedMetadata({
        model: options.runtime.model,
        promptVersion: promptVersions.decompose,
        latencyMs: error instanceof AiProviderError ? error.latencyMs : 0,
        usage: error instanceof AiProviderError ? error.usage : null,
        reason,
      }),
    };
  }
}
