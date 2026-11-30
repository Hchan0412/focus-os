import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import type { z } from "zod";

const maximumBodyBytes = 64 * 1024;

export class RequestProblem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export function requireJson(request: NextRequest) {
  const contentType = request.headers.get("content-type");
  if (!contentType?.toLowerCase().startsWith("application/json"))
    throw new RequestProblem(400, "INVALID_CONTENT_TYPE", "請使用 JSON 格式");
}

export function requireSameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  const host =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ??
    request.headers.get("host");
  const protocol =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ??
    request.nextUrl.protocol.replace(":", "");
  const expectedOrigin = host
    ? `${protocol}://${host}`
    : request.nextUrl.origin;

  try {
    if (!origin || new URL(origin).origin !== expectedOrigin)
      throw new RequestProblem(403, "INVALID_ORIGIN", "請求來源未獲授權");
  } catch (error) {
    if (error instanceof RequestProblem) throw error;
    throw new RequestProblem(403, "INVALID_ORIGIN", "請求來源未獲授權");
  }
}

export function idempotencyKeyHeader(request: NextRequest) {
  const value = request.headers.get("idempotency-key");
  if (!value)
    throw new RequestProblem(
      400,
      "MISSING_IDEMPOTENCY_KEY",
      "寫入請求需要 Idempotency-Key",
    );
  return value;
}

export function expectedVersionHeader(request: NextRequest) {
  const value = request.headers.get("x-expected-version");
  if (!value)
    throw new RequestProblem(
      400,
      "MISSING_EXPECTED_VERSION",
      "更新請求需要 X-Expected-Version",
    );
  return Number(value);
}

export async function jsonBody(request: NextRequest) {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > maximumBodyBytes)
    throw new RequestProblem(413, "PAYLOAD_TOO_LARGE", "請求內容過大");

  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maximumBodyBytes)
    throw new RequestProblem(413, "PAYLOAD_TOO_LARGE", "請求內容過大");

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new RequestProblem(400, "INVALID_JSON", "無法解析 JSON");
  }
}

export function parseInput<T extends z.ZodType>(
  schema: T,
  value: unknown,
): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new RequestProblem(422, "VALIDATION_ERROR", "資料格式不正確", {
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
  return result.data;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonicalize(entry)]),
    );
  }
  return value;
}

export function mutationHash(operation: string, payload: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(canonicalize({ operation, payload })))
    .digest("hex");
}
