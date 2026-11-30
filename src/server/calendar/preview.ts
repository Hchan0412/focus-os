import { createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { snapshot } from "@/contracts/calendar";

function reply(status: number, body: unknown) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function previewCalendar(
  request: Request,
  mode: "read" | "upload",
) {
  if (process.env.VERCEL_ENV !== "preview")
    return reply(404, { error: "unavailable" });
  const {
    CALENDAR_UPLOAD_HASH: upload,
    CALENDAR_READ_HASH: read,
    CALENDAR_TEST_SUPABASE_URL: url,
    CALENDAR_TEST_SUPABASE_SECRET: key,
  } = process.env;
  if (
    !upload ||
    !read ||
    upload === read ||
    ![upload, read].every((h) => /^[0-9a-f]{64}$/.test(h)) ||
    !url ||
    !key
  )
    return reply(503, { error: "configuration" });
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
    request.headers.get("authorization") ?? "",
  );
  if (
    !token ||
    !timingSafeEqual(
      createHash("sha256").update(token[1]).digest(),
      Buffer.from(mode === "read" ? read : upload, "hex"),
    )
  )
    return reply(401, { error: "unauthorized" });
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  if (mode === "read") {
    const { data, error } = await db
      .from("dev004_snapshot")
      .select("snapshot")
      .eq("singleton", true)
      .single();
    if (error) return reply(503, { error: "storage_unavailable" });
    return data.snapshot
      ? reply(200, data.snapshot)
      : reply(404, { error: "no_snapshot" });
  }
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return reply(415, { error: "json_required" });
  const stream = request.body?.getReader();
  if (!stream) return reply(400, { error: "missing_body" });
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let input: unknown;
  try {
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1_000_000) {
        await stream.cancel();
        return reply(413, { error: "too_large" });
      }
      chunks.push(value);
    }
    input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return reply(400, { error: "malformed_request" });
  }
  const parsed = snapshot.safeParse(input);
  if (!parsed.success) return reply(422, { error: "invalid_snapshot" });
  const { data, error } = await db.rpc("dev004_ingest", {
    payload: parsed.data,
  });
  if (error) return reply(503, { error: "storage_unavailable" });
  if (data === 409) return reply(409, { error: "snapshot_conflict" });
  if (data === 429) return reply(429, { error: "rate_limited" });
  if (data !== 200) return reply(503, { error: "unexpected_storage_response" });
  return reply(200, { snapshotId: parsed.data.snapshotId });
}
