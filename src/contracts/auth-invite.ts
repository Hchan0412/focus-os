import { z } from "zod";

export const inviteEmail = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));

export const inviteId = z.uuid();

export const accountInviteStatus = z.enum(["pending", "accepted", "revoked"]);

export type AccountInviteStatus = z.infer<typeof accountInviteStatus>;
