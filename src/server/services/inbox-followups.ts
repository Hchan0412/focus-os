import type { SupabaseClient } from "@supabase/supabase-js";
import type { ParsedInboxDraft } from "@/contracts/ai";
import type {
  InboxAiUpdate,
  InboxFollowupContext,
} from "@/contracts/inbox-followup";
import { mutationHash, RequestProblem } from "@/lib/api/request";
import { aiRuntime } from "@/server/ai/runtime";
import {
  type FollowupTaskSnapshot,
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
): ClarificationQuestion[] {
  if (!draft) return [];
  const questions: ClarificationQuestion[] = draft.assumptions
    .filter((assumption) => assumption.startsWith("待確認："))
    .map((assumption) => ({
      field: "ai_unknown",
      question: `請補充「${assumption.slice(4)}」的資料，讓我可以完善任務。`,
    }));
  if (draft.originalEstimateMin == null)
    questions.push({
      field: "estimate",
      question: "這項工作大約需要多少時間？請提供小時或分鐘數。",
    });
  if (draft.deadlineKind === "none" && draft.targetDate == null)
    questions.push({
      field: "deadline",
      question: "這項工作需要哪一天完成？它是真實期限，還是建議目標日期？",
    });
  if (draft.category == null)
    questions.push({
      field: "category",
      question: "這項工作屬於哪個類別？例如工作、學業、個人或社交。",
    });
  if (!draft.description)
    questions.push({
      field: "completion",
      question: "完成這項工作時，具體要交出或完成甚麼？",
    });
  return questions.slice(0, 3);
}

export async function createTaskClarifications(
  client: SupabaseClient,
  input: {
    sourceInboxId: string;
    taskId: string;
    draft: ParsedInboxDraft | null;
  },
) {
  const questions = clarificationQuestions(input.draft);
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
