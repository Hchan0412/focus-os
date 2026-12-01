import type { NextRequest } from "next/server";
import { parsedInboxDraft } from "@/contracts/ai";
import { mutationId, resourceId } from "@/contracts/api";
import { devices, inboxConfirm } from "@/contracts/domain";
import { handleApi } from "@/lib/api/handler";
import {
  idempotencyKeyHeader,
  jsonBody,
  mutationHash,
  parseInput,
  requireJson,
  requireSameOrigin,
} from "@/lib/api/request";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import {
  callMutation,
  databaseProblem,
  requireSuccessfulMutation,
} from "@/server/repositories/mutations";
import { inboxDto, taskDto } from "@/server/repositories/rows";
import { estimateForNewTask } from "@/server/services/estimation";
import { createTaskClarifications } from "@/server/services/inbox-followups";

type ConfirmRouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: ConfirmRouteContext) {
  return handleApi(async (currentRequestId) => {
    requireSameOrigin(request);
    requireJson(request);
    const authenticated = await apiUser();
    if (!authenticated.ok)
      return apiError(
        authenticated.status,
        authenticated.code,
        authenticated.message,
        { requestId: currentRequestId },
      );

    const inboxId = parseInput(resourceId, (await context.params).id);
    const input = parseInput(inboxConfirm, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const profile = await authenticated.client
      .from("profiles")
      .select("timezone, estimation_factor")
      .single();
    if (profile.error) throw databaseProblem(profile.error);
    const estimate = await estimateForNewTask(authenticated.client, {
      originalEstimateMin: input.originalEstimateMin,
      category: input.category,
      fallbackFactor: Number(profile.data.estimation_factor),
    });
    const task = {
      title: input.title,
      description: input.description,
      category: input.category,
      status: input.commitment === "personal" ? "ready" : "inbox",
      commitment: input.commitment,
      deadline_kind: input.deadlineKind,
      deadline_at: null,
      deadline_local_date: input.deadlineLocalDate,
      deadline_timezone:
        input.deadlineKind === "none" ? null : profile.data.timezone,
      target_date: input.targetDate,
      original_estimate_min: input.originalEstimateMin,
      adjusted_estimate_min: estimate?.minutes ?? null,
      remaining_min: input.originalEstimateMin,
      allowed_devices: [...devices],
      min_chunk_min: 5,
      interruptible: true,
    };
    const hash = mutationHash(`POST /api/v1/inbox/${inboxId}/confirm`, {
      expectedVersion: input.expectedVersion,
      task,
    });
    const saved = requireSuccessfulMutation(
      await callMutation(
        authenticated.client,
        "confirm_inbox_item_as_task",
        {
          p_inbox_id: inboxId,
          p_expected_version: input.expectedVersion,
          p_mutation_id: key,
          p_request_hash: hash,
          p_task: task,
        },
        key,
        hash,
      ),
    );
    const taskRecord = saved.task as Record<string, unknown>;
    const parsed = parsedInboxDraft.safeParse(
      (saved.inboxItem as Record<string, unknown>).parsed_draft,
    );
    let followUpItems: Record<string, unknown>[] = [];
    let followUpWarning: string | null = null;
    try {
      followUpItems = await createTaskClarifications(authenticated.client, {
        sourceInboxId: inboxId,
        taskId: String(taskRecord.id),
        draft: parsed.success ? parsed.data : null,
      });
    } catch {
      followUpWarning =
        "任務已建立，但 AI 追問暫時未能放入收件匣；可稍後重新整理。";
    }

    return apiSuccess(
      {
        inboxItem: inboxDto(saved.inboxItem as Record<string, unknown>),
        task: taskDto(taskRecord),
        followUpItems: followUpItems.map(inboxDto),
        followUpWarning,
      },
      { status: 201, requestId: currentRequestId },
    );
  });
}
