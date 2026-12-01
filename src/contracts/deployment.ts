import { z } from "zod";
import {
  type DeploymentEnvironment,
  deploymentEnvironment,
} from "./data-control";

const environmentConfig = z.object({
  APP_ENV: deploymentEnvironment,
  APP_ORIGIN: z.url({ protocol: /^https?$/ }),
  NEXT_PUBLIC_SUPABASE_URL: z.url({ protocol: /^https?$/ }),
  FOCUS_OWNER_ID: z.uuid(),
});

export type DeploymentConfig = {
  environment: DeploymentEnvironment;
  appOrigin: string;
  supabaseOrigin: string;
  ownerId: string;
};

function isLoopback(url: URL) {
  return ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
}

export function parseDeploymentConfig(env: Record<string, string | undefined>) {
  const parsed = environmentConfig.safeParse({
    APP_ENV: env.APP_ENV,
    APP_ORIGIN: env.APP_ORIGIN,
    NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL,
    FOCUS_OWNER_ID: env.FOCUS_OWNER_ID,
  });
  if (!parsed.success)
    return {
      ok: false as const,
      problems: parsed.error.issues.map(
        (issue) => `${issue.path.join(".")}: ${issue.message}`,
      ),
    };
  const app = new URL(parsed.data.APP_ORIGIN);
  const supabase = new URL(parsed.data.NEXT_PUBLIC_SUPABASE_URL);
  const localEnvironment =
    parsed.data.APP_ENV === "local" || parsed.data.APP_ENV === "test";
  const problems: string[] = [];
  if (localEnvironment && !isLoopback(app))
    problems.push("local/test APP_ORIGIN 必須是本機網址");
  if (localEnvironment && !isLoopback(supabase))
    problems.push("local/test Supabase 必須是隔離的本機網址");
  if (!localEnvironment && app.protocol !== "https:")
    problems.push("staging/production APP_ORIGIN 必須使用 HTTPS");
  if (!localEnvironment && supabase.protocol !== "https:")
    problems.push("staging/production Supabase 必須使用 HTTPS");
  if (!localEnvironment && isLoopback(app))
    problems.push("staging/production 不可使用本機 APP_ORIGIN");
  if (!localEnvironment && isLoopback(supabase))
    problems.push("staging/production 不可使用本機 Supabase");
  if (new Set([app.origin, supabase.origin]).size !== 2)
    problems.push("網站及 Supabase 不可共用同一 origin");
  if (problems.length > 0) return { ok: false as const, problems };
  return {
    ok: true as const,
    config: {
      environment: parsed.data.APP_ENV as DeploymentEnvironment,
      appOrigin: app.origin,
      supabaseOrigin: supabase.origin,
      ownerId: parsed.data.FOCUS_OWNER_ID,
    } satisfies DeploymentConfig,
  };
}

export function verifyEnvironmentIsolation(configs: DeploymentConfig[]) {
  const problems: string[] = [];
  const uniqueEnvironments = new Set(
    configs.map((config) => config.environment),
  );
  if (uniqueEnvironments.size !== configs.length)
    problems.push("每個部署環境只能出現一次");
  if (
    new Set(configs.map((config) => config.appOrigin)).size !== configs.length
  )
    problems.push("不同環境不可共用 APP_ORIGIN");
  if (
    new Set(configs.map((config) => config.supabaseOrigin)).size !==
    configs.length
  )
    problems.push("不同環境不可共用 Supabase 專案");
  const allOrigins = configs.flatMap((config) => [
    config.appOrigin,
    config.supabaseOrigin,
  ]);
  if (new Set(allOrigins).size !== allOrigins.length)
    problems.push("網站及 Supabase origin 不可跨環境重用");
  if (new Set(configs.map((config) => config.ownerId)).size !== configs.length)
    problems.push("不同環境應使用獨立的測試 owner");
  return { ok: problems.length === 0, problems };
}
