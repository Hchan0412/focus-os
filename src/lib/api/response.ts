import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  Vary: "Cookie",
  "X-Content-Type-Options": "nosniff",
};

export function requestId() {
  return randomUUID();
}

export function apiSuccess<T>(
  data: T,
  options: { status?: number; requestId?: string } = {},
) {
  return NextResponse.json(
    { data, requestId: options.requestId ?? requestId() },
    { status: options.status ?? 200, headers: privateHeaders },
  );
}

export function apiError(
  status: number,
  code: string,
  message: string,
  options: {
    requestId?: string;
    retryable?: boolean;
    details?: unknown;
  } = {},
) {
  return NextResponse.json(
    {
      error: {
        code,
        message,
        retryable: options.retryable ?? false,
        ...(options.details === undefined ? {} : { details: options.details }),
      },
      requestId: options.requestId ?? requestId(),
    },
    { status, headers: privateHeaders },
  );
}
