import type { SupabaseClient } from "@supabase/supabase-js";
import { RequestProblem } from "@/lib/api/request";

type PostgrestLikeError = {
  code?: string;
  message?: string;
  details?: string | null;
};

export function databaseProblem(error: PostgrestLikeError) {
  if (error.code === "P0001" && error.message?.includes("IDEMPOTENCY_CONFLICT"))
    return new RequestProblem(
      409,
      "IDEMPOTENCY_CONFLICT",
      "這個冪等鍵已用於不同的請求內容",
    );
  if (
    error.code === "23514" &&
    error.message?.includes("TASK_DEPENDENCY_CYCLE")
  )
    return new RequestProblem(
      422,
      "TASK_DEPENDENCY_CYCLE",
      "這項依賴會形成循環，請改選其他任務",
    );
  if (error.code === "42501")
    return new RequestProblem(403, "FORBIDDEN", "沒有存取此資料的權限");
  if (
    error.code === "23503" ||
    error.code === "23505" ||
    error.code === "23514" ||
    error.code === "22P02"
  )
    return new RequestProblem(
      422,
      "DATABASE_VALIDATION_FAILED",
      "資料未符合規則",
    );
  return new RequestProblem(
    503,
    "DATABASE_UNAVAILABLE",
    "資料服務暫時無法使用",
    undefined,
  );
}

export async function mutationReceipt(
  client: SupabaseClient,
  idempotencyKey: string,
  requestHash: string,
) {
  const { data, error } = await client
    .from("mutation_receipts")
    .select("request_hash, response")
    .eq("mutation_id", idempotencyKey)
    .maybeSingle();
  if (error || !data) return null;
  if (data.request_hash !== requestHash)
    throw new RequestProblem(
      409,
      "IDEMPOTENCY_CONFLICT",
      "這個冪等鍵已用於不同的請求內容",
    );
  return data.response as Record<string, unknown>;
}

export async function callMutation(
  client: SupabaseClient,
  functionName: string,
  args: Record<string, unknown>,
  idempotencyKey: string,
  requestHash: string,
) {
  const { data, error } = await client.rpc(functionName, args);
  if (!error) {
    if (!data || typeof data !== "object" || Array.isArray(data))
      throw new RequestProblem(
        503,
        "DATABASE_UNAVAILABLE",
        "資料服務回傳了無法辨識的結果",
      );
    return data as Record<string, unknown>;
  }

  if (error.code === "23505") {
    const existing = await mutationReceipt(client, idempotencyKey, requestHash);
    if (existing) return existing;
  }
  throw databaseProblem(error);
}

export function requireSuccessfulMutation(
  response: Record<string, unknown>,
): Record<string, unknown> {
  if (response.ok !== false) return response;
  const latestVersion =
    typeof response.latestVersion === "number"
      ? response.latestVersion
      : undefined;
  if (response.code === "INVALID_STATE")
    throw new RequestProblem(
      409,
      "INVALID_STATE",
      "這項資料已經處理，請重新整理後再試",
      latestVersion === undefined ? undefined : { latestVersion },
    );
  if (response.code === "INVALID_DEPENDENCY")
    throw new RequestProblem(
      422,
      "INVALID_DEPENDENCY",
      "依賴任務不存在、已封存，或與目前任務相同",
      latestVersion === undefined ? undefined : { latestVersion },
    );
  throw new RequestProblem(
    response.code === "NOT_FOUND" ? 404 : 409,
    response.code === "NOT_FOUND" ? "NOT_FOUND" : "VERSION_CONFLICT",
    response.code === "NOT_FOUND"
      ? "找不到資料"
      : "資料已更新，請重新整理後再試",
    latestVersion === undefined ? undefined : { latestVersion },
  );
}
