import type { SupabaseClient } from "@supabase/supabase-js";
import type { ParsedInboxDraft } from "@/contracts/ai";
import type {
  InboxAiUpdate,
  InboxFollowupContext,
} from "@/contracts/inbox-followup";
import { mutationHash, RequestProblem } from "@/lib/api/request";
import type { AIProvider } from "@/server/ai/provider";
import { aiRuntime } from "@/server/ai/runtime";
import {
  type FollowupTaskSnapshot,
  generateClarificationQuestions,
  interpretInboxFollowup,
} from "@/server/ai/service";
import {
  databaseProblem,
  requireSuccessfulMutation,
} from "@/server/repositories/mutations";
import { taskDto, toDatabasePayload } from "@/server/repositories/rows";
import { estimateForNewTask } from "./estimation";

type ClarificationQuestion = {
  field: string;
  question: string;
};

export function clarificationQuestions(
  draft: ParsedInboxDraft | null,
  taskTitle = "這項工作",
): ClarificationQuestion[] {
  if (!draft) return [];
  const title = Array.from(taskTitle.trim() || "這項工作")
    .slice(0, 60)
    .join("");
  let seed = 0;
  for (const character of title)
    seed = (seed * 31 + character.charCodeAt(0)) | 0;
  const choose = (variants: string[]) =>
    variants[Math.abs(seed) % variants.length];
  const questions: ClarificationQuestion[] = draft.assumptions
    .filter((assumption) => assumption.startsWith("待確認："))
    .map((assumption) => ({
      field: "ai_unknown",
      question: `「${title}」還缺少「${assumption.slice(4)}」；請用你之後真的會用來判斷的資料補充。`,
    }));
  if (draft.originalEstimateMin == null)
    questions.push({
      field: "estimate",
      question: choose([
        `你估計完成「${title}」實際需要多少時間？可用「45 分鐘」、「2 小時」或「1 天」回答。`,
        `為「${title}」預留多少時間才算合理？請提供可核對的分鐘、小時或天數。`,
      ]),
    });
  if (draft.deadlineKind === "none" && draft.targetDate == null)
    questions.push({
      field: "deadline",
      question: choose([
        `「${title}」最晚要在哪一天完成？請說明這是真實期限，還是你希望達成的目標日期。`,
        `你想哪一天看到「${title}」完成？同時請確認日期屬於真實期限還是建議目標。`,
      ]),
    });
  if (draft.category == null)
    questions.push({
      field: "category",
      question: choose([
        `「${title}」最接近哪一類？例如工作、學業、個人或社交。`,
        `之後整理「${title}」時，應歸入哪個類別？`,
      ]),
    });
  if (!draft.description)
    questions.push({
      field: "completion",
      question: choose([
        `做到甚麼程度才算完成「${title}」？請描述最後要交出的成品或可核對結果。`,
        `「${title}」完成時，你希望眼前具體多出甚麼成果？`,
      ]),
    });
  return questions.slice(0, 3);
}

export async function createTaskClarifications(
  client: SupabaseClient,
  input: {
    sourceInboxId: string;
    taskId: string;
    draft: ParsedInboxDraft | null;
    task: FollowupTaskSnapshot;
    profile: { aiConsent: boolean; timezone: string };
    runtime: ReturnType<typeof aiRuntime>;
    provider?: AIProvider;
  },
) {
  const aiQuestions = await generateClarificationQuestions(client, {
    task: input.task,
    draft: input.draft,
    profile: input.profile,
    runtime: input.runtime,
    provider: input.provider,
  });
  const questions =
    aiQuestions && aiQuestions.length > 0
      ? aiQuestions
      : clarificationQuestions(input.draft, input.task.title);
  if (questions.length === 0) return [];
  const { data, error } = await client.rpc("create_task_clarifications", {
    p_source_inbox_id: input.sourceInboxId,
    p_task_id: input.taskId,
    p_questions: questions,
  });
  if (error) throw databaseProblem(error);
  const response = data as {
    ok?: boolean;
    items?: Array<Record<string, unknown>>;
  };
  if (response.ok === false)
    throw new RequestProblem(
      409,
      "INVALID_CLARIFICATION_SOURCE",
      "未能建立 AI 追問",
    );
  return response.items ?? [];
}

function followupTask(row: Record<string, unknown>): FollowupTaskSnapshot {
  const task = taskDto(row);
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    category: task.category,
    commitment: task.commitment,
    deadlineKind: task.deadlineKind,
    deadlineLocalDate: task.deadlineLocalDate,
    targetDate: task.targetDate,
    originalEstimateMin: task.originalEstimateMin,
    remainingMin: task.remainingMin,
  };
}

