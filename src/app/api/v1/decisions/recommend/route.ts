import type { NextRequest } from "next/server";
import { mutationId } from "@/contracts/api";
import { recommendationRequest } from "@/contracts/assessment";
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
import { evaluateDailyAssessment } from "@/server/services/assessments";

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
    const input = parseInput(recommendationRequest, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const profile = await authenticated.client
      .from("profiles")
      .select("timezone")
      .single();
    if (profile.error) throw databaseProblem(profile.error);
    const assessment = await evaluateDailyAssessment(authenticated.client, {
      trigger: input.trigger,
      device: input.context.device,
      timezone: profile.data.timezone,
      availableMinutes: input.context.availableMinutes,
      energy: input.context.energy,
      idempotencyKey: key,
      expectedSnapshot: input.expectedSnapshot,
    });
    return apiSuccess(assessment, { requestId: currentRequestId });
  });
}
