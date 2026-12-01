import type { NextRequest } from "next/server";
import { mutationId, resourceId } from "@/contracts/api";
import { focusOutcome } from "@/contracts/focus";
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
  requireSuccessfulMutation,
} from "@/server/repositories/mutations";
import { taskDto } from "@/server/repositories/rows";

type FocusOutcomeRouteContext = { params: Promise<{ id: string }> };

export async function POST(
  request: NextRequest,
  context: FocusOutcomeRouteContext,
) {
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

    const taskId = parseInput(resourceId, (await context.params).id);
    const input = parseInput(focusOutcome, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const hash = mutationHash(`POST /api/v1/tasks/${taskId}/focus-outcome`, {
      completed: input.completed,
      progressNote: input.progressNote,
    });
    const saved = requireSuccessfulMutation(
      await callMutation(
        authenticated.client,
        "record_focus_outcome",
        {
          p_task_id: taskId,
          p_completed: input.completed,
          p_progress_note: input.progressNote,
          p_mutation_id: key,
          p_request_hash: hash,
        },
        key,
        hash,
      ),
    );
    return apiSuccess(
      {
        task: taskDto(saved.task as Record<string, unknown>),
        progressNote:
          saved.progressNote && typeof saved.progressNote === "object"
            ? (saved.progressNote as Record<string, unknown>)
            : null,
      },
      { requestId: currentRequestId },
    );
  });
}
