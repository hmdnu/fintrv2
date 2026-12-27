import { z } from "zod";
import { categoryKindSchema } from "../categories/categories.dto";

const amountSchema = z.int().positive();
const currencySchema = z.string().trim().regex(/^[A-Z]{3}$/);
const merchantSchema = z.string().trim().min(1).max(500).nullable();
const categoryIdSchema = z.string().min(1).max(128).nullable();
const postedAtSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => Date.parse(value));

export const transactionOriginSchema = z.enum(["manual", "gmail", "scheduled"]);
export const transactionKindSchema = z.enum([
  "income",
  "expense",
  "transfer",
]);

export const transactionParamsSchema = z.object({
  id: z.string().min(1),
});

export const createTransactionSchema = z.object({
  categoryId: categoryIdSchema.optional(),
  kind: categoryKindSchema,
  amount: amountSchema,
  currency: currencySchema.default("IDR"),
  merchant: merchantSchema.optional(),
  postedAt: postedAtSchema,
});

export const updateTransactionSchema = z
  .object({
    categoryId: categoryIdSchema.optional(),
    kind: categoryKindSchema.optional(),
    amount: amountSchema.optional(),
    currency: currencySchema.optional(),
    merchant: merchantSchema.optional(),
    postedAt: postedAtSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });

export const listTransactionsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional(),
    date: z.iso.date().optional(),
  })
  .refine(
    (value) => value.month === undefined || value.date === undefined,
    {
      message: "Use either month or date",
      path: ["date"],
    },
  );

export type CreateTransactionInput = z.infer<
  typeof createTransactionSchema
>;
export type UpdateTransactionInput = z.infer<
  typeof updateTransactionSchema
>;
export type ListTransactionsQuery = z.infer<
  typeof listTransactionsQuerySchema
>;
export type TransactionOrigin = z.infer<typeof transactionOriginSchema>;
export type TransactionKind = z.infer<typeof transactionKindSchema>;
