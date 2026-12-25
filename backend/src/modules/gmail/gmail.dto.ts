import { z } from "zod";

export const gmailOAuthConfigSchema = z.object({
  GMAIL_CLIENT_ID: z.string().min(1),
  GMAIL_CLIENT_SECRET: z.string().min(1),
  GMAIL_REDIRECT_URI: z.url().refine((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === "https:" || url.protocol === "http:") &&
        url.search === "" &&
        url.hash === ""
      );
    } catch {
      return false;
    }
  }),
});

export const gmailAccountParamsSchema = z.object({
  id: z.string().min(1),
});

export const gmailProfileSchema = z.object({
  emailAddress: z.email(),
});

export type GmailOAuthConfig = z.infer<typeof gmailOAuthConfigSchema>;
