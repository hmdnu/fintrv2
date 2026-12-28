import { z } from "zod";

export const gmailAccountStatusSchema = z.enum(["ok", "syncing", "error"]);
export type GmailAccountStatus = z.infer<typeof gmailAccountStatusSchema>;

export const gmailCredentialsSchema = z.object({
  email: z
    .string()
    .trim()
    .max(254)
    .pipe(z.email())
    .transform((value) => value.toLowerCase()),
  appPassword: z.string().trim().min(1).max(128),
});

export const gmailAccountParamsSchema = z.object({
  id: z.string().min(1),
});

export type GmailCredentialsInput = z.infer<
  typeof gmailCredentialsSchema
>;
