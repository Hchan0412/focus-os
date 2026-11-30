import { afterEach, describe, expect, it, vi } from "vitest";
import {
  googlePocEncryptionAvailable,
  openGooglePocOAuthState,
  openGooglePocRefreshSession,
  sealGooglePocOAuthState,
  sealGooglePocRefreshSession,
} from "../../src/server/calendar/google-poc-crypto";

const userId = "64484675-42ac-429c-8628-f472a99d502c";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Google Calendar PoC encrypted sessions", () => {
  it("round-trips OAuth state without exposing a userId or PKCE verifier", () => {
    vi.stubEnv(
      "GOOGLE_TOKEN_ENCRYPTION_KEY",
      Buffer.alloc(32, 7).toString("base64"),
    );
    const state = {
      userId,
      codeVerifier: "v".repeat(64),
      expiresAtMs: Date.now() + 60_000,
    };
    const sealed = sealGooglePocOAuthState(state);
    expect(sealed).toBeTruthy();
    expect(sealed).not.toContain(userId);
    expect(sealed).not.toContain(state.codeVerifier);
    expect(sealed ? openGooglePocOAuthState(sealed) : null).toEqual(state);
  });

  it("rejects tampered refresh-token sessions", () => {
    vi.stubEnv(
      "GOOGLE_TOKEN_ENCRYPTION_KEY",
      Buffer.alloc(32, 9).toString("base64"),
    );
    const sealed = sealGooglePocRefreshSession({
      userId,
      refreshToken: "refresh-token-value",
    });
    expect(sealed).toBeTruthy();
    const parts = sealed?.split(".") ?? [];
    const tag = parts[3] ?? "";
    parts[3] = `${tag.startsWith("A") ? "B" : "A"}${tag.slice(1)}`;
    expect(
      parts.length === 4 ? openGooglePocRefreshSession(parts.join(".")) : null,
    ).toBeNull();
  });

  it("requires a 32-byte encryption key", () => {
    vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", "too-short");
    expect(googlePocEncryptionAvailable()).toBe(false);
    expect(
      sealGooglePocRefreshSession({ userId, refreshToken: "refresh-token" }),
    ).toBeNull();
  });
});
