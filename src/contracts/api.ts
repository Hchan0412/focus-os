import { z } from "zod";

export const resourceId = z.uuid();
export const mutationId = z.uuid();
export const expectedVersion = z.number().int().positive();

export const isoDateTime = z.iso.datetime({ offset: true });
export const isoDate = z.iso.date();

export const pagination = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();

export function validationDetails(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}
