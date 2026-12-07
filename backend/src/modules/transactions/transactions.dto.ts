import { z } from "zod";

export const transactionKindSchema = z.enum(["income", "expense"]);

const transactionFields = {
  accountId: z.string().min(1).max(128),
  categoryId: z.string().min(1).max(128),
  amountIdr: z.int().positive(),
  kind: transactionKindSchema,
  description: z.string().trim().min(1).max(500),
};

export const createTransactionSchema = z.object(transactionFields);

export const updateTransactionSchema = z
  .object({
    accountId: transactionFields.accountId.optional(),
    categoryId: transactionFields.categoryId.optional(),
    amountIdr: transactionFields.amountIdr.optional(),
    kind: transactionFields.kind.optional(),
    description: transactionFields.description.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });

export const listTransactionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  accountId: z.string().min(1).max(128).optional(),
  categoryId: z.string().min(1).max(128).optional(),
});

export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;
export type ListTransactionsQuery = z.infer<typeof listTransactionsQuerySchema>;
