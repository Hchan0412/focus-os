import type { NextRequest } from "next/server";
import { mutationId } from "@/contracts/api";
import { taskDraft, taskListQuery } from "@/contracts/domain";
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
import { callMutation, databaseProblem } from "@/server/repositories/mutations";
import { taskDto, toDatabasePayload } from "@/server/repositories/rows";

export async function GET(request: NextRequest) {
  return handleApi(async (currentRequestId) => {
    const authenticated = await apiUser();
    if (!authenticated.ok)
      return apiError(
        authenticated.status,
        authenticated.code,
        authenticated.message,
        { requestId: currentRequestId },
      );

    const query = parseInput(
      taskListQuery,
      Object.fromEntries(request.nextUrl.searchParams),
    );
    let tasksQuery = authenticated.client
      .from("tasks")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(query.offset, query.offset + query.limit - 1);
    if (!query.includeArchived) tasksQuery = tasksQuery.is("archived_at", null);
    if (query.status) tasksQuery = tasksQuery.eq("status", query.status);
    if (query.commitment)
      tasksQuery = tasksQuery.eq("commitment", query.commitment);
    const searchTerm = query.q?.replace(/[(),]/g, " ").trim();
    if (searchTerm) {
      const pattern = `%${searchTerm}%`;
      tasksQuery = tasksQuery.or(
        `title.ilike.${pattern},description.ilike.${pattern},category.ilike.${pattern}`,
      );
    }

    const { data, error, count } = await tasksQuery;
    if (error) throw databaseProblem(error);
    const total = count ?? data.length;
    return apiSuccess(
      {
        items: data.map(taskDto),
        pagination: {
          limit: query.limit,
          offset: query.offset,
          total,
          hasMore: query.offset + data.length < total,
        },
      },
      { requestId: currentRequestId },
    );
  });
}

export async function POST(request: NextRequest) {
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

    const input = parseInput(taskDraft, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const databasePayload = toDatabasePayload(input);
    if (input.adjustedEstimateMin === undefined) {
      databasePayload.adjusted_estimate_min =
        input.originalEstimateMin == null
          ? null
          : Math.ceil(input.originalEstimateMin * 1.5);
    }
    const hash = mutationHash("POST /api/v1/tasks", databasePayload);
    const created = await callMutation(
      authenticated.client,
      "create_task",
      {
        p_mutation_id: key,
        p_request_hash: hash,
        p_task: databasePayload,
      },
      key,
      hash,
    );

    return apiSuccess(taskDto(created), {
      status: 201,
      requestId: currentRequestId,
    });
  });
}
