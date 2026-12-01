import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { parseEnv } from "node:util";

const statusOutput = execFileSync(
  "pnpm",
  ["exec", "supabase", "status", "--env", "--agent", "no"],
  {
    encoding: "utf8",
    env: {
      ...process.env,
      SUPABASE_EXPERIMENTAL_STACK: "1",
      SUPABASE_AGENT: "no",
    },
  },
);
const local = parseEnv(statusOutput);
const sourceUrl = new URL(local.DB_URL);
if (
  sourceUrl.protocol !== "postgresql:" ||
  !["localhost", "127.0.0.1", "::1"].includes(sourceUrl.hostname)
)
  throw new Error("Backup rehearsal requires the isolated loopback database");

const pgBin = process.env.PG_BIN?.replace(/\/$/, "") ?? "";
const executable = (name) => (pgBin ? `${pgBin}/${name}` : name);
const databaseName = `focus_os_rehearsal_${randomBytes(4).toString("hex")}`;
const password = decodeURIComponent(sourceUrl.password || "postgres");
const baseEnvironment = {
  ...process.env,
  PGPASSWORD: password,
};
const scratchUrl = new URL(sourceUrl);
scratchUrl.pathname = `/${databaseName}`;

function psql(databaseUrl, sql) {
  return execFileSync(
    executable("psql"),
    [
      databaseUrl,
      "--no-psqlrc",
      "--set",
      "ON_ERROR_STOP=1",
      "--tuples-only",
      "--no-align",
      "--command",
      sql,
    ],
    {
      encoding: "utf8",
      env: baseEnvironment,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 100 * 1024 * 1024,
    },
  ).trim();
}

let created = false;
try {
  psql(sourceUrl.href, `CREATE DATABASE "${databaseName}" TEMPLATE template0`);
  created = true;
  psql(
    scratchUrl.href,
    `drop schema if exists public cascade;
     drop schema if exists auth cascade;
     drop schema if exists supabase_migrations cascade`,
  );
  const dump = execFileSync(
    executable("pg_dump"),
    [
      "--format=custom",
      "--no-owner",
      "--no-acl",
      "--schema=public",
      "--schema=auth",
      "--schema=supabase_migrations",
      "--dbname",
      sourceUrl.href,
    ],
    {
      env: baseEnvironment,
      maxBuffer: 500 * 1024 * 1024,
    },
  );
  execFileSync(
    executable("pg_restore"),
    ["--no-owner", "--no-acl", "--dbname", scratchUrl.href],
    {
      env: baseEnvironment,
      input: dump,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 100 * 1024 * 1024,
    },
  );
  const verified = psql(
    scratchUrl.href,
    `select
      (select count(*) from public.profiles)::text || '|' ||
      (select count(*) from public.tasks)::text || '|' ||
      (select count(*) from public.inbox_items)::text || '|' ||
      (select count(*) from supabase_migrations.schema_migrations
        where version in ('202612010029', '202612010030'))::text`,
  );
  const [profiles, tasks, inboxItems, migrationsApplied] = verified.split("|");
  if (migrationsApplied !== "2")
    throw new Error("Restored database is missing DEV-022 migration");
  console.log(
    JSON.stringify({
      status: "PASS",
      database: databaseName,
      restored: { profiles, tasks, inboxItems },
      migration: ["202612010029", "202612010030"],
      intermediateFiles: 0,
    }),
  );
} finally {
  if (created) {
    psql(
      sourceUrl.href,
      `select pg_terminate_backend(pid)
         from pg_stat_activity
        where datname = '${databaseName}'`,
    );
    psql(sourceUrl.href, `drop database if exists "${databaseName}"`);
  }
}
