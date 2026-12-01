import { z } from "zod";

export const focusOutcome = z
  .strictObject({
    completed: z.boolean(),
    progressNote: z.string().trim().max(2_000).nullable(),
  })
  .superRefine((value, context) => {
    if (!value.completed && !value.progressNote)
      context.addIssue({
        code: "custom",
        path: ["progressNote"],
        message: "結束專注時請記下已完成或推進的內容",
      });
  });

export const focusNudgeRequest = z
  .strictObject({
    previousNudge: z.string().trim().max(120).nullable(),
  })
  .strict();
