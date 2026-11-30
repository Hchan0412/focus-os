import { z } from "zod";

export const authConfig = z.object({
  url: z.url({ protocol: /^https?$/ }),
  key: z.string().min(1),
  ownerId: z.uuid(),
});

export const credentials = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(1024),
});

export const timezone = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((value) => {
    if (!/^[A-Za-z][A-Za-z0-9/_+-]*$/.test(value)) return false;
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });
