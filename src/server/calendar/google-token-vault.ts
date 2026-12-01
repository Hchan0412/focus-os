import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type SealedGoogleSecret = {
  ciphertext: string;
  iv: string;
  tag: string;
  keyVersion: string;
};

function encryptionKey() {
  const encoded = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY?.trim();
  if (!encoded) return null;
  try {
    const key = Buffer.from(encoded, "base64");
    return key.length === 32 ? key : null;
  } catch {
    return null;
  }
}

export function googleTokenEncryptionAvailable() {
  return encryptionKey() !== null;
}

export function sealGoogleSecret(value: string): SealedGoogleSecret | null {
  if (!value) return null;
  const key = encryptionKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return {
    ciphertext: encrypted.toString("base64url"),
    iv: iv.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    keyVersion: "v1",
  };
}

export function openGoogleSecret(sealed: SealedGoogleSecret) {
  if (sealed.keyVersion !== "v1") return null;
  const key = encryptionKey();
  if (!key) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(sealed.iv, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(sealed.tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(sealed.ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}
