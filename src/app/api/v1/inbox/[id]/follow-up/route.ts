import type { NextRequest } from "next/server";
import { mutationId, resourceId } from "@/contracts/api";
import { inboxFollowupRequest } from "@/contracts/inbox-followup";
import { handleApi } from "@/lib/api/handler";
import {
  idempotencyKeyHeader,
  jsonBody,
  parseInput,
  requireJson,
  requireSameOrigin,
} from "@/lib/api/request";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import { databaseProblem } from "@/server/repositories/mutations";
import { inboxDto, taskDto } from "@/server/repositories/rows";
import { answerInboxFollowup } from "@/server/services/inbox-followups";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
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
    const inboxId = parseInput(resourceId, (await params).id);
    const input = parseInput(inboxFollowupRequest, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const profile = await authenticated.client
      .from("profiles")
      .select("timezone")
      .single();
    if (profile.error) throw databaseProblem(profile.error);
    const response = await answerInboxFollowup(authenticated.client, {
      inboxId,
      expectedVersion: input.expectedVersion,
      response: input.response,
      mutationId: key,
      timezone: profile.data.timezone,
    });
    return apiSuccess(
      {
        inboxItem: inboxDto(response.inboxItem as Record<string, unknown>),
        task: taskDto(response.task as Record<string, unknown>),
        update: response.update,
        nextQuestion: response.nextQuestion,
      },
      { requestId: currentRequestId },
    );
  });
}
