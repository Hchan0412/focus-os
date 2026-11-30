import type { NextRequest } from "next/server";
import { mutationId, resourceId } from "@/contracts/api";
import { taskArchive, taskUpdate } from "@/contracts/domain";
import { handleApi } from "@/lib/api/handler";
import {
  expectedVersionHeader,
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
import { taskDto, toDatabasePayload } from "@/server/repositories/rows";

type TaskRouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: TaskRouteContext) {
  return handleApi(async (currentRequestId) => {
    const authenticated = await apiUser();
    if (!authenticated.ok)
      return apiError(
        authenticated.status,
        authenticated.code,
        authenticated.message,
        { requestId: currentRequestId },
      );

    const taskId = parseInput(resourceId, (await context.params).id);
    const { data, error } = await authenticated.client
      .from("tasks")
      .select("*")
      .eq("id", taskId)
      .maybeSingle();
    if (error) throw databaseProblem(error);
    if (!data)
      return apiError(404, "NOT_FOUND", "找不到任務", {
        requestId: currentRequestId,
      });
    return apiSuccess(taskDto(data), { requestId: currentRequestId });
  });
}

export async function PATCH(request: NextRequest, context: TaskRouteContext) {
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
    const input = parseInput(taskUpdate, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const patch = toDatabasePayload(input.patch);
    const hash = mutationHash(`PATCH /api/v1/tasks/${taskId}`, {
      expectedVersion: input.expectedVersion,
      patch,
    });
    const response = requireSuccessfulMutation(
      await callMutation(
        authenticated.client,
        "update_task_versioned",
        {
          p_task_id: taskId,
          p_expected_version: input.expectedVersion,
          p_mutation_id: key,
          p_request_hash: hash,
          p_patch: patch,
        },
        key,
        hash,
      ),
    );
    return apiSuccess(taskDto(response), { requestId: currentRequestId });
  });
}

export async function DELETE(request: NextRequest, context: TaskRouteContext) {
  return handleApi(async (currentRequestId) => {
    requireSameOrigin(request);
    const authenticated = await apiUser();
    if (!authenticated.ok)
      return apiError(
        authenticated.status,
        authenticated.code,
        authenticated.message,
        { requestId: currentRequestId },
      );

    const taskId = parseInput(resourceId, (await context.params).id);
    const input = parseInput(taskArchive, {
      expectedVersion: expectedVersionHeader(request),
    });
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const hash = mutationHash(`DELETE /api/v1/tasks/${taskId}`, input);
    const response = requireSuccessfulMutation(
      await callMutation(
        authenticated.client,
        "archive_task_versioned",
        {
          p_task_id: taskId,
          p_expected_version: input.expectedVersion,
          p_mutation_id: key,
          p_request_hash: hash,
        },
        key,
        hash,
      ),
    );
    return apiSuccess(taskDto(response), { requestId: currentRequestId });
  });
}
