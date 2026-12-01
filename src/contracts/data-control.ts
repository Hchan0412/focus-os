import { z } from "zod";

export const accountDeleteInput = z
  .object({
    password: z.string().min(1).max(1024),
    confirmation: z.literal("DELETE MY ACCOUNT"),
  })
  .strict();

export const deploymentEnvironment = z.enum([
  "local",
  "test",
  "preview",
  "staging",
  "production",
]);

export type DeploymentEnvironment = z.infer<typeof deploymentEnvironment>;