export async function answerInboxFollowup(
  client: SupabaseClient,
  input: {
    inboxId: string;
    expectedVersion: number;
    response: string;
    mutationId: string;
    timezone: string;
  },
) {
  const itemResult = await client
    .from("inbox_items")
    .select("*")
    .eq("id", input.inboxId)
    .maybeSingle();
  if (itemResult.error) throw databaseProblem(itemResult.error);
  const item = itemResult.data;
  if (!item) throw new RequestProblem(404, "NOT_FOUND", "找不到待處理項目");
  if (item.version !== input.expectedVersion)
    throw new RequestProblem(
      409,
      "VERSION_CONFLICT",
      "資料已更新，請重新整理",
      {
        latestVersion: item.version,
      },
    );
  if (
    !["tradeoff_follow_up", "clarification"].includes(item.item_type) ||
    item.attention_status !== "open" ||
    !item.linked_task_id
  )
    throw new RequestProblem(
      409,
      "INVALID_STATE",
      "這項待處理內容已完成或不是可回答的跟進項目",
    );

  const [taskResult, profileResult] = await Promise.all([
    client.from("tasks").select("*").eq("id", item.linked_task_id).single(),
    client.from("profiles").select("*").single(),
  ]);
  const error = taskResult.error || profileResult.error;
  if (error) throw databaseProblem(error);
  const taskRow = taskResult.data as Record<string, unknown>;
  const task = followupTask(taskRow);
  const profile = profileResult.data;
  const interpreted = await interpretInboxFollowup(client, {
    task,
    itemType: item.item_type as "tradeoff_follow_up" | "clarification",
    question: item.question,
    response: input.response,
    profile: {
      aiConsent: profile.ai_consent === true,
      timezone: input.timezone,
    },
    runtime: aiRuntime(),
  });

  const output = interpreted.output;
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(output.patch)) {
    if (key === "deadlineKind") {
      patch.deadline_kind = value;
      continue;
    }
    if (key === "deadlineLocalDate") {
      patch.deadline_local_date = value;
      patch.deadline_at = null;
      patch.deadline_timezone = value == null ? null : input.timezone;
      continue;
    }
    patch[key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)] =
      value;
  }
  if (output.patch.originalEstimateMin !== undefined) {
    const estimate = await estimateForNewTask(client, {
      originalEstimateMin: output.patch.originalEstimateMin,
      category:
        output.patch.category === undefined
          ? task.category
          : output.patch.category,
      fallbackFactor: Number(profile.estimation_factor),
    });
    patch.adjusted_estimate_min = estimate?.minutes ?? null;
  }
  if (output.patch.deadlineKind === "none") {
    patch.deadline_at = null;
    patch.deadline_local_date = null;
    patch.deadline_timezone = null;
  }
  const databasePatch = toDatabasePayload(patch);
  const aiUpdate: InboxAiUpdate & Record<string, unknown> = {
    source: interpreted.ai.used ? "ai" : "deterministic",
    summary: output.summary,
    changes: output.changes,
    nextQuestion: output.nextQuestion,
    ai: interpreted.ai,
  };
  const taskVersion = Number(taskRow.version);
  const requestHash = mutationHash(
    `POST /api/v1/inbox/${input.inboxId}/follow-up`,
    {
      expectedVersion: input.expectedVersion,
      taskVersion,
      response: input.response,
      patch: databasePatch,
      aiUpdate,
      nextQuestion: output.nextQuestion,
    },
  );
  const { data, error: rpcError } = await client.rpc("apply_inbox_followup", {
    p_inbox_id: input.inboxId,
    p_expected_inbox_version: input.expectedVersion,
    p_expected_task_version: taskVersion,
    p_task_patch: databasePatch,
    p_response_text: input.response,
    p_ai_update: aiUpdate,
    p_next_question: output.nextQuestion,
    p_mutation_id: input.mutationId,
    p_request_hash: requestHash,
  });
  if (rpcError) throw databaseProblem(rpcError);
  return requireSuccessfulMutation(data as Record<string, unknown>);
}

export function followupContext(value: unknown): InboxFollowupContext | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as InboxFollowupContext;
}

export async function decideInboxTradeoff(
  client: SupabaseClient,
  input: {
    inboxId: string;
    optionId: string;
    expectedVersion: number;
    mutationId: string;
  },
) {
  const requestHash = mutationHash(
    `POST /api/v1/inbox/${input.inboxId}/tradeoff-decision`,
    {
      expectedVersion: input.expectedVersion,
      optionId: input.optionId,
    },
  );
  const { data, error } = await client.rpc("select_inbox_tradeoff_decision", {
    p_inbox_id: input.inboxId,
    p_option_id: input.optionId,
    p_expected_version: input.expectedVersion,
    p_mutation_id: input.mutationId,
    p_request_hash: requestHash,
  });
  if (error) throw databaseProblem(error);
  return requireSuccessfulMutation(data as Record<string, unknown>);
}
