import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";

export const ACCOUNT_REAUTH_COOKIE = "focus_account_reauth";

const reauthIntent = z
  .object({
    purpose: z.literal("delete-account"),
    userId: z.uuid(),
    expiresAt: z.number().int().positive(),
  })
  .strict();

export type AccountReauthIntent = z.infer<typeof reauthIntent>;

function encryptionKey(env: Record<string, string | undefined> = process.env) {
  if (!env.AUTH_REAUTH_SECRET) return null;
  const key = Buffer.from(env.AUTH_REAUTH_SECRET, "base64");
  return key.length === 32 ? key : null;
}

export function googleReauthenticationConfigured(
  env: Record<string, string | undefined> = process.env,
) {
  return Boolean(encryptionKey(env));
}

export function sealAccountReauthIntent(
  userId: string,
  options: {
    now?: number;
    env?: Record<string, string | undefined>;
  } = {},
) {
  const key = encryptionKey(options.env);
  if (!key) return null;
  const now = options.now ?? Date.now();
  const intent = reauthIntent.parse({
    purpose: "delete-account",
    userId,
    expiresAt: now + 10 * 60_000,
  });
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(intent), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    iv.toString("base64url"),
    ciphertext.toString("base64url"),
    tag.toString("base64url"),
  ].join(".");
}

export function openAccountReauthIntent(
  value: string,
  options: {
    now?: number;
    env?: Record<string, string | undefined>;
  } = {},
) {
  const key = encryptionKey(options.env);
  if (!key) return null;
  const [ivPart, ciphertextPart, tagPart] = value.split(".");
  if (!ivPart || !ciphertextPart || !tagPart) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(ivPart, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(ciphertextPart, "base64url")),
      decipher.final(),
    ]).toString("utf8");
    const parsed = reauthIntent.safeParse(JSON.parse(plaintext));
    if (!parsed.success) return null;
    if (parsed.data.expiresAt <= (options.now ?? Date.now())) return null;
    return parsed.data;
  } catch {
    return null;
  }
}
