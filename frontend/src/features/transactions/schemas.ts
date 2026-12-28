import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import {
  currentLocalDateTime,
  toLocalDateTime,
  toPostedAtIso,
} from "@/lib/format";
import type {
  CreateTransactionInput,
  EditableTransaction,
  UpdateTransactionInput,
} from "./api";

const AMOUNT_ERROR = "Enter a positive whole IDR amount";
const POSTED_AT_ERROR = "Choose a valid date and time";

function isValidAmount(value: string): boolean {
  if (!/^\d+$/.test(value)) return false;
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount > 0;
}

function isValidLocalDateTime(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  try {
    Temporal.PlainDateTime.from(value);
    return true;
  } catch {
    return false;
  }
}

export const transactionFormSchema = z
  .object({
    kind: z.enum(["income", "expense", "transfer"]),
    amount: z.string().refine(isValidAmount, AMOUNT_ERROR),
    categoryId: z.string().nullable(),
    merchant: z.string().trim(),
    postedAt: z.string().refine(isValidLocalDateTime, POSTED_AT_ERROR),
  })
  .superRefine((values, context) => {
    if (values.merchant.length > 500) {
      context.addIssue({
        code: "custom",
        message: "Merchant must be 500 characters or fewer",
        path: ["merchant"],
      });
    }
    if (values.kind === "transfer" && values.categoryId !== null) {
      context.addIssue({
        code: "custom",
        message: "Transfer rows cannot have a category",
        path: ["categoryId"],
      });
    }
  });

export type TransactionFormValues = z.infer<typeof transactionFormSchema>;

export function getTransactionFormDefaults(
  timezone: string,
  transaction?: EditableTransaction | null,
): TransactionFormValues {
  if (transaction) {
    return {
      kind: transaction.kind,
      amount: String(transaction.amount),
      categoryId: transaction.categoryId,
      merchant: transaction.merchant ?? "",
      postedAt: toLocalDateTime(transaction.postedAt, timezone),
    };
  }

  return {
    kind: "expense",
    amount: "",
    categoryId: null,
    merchant: "",
    postedAt: currentLocalDateTime(timezone),
  };
}

export function toCreateTransactionInput(
  values: TransactionFormValues,
  timezone: string,
): CreateTransactionInput {
  const parsed = transactionFormSchema.parse(values);
  const merchant = parsed.merchant.trim();
  if (parsed.kind === "transfer") {
    throw new Error("Transfer kind is not valid for manual transactions");
  }

  return {
    kind: parsed.kind,
    amount: Number(parsed.amount),
    currency: "IDR",
    categoryId: parsed.categoryId === "" ? null : parsed.categoryId,
    merchant: parsed.kind === "income" || merchant === "" ? null : merchant,
    postedAt: toPostedAtIso(parsed.postedAt, timezone),
  };
}

export function toUpdateTransactionInput(
  values: TransactionFormValues,
  timezone: string,
  transaction: EditableTransaction,
): UpdateTransactionInput {
  const parsed = transactionFormSchema.parse(values);
  const input: UpdateTransactionInput = { amount: Number(parsed.amount) };

  if (parsed.kind !== transaction.kind) {
    input.kind = parsed.kind;
  }

  const categoryId = parsed.categoryId === "" ? null : parsed.categoryId;
  if (categoryId !== transaction.categoryId) {
    input.categoryId = categoryId;
  }

  const merchant = parsed.merchant.trim();
  const normalizedMerchant = merchant === "" ? null : merchant;
  if (normalizedMerchant !== transaction.merchant) {
    input.merchant = normalizedMerchant;
  }

  if (parsed.postedAt !== toLocalDateTime(transaction.postedAt, timezone)) {
    input.postedAt = toPostedAtIso(parsed.postedAt, timezone);
  }

  return input;
}
