import { z } from "zod";
import { timezoneSchema } from "../../libs/timezone.lib";

export const startGoogleQuerySchema = z.object({
  stayLoggedIn: z.enum(["true", "false"]).optional(),
});

export const callbackQuerySchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
});

export const updateTimezoneSchema = z.object({
  timezone: timezoneSchema,
});

export const googleConfigSchema = z.object({
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_REDIRECT_URI: z.url().refine((value) => {
    try {
      const url = new URL(value);
      return url.search === "" && url.hash === "";
    } catch {
      return false;
    }
  }),
});

export const googleClaimsSchema = z.object({
  sub: z.string().min(1),
  email: z.email(),
  email_verified: z.literal(true),
  exp: z.number().int().positive(),
  nonce: z.string().min(1),
});

export type GoogleConfig = z.infer<typeof googleConfigSchema>;
