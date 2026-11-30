import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { z } from "zod";

const oauthState = z.strictObject({
  userId: z.uuid(),
  codeVerifier: z.string().min(43).max(128),
  expiresAtMs: z.number().int().positive(),
});

const refreshSession = z.strictObject({
  userId: z.uuid(),
  refreshToken: z.string().min(1),
});

export type GooglePocOAuthState = z.infer<typeof oauthState>;
export type GooglePocRefreshSession = z.infer<typeof refreshSession>;

export const GOOGLE_POC_REFRESH_COOKIE = "focus_google_poc_refresh";

function encryptionKey() {
  const encoded = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY?.trim();
  if (!encoded) return null;
  const decoded = Buffer.from(encoded, "base64");
  if (decoded.length !== 32) return null;
  return createHash("sha256").update(decoded).digest();
}

export function googlePocEncryptionAvailable() {
  return encryptionKey() !== null;
}

function seal(value: unknown) {
  const key = encryptionKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    iv.toString("base64url"),
    encrypted.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
  ].join(".");
}

function open(value: string) {
  const key = encryptionKey();
  if (!key) return null;
  const [version, ivValue, encryptedValue, tagValue] = value.split(".");
  if (version !== "v1" || !ivValue || !encryptedValue || !tagValue) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(ivValue, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
    return JSON.parse(
      Buffer.concat([
        decipher.update(Buffer.from(encryptedValue, "base64url")),
        decipher.final(),
      ]).toString("utf8"),
    ) as unknown;
  } catch {
    return null;
  }
}

export function sealGooglePocOAuthState(state: GooglePocOAuthState) {
  return seal(oauthState.parse(state));
}

export function openGooglePocOAuthState(value: string) {
  const parsed = oauthState.safeParse(open(value));
  return parsed.success ? parsed.data : null;
}

export function sealGooglePocRefreshSession(session: GooglePocRefreshSession) {
  return seal(refreshSession.parse(session));
}

export function openGooglePocRefreshSession(value: string) {
  const parsed = refreshSession.safeParse(open(value));
  return parsed.success ? parsed.data : null;
}
