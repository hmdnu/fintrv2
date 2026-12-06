import { z } from "zod";

export const authCallbackQuerySchema = z.object({
  code: z.string().min(1).optional(),
  state: z.string().min(1).optional(),
  error: z.string().min(1).optional(),
});

export type AuthCallbackQuery = z.infer<typeof authCallbackQuerySchema>;
