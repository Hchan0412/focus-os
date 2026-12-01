import type { NextRequest } from "next/server";
import { inboxParseRequest } from "@/contracts/ai";
import { mutationId, resourceId } from "@/contracts/api";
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
import { aiRuntime } from "@/server/ai/runtime";
import { parseInboxDraft } from "@/server/ai/service";
import { apiUser } from "@/server/auth/api";
import {
  callMutation,
  databaseProblem,
  requireSuccessfulMutation,
} from "@/server/repositories/mutations";
import { inboxDto, profileDto } from "@/server/repositories/rows";

type ParseRouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: ParseRouteContext) {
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
    const input = parseInput(inboxParseRequest, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const [profileResult, itemResult] = await Promise.all([
      authenticated.client.from("profiles").select("*").single(),
      authenticated.client
        .from("inbox_items")
        .select("*")
        .eq("id", inboxId)
        .maybeSingle(),
    ]);
    const error = profileResult.error || itemResult.error;
    if (error) throw databaseProblem(error);
    if (!itemResult.data)
      return apiError(404, "NOT_FOUND", "找不到收件匣原文", {
        requestId: currentRequestId,
      });
    if (itemResult.data.version !== input.expectedVersion)
      return apiError(409, "VERSION_CONFLICT", "資料已更新，請重新整理", {
        requestId: currentRequestId,
        details: { latestVersion: itemResult.data.version },
      });
    if (itemResult.data.status === "confirmed")
      return apiError(409, "INVALID_STATE", "這項原文已建立任務", {
        requestId: currentRequestId,
      });

    const profile = profileDto(profileResult.data);
    const runtime = aiRuntime();
    const now = new Date();
    const draft = await parseInboxDraft(authenticated.client, {
      item: {
        id: itemResult.data.id,
        rawText: itemResult.data.raw_text,
        kind: itemResult.data.kind,
      },
      profile,
      runtime,
      now,
    });

    const hash = mutationHash(`POST /api/v1/inbox/${inboxId}/parse`, {
      expectedVersion: input.expectedVersion,
      draft,
    });
    const saved = requireSuccessfulMutation(
      await callMutation(
        authenticated.client,
        "save_inbox_parse_draft_versioned",
        {
          p_inbox_id: inboxId,
          p_expected_version: input.expectedVersion,
          p_kind: draft.kind,
          p_parsed_draft: draft,
          p_mutation_id: key,
          p_request_hash: hash,
        },
        key,
        hash,
      ),
    );

    return apiSuccess(
      {
        item: inboxDto(saved),
        draft,
      },
      { requestId: currentRequestId },
    );
  });
}
