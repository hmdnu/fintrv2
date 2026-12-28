import { z } from "zod";
import type { GmailAccount } from "./api";

export const gmailFormSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Enter the Gmail address")
    .max(254, "Email must be 254 characters or fewer")
    .pipe(z.email("Enter a valid email address")),
  appPassword: z
    .string()
    .trim()
    .min(1, "Enter the Google app password")
    .max(128, "App password must be 128 characters or fewer"),
});

export type GmailFormValues = z.infer<typeof gmailFormSchema>;

export function getGmailFormDefaults(
  account?: GmailAccount | null,
): GmailFormValues {
  return { email: account?.gmailAddress ?? "", appPassword: "" };
}

export function toGmailInput(values: GmailFormValues): {
  email: string;
  appPassword: string;
} {
  const parsed = gmailFormSchema.parse(values);
  return {
    email: parsed.email.toLowerCase(),
    appPassword: parsed.appPassword,
  };
}
