import { z } from "zod";

const accountNameSchema = z.string().trim().min(1).max(128);
const accountKindSchema = z.enum(["bank", "wallet", "cash"]);
const accountCurrencySchema = z
  .string()
  .regex(/^\s*[A-Za-z]{3}\s*$/, "Currency must be a three-letter code")
  .transform((value) => value.trim().toUpperCase());

export const createAccountSchema = z.object({
  name: accountNameSchema,
  kind: accountKindSchema,
  currency: accountCurrencySchema.optional(),
});

export const updateAccountSchema = z
  .object({
    name: accountNameSchema.optional(),
    kind: accountKindSchema.optional(),
    currency: accountCurrencySchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });

export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;
