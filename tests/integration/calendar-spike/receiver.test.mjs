import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:https";
import { test } from "node:test";
import { digest, receiver } from "./receiver.mjs";

test("two HTTPS clients share the last accepted busy snapshot", async (t) => {
  const key = readFileSync(process.env.CALENDAR_TLS_KEY);
  const cert = readFileSync(process.env.CALENDAR_TLS_CERT);
  const upload = randomBytes(32).toString("base64url"),
    read = randomBytes(32).toString("base64url");
  const server = receiver({ key, cert }, digest(upload), digest(read));
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  t.after(() => new Promise((resolve) => server.close(resolve)));
  function call(method, token, body) {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: "127.0.0.1",
          port: server.address().port,
          servername: "localhost",
          ca: cert,
          agent: false,
          path: method === "GET" ? "/calendar/snapshot" : "/calendar/ingest",
          method,
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
          },
        },
        (res) => {
          let data = "";
          res.on("data", (chunk) => {
            data += chunk;
          });
          res.on("end", () => resolve([res.statusCode, JSON.parse(data)]));
        },
      );
      req.on("error", reject);
      req.end(body && JSON.stringify(body));
    });
  }
  const snapshot = {
    schemaVersion: 1,
    snapshotId: randomUUID(),
    timezone: "America/New_York",
    generatedAt: "2025-11-01T12:00:00Z",
    coverageStart: "2025-11-01T04:00:00Z",
    coverageEnd: "2025-11-04T05:00:00Z",
    intervals: [
      {
        key: randomUUID(),
        start: "2025-11-02T01:30:00-04:00",
        end: "2025-11-02T01:30:00-05:00",
        allDay: false,
      },
    ],
  };
  assert.equal((await call("POST", read, snapshot))[0], 401);
  assert.equal((await call("GET", upload))[0], 401);
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await call("POST", upload, snapshot), [
      200,
      { snapshotId: snapshot.snapshotId },
    ]);
  assert.equal(
    (await call("POST", upload, { ...snapshot, title: "private" }))[0],
    422,
  );
  assert.deepEqual(await call("GET", read), [200, snapshot]);
  assert.deepEqual(await call("GET", read), [200, snapshot]);
  const empty = {
    ...snapshot,
    snapshotId: randomUUID(),
    generatedAt: "2025-11-01T13:00:00Z",
    intervals: [],
  };
  assert.equal((await call("POST", upload, empty))[0], 200);
  assert.equal((await call("POST", upload, snapshot))[0], 409);
  assert.deepEqual(await call("GET", read), [200, empty]);
});
