import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { pathToFileURL } from "node:url";
import { snapshot as schema } from "../../../src/contracts/calendar.ts";

export function digest(value) {
  return createHash("sha256").update(value).digest();
}

// One process represents one owner, one source, and one fixed coverage window.
export function receiver(tls, uploadHash, readHash) {
  let latest;
  let writes = 0;
  let resetAt = 0;
  return createServer(tls, async (req, res) => {
    function reply(status, body) {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(body));
    }
    const upload = req.method === "POST" && req.url === "/calendar/ingest";
    const read = req.method === "GET" && req.url === "/calendar/snapshot";
    if (!upload && !read) return reply(404, { error: "unknown_endpoint" });
    const credential = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
      req.headers.authorization ?? "",
    );
    if (
      !credential ||
      !timingSafeEqual(digest(credential[1]), upload ? uploadHash : readHash)
    )
      return reply(401, { error: "unauthorized" });
    if (read)
      return latest ? reply(200, latest) : reply(404, { error: "no_snapshot" });
    const now = Date.now();
    if (now >= resetAt) {
      writes = 0;
      resetAt = now + 60_000;
    }
    if (++writes > 60) return reply(429, { error: "rate_limited" });
    if (req.headers["content-type"]?.split(";")[0] !== "application/json")
      return reply(415, { error: "json_required" });
    const chunks = [];
    let bytes = 0;
    try {
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 1_000_000) return reply(413, { error: "too_large" });
        chunks.push(chunk);
      }
      const parsed = schema.safeParse(
        JSON.parse(Buffer.concat(chunks).toString("utf8")),
      );
      if (!parsed.success) return reply(422, { error: "invalid_snapshot" });
      const next = parsed.data;
      const from = Date.parse(next.coverageStart),
        to = Date.parse(next.coverageEnd);
      if (latest && JSON.stringify(next) === JSON.stringify(latest))
        return reply(200, { snapshotId: latest.snapshotId });
      if (
        latest &&
        (next.snapshotId === latest.snapshotId ||
          Date.parse(next.generatedAt) <= Date.parse(latest.generatedAt) ||
          from !== Date.parse(latest.coverageStart) ||
          to !== Date.parse(latest.coverageEnd))
      )
        return reply(409, { error: "snapshot_conflict" });
      latest = next;
      return reply(200, { snapshotId: latest.snapshotId });
    } catch {
      return reply(400, { error: "malformed_request" });
    }
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = process.env;
  const hashes = [env.CALENDAR_UPLOAD_HASH, env.CALENDAR_READ_HASH];
  if (
    hashes.some((h) => !/^[a-f0-9]{64}$/.test(h ?? "")) ||
    hashes[0] === hashes[1]
  )
    throw new Error("Configure two distinct SHA-256 credential hashes");
  const server = receiver(
    {
      key: readFileSync(env.CALENDAR_TLS_KEY),
      cert: readFileSync(env.CALENDAR_TLS_CERT),
    },
    ...hashes.map((h) => Buffer.from(h, "hex")),
  );
  server.listen(
    Number(env.CALENDAR_PORT ?? 8443),
    env.CALENDAR_HOST ?? "127.0.0.1",
    () => console.log("Calendar HTTPS spike ready"),
  );
}
