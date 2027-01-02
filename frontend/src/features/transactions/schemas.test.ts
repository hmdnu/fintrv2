import { describe, expect, it } from "vitest";
import type { EditableTransaction } from "./api";
import type { TransactionFormValues } from "./schemas";
import {
  getTransactionFormDefaults,
  toCreateTransactionInput,
  toUpdateTransactionInput,
  transactionFormSchema,
} from "./schemas";

const TIMEZONE = "Asia/Jakarta";

const validValues: TransactionFormValues = {
  kind: "expense",
  amount: "250000",
  categoryId: null,
  merchant: "",
  postedAt: "2026-12-27T09:30",
};

const MERCHANT_ERROR = "Merchant must be 500 characters or fewer";
const CREATE_TRANSFER_ERROR =
  "Transfer kind is not valid for manual transactions";

function makeTransaction(
  overrides: Partial<EditableTransaction> = {},
): EditableTransaction {
  return {
    id: "tx-1",
    categoryId: "cat-food",
    kind: "expense",
    amount: 250000,
    amountFormatted: "Rp 250.000",
    currency: "IDR",
    merchant: "Warung",
    postedAt: "2026-12-27T02:30:45Z",
    origin: "manual",
    createdAt: "2026-12-27T02:30:45Z",
    updatedAt: "2026-12-27T02:30:45Z",
    ...overrides,
  };
}

function formIssues(values: Record<string, unknown>) {
  const result = transactionFormSchema.safeParse(values);
  if (result.success) throw new Error("Expected form validation to fail");
  return result.error.issues;
}

describe("toCreateTransactionInput", () => {
  it("maps form values to the create request in the user timezone", () => {
    expect(toCreateTransactionInput(validValues, TIMEZONE)).toEqual({
      kind: "expense",
      amount: 250000,
      currency: "IDR",
      categoryId: null,
      merchant: null,
      postedAt: "2026-12-27T02:30:00Z",
    });
  });

  it("trims the merchant and keeps a selected category for expenses", () => {
    const input = toCreateTransactionInput(
      {
        ...validValues,
        merchant: "  Salary  ",
        categoryId: "category-1",
      },
      TIMEZONE,
    );

    expect(input.merchant).toBe("Salary");
    expect(input.categoryId).toBe("category-1");
  });

  it("maps income merchant to null even when stale input exists", () => {
    const input = toCreateTransactionInput(
      {
        ...validValues,
        kind: "income",
        merchant: "  Salary  ",
      },
      TIMEZONE,
    );

    expect(input).toEqual({
      kind: "income",
      amount: 250000,
      currency: "IDR",
      categoryId: null,
      merchant: null,
      postedAt: "2026-12-27T02:30:00Z",
    });
  });

  it("rejects transfer kind for manual transactions", () => {
    expect(() =>
      toCreateTransactionInput({ ...validValues, kind: "transfer" }, TIMEZONE),
    ).toThrowError(CREATE_TRANSFER_ERROR);
  });
});

describe("toUpdateTransactionInput", () => {
  it("returns only the amount for a no-op save", () => {
    const transaction = makeTransaction();

    expect(
      toUpdateTransactionInput(
        getTransactionFormDefaults(TIMEZONE, transaction),
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000 });
  });

  it("returns only the amount for a no-op Gmail transfer save", () => {
    const transaction = makeTransaction({
      kind: "transfer",
      categoryId: null,
      merchant: "Transfer to savings",
      currency: "SGD",
      amountFormatted: "SGD 250",
      origin: "gmail",
    });

    expect(
      toUpdateTransactionInput(
        getTransactionFormDefaults(TIMEZONE, transaction),
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000 });
  });

  it("includes a changed kind only", () => {
    const transaction = makeTransaction();

    expect(
      toUpdateTransactionInput(
        { ...getTransactionFormDefaults(TIMEZONE, transaction), kind: "income" },
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000, kind: "income" });
  });

  it("includes a changed category only", () => {
    const transaction = makeTransaction();

    expect(
      toUpdateTransactionInput(
        { ...getTransactionFormDefaults(TIMEZONE, transaction), categoryId: "cat-other" },
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000, categoryId: "cat-other" });
  });

  it("normalizes an empty category to null when it changes", () => {
    const transaction = makeTransaction();

    expect(
      toUpdateTransactionInput(
        { ...getTransactionFormDefaults(TIMEZONE, transaction), categoryId: "" },
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000, categoryId: null });
  });

  it("omits an empty category when the transaction already has none", () => {
    const transaction = makeTransaction({ categoryId: null });

    expect(
      toUpdateTransactionInput(
        { ...getTransactionFormDefaults(TIMEZONE, transaction), categoryId: "" },
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000 });
  });

  it("includes a trimmed changed merchant only", () => {
    const transaction = makeTransaction({ merchant: null });

    expect(
      toUpdateTransactionInput(
        { ...getTransactionFormDefaults(TIMEZONE, transaction), merchant: "  Salary  " },
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000, merchant: "Salary" });
  });

  it("normalizes a blank merchant to null when it changes", () => {
    const transaction = makeTransaction();

    expect(
      toUpdateTransactionInput(
        { ...getTransactionFormDefaults(TIMEZONE, transaction), merchant: "   " },
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000, merchant: null });
  });

  it("never clears an unchanged merchant when kind becomes income", () => {
    const transaction = makeTransaction({ merchant: "Freelance client" });

    expect(
      toUpdateTransactionInput(
        { ...getTransactionFormDefaults(TIMEZONE, transaction), kind: "income" },
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000, kind: "income" });
  });

  it("keeps a typed income merchant instead of dropping it", () => {
    const transaction = makeTransaction({ kind: "income", merchant: null });

    expect(
      toUpdateTransactionInput(
        {
          ...getTransactionFormDefaults(TIMEZONE, transaction),
          merchant: "Draft client",
        },
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000, merchant: "Draft client" });
  });

  it("preserves the original seconds when only the amount changes", () => {
    const transaction = makeTransaction();
    const values = getTransactionFormDefaults(TIMEZONE, transaction);

    expect(values.postedAt).toBe("2026-12-27T09:30");
    expect(transaction.postedAt).toBe("2026-12-27T02:30:45Z");
    expect(
      toUpdateTransactionInput(
        { ...values, amount: "300000" },
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 300000 });
  });

  it("converts a changed local date time with the timezone", () => {
    const transaction = makeTransaction();

    expect(
      toUpdateTransactionInput(
        {
          ...getTransactionFormDefaults(TIMEZONE, transaction),
          postedAt: "2026-12-27T10:15",
        },
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000, postedAt: "2026-12-27T03:15:00Z" });
  });

  it("includes every changed field and never a currency", () => {
    const transaction = makeTransaction();
    const input = toUpdateTransactionInput(
      {
        kind: "income",
        amount: "300000",
        categoryId: "cat-salary",
        merchant: "  Salary  ",
        postedAt: "2026-12-27T10:15",
      },
      TIMEZONE,
      transaction,
    );

    expect(input).toEqual({
      amount: 300000,
      kind: "income",
      categoryId: "cat-salary",
      merchant: "Salary",
      postedAt: "2026-12-27T03:15:00Z",
    });
    expect(input).not.toHaveProperty("currency");
  });

  it("clears the category when an expense becomes a transfer", () => {
    const transaction = makeTransaction();

    expect(
      toUpdateTransactionInput(
        {
          ...getTransactionFormDefaults(TIMEZONE, transaction),
          kind: "transfer",
          categoryId: null,
        },
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000, kind: "transfer", categoryId: null });
  });

  it("clears a legacy category when saving a transfer", () => {
    const transaction = makeTransaction({
      kind: "transfer",
      categoryId: "cat-legacy",
      origin: "gmail",
    });

    expect(
      toUpdateTransactionInput(
        getTransactionFormDefaults(TIMEZONE, transaction),
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000, categoryId: null });
  });

  it("sets a category when a transfer becomes an expense", () => {
    const transaction = makeTransaction({ kind: "transfer", categoryId: null });

    expect(
      toUpdateTransactionInput(
        {
          ...getTransactionFormDefaults(TIMEZONE, transaction),
          kind: "expense",
          categoryId: "cat-food",
        },
        TIMEZONE,
        transaction,
      ),
    ).toEqual({ amount: 250000, kind: "expense", categoryId: "cat-food" });
  });

  it("preserves a Gmail merchant across income and expense round trips", () => {
    const income = makeTransaction({
      kind: "income",
      merchant: "Freelance client",
      origin: "gmail",
    });
    const incomeValues = getTransactionFormDefaults(TIMEZONE, income);

    expect(toUpdateTransactionInput(incomeValues, TIMEZONE, income)).toEqual({
      amount: 250000,
    });
    expect(
      toUpdateTransactionInput(
        { ...incomeValues, kind: "expense" },
        TIMEZONE,
        income,
      ),
    ).toEqual({ amount: 250000, kind: "expense" });

    const expense = makeTransaction({
      kind: "expense",
      merchant: "Freelance client",
      origin: "gmail",
    });
    expect(
      toUpdateTransactionInput(
        { ...getTransactionFormDefaults(TIMEZONE, expense), kind: "income" },
        TIMEZONE,
        expense,
      ),
    ).toEqual({ amount: 250000, kind: "income" });
  });
});

describe("transactionFormSchema", () => {
  it("rejects zero, negative, decimal, and unsafe integer amounts", () => {
    for (const amount of ["0", "-5", "10.5", "9007199254740992"]) {
      const result = transactionFormSchema.safeParse({
        ...validValues,
        amount,
      });
      expect(result.success).toBe(false);
      if (result.success) continue;
      expect(result.error.issues[0]?.message).toBe(
        "Enter a positive whole IDR amount",
      );
    }
  });

  it("rejects an invalid date and time", () => {
    const result = transactionFormSchema.safeParse({
      ...validValues,
      postedAt: "2026-02-30T09:30",
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues[0]?.message).toBe("Choose a valid date and time");
  });

  it("rejects a 501-character merchant for every kind", () => {
    for (const kind of ["income", "expense", "transfer"] as const) {
      const issues = formIssues({
        ...validValues,
        kind,
        categoryId: null,
        merchant: "x".repeat(501),
      });

      expect(issues[0]?.message).toBe(MERCHANT_ERROR);
      expect(issues[0]?.path).toEqual(["merchant"]);
    }
  });

  it("accepts a 500-character merchant for every kind", () => {
    for (const kind of ["income", "expense", "transfer"] as const) {
      expect(
        transactionFormSchema.safeParse({
          ...validValues,
          kind,
          categoryId: null,
          merchant: "x".repeat(500),
        }).success,
      ).toBe(true);
    }
  });

  it("nullifies a transfer category during validation", () => {
    const result = transactionFormSchema.safeParse({
      ...validValues,
      kind: "transfer",
      categoryId: "cat-food",
    });

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.categoryId).toBeNull();
  });

  it("accepts a transfer without a category", () => {
    expect(
      transactionFormSchema.safeParse({
        ...validValues,
        kind: "transfer",
        categoryId: null,
      }).success,
    ).toBe(true);
  });
});

describe("getTransactionFormDefaults", () => {
  it("starts an expense with empty fields and a local date time", () => {
    const defaults = getTransactionFormDefaults(TIMEZONE);
    expect(defaults.kind).toBe("expense");
    expect(defaults.amount).toBe("");
    expect(defaults.categoryId).toBeNull();
    expect(defaults.merchant).toBe("");
    expect(defaults.postedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });

  it("maps an editable transaction into local edit defaults", () => {
    expect(
      getTransactionFormDefaults(
        TIMEZONE,
        makeTransaction({
          kind: "income",
          categoryId: "cat-1",
          merchant: null,
        }),
      ),
    ).toEqual({
      kind: "income",
      amount: "250000",
      categoryId: "cat-1",
      merchant: "",
      postedAt: "2026-12-27T09:30",
    });
  });

  it("defaults a legacy Gmail transfer category to null", () => {
    const defaults = getTransactionFormDefaults(
      TIMEZONE,
      makeTransaction({
        kind: "transfer",
        categoryId: "cat-legacy",
        origin: "gmail",
      }),
    );

    expect(defaults.categoryId).toBeNull();
  });

  it("maps a Gmail transfer into local edit defaults", () => {
    expect(
      getTransactionFormDefaults(
        TIMEZONE,
        makeTransaction({
          kind: "transfer",
          categoryId: null,
          merchant: "Transfer out",
          origin: "gmail",
        }),
      ),
    ).toEqual({
      kind: "transfer",
      amount: "250000",
      categoryId: null,
      merchant: "Transfer out",
      postedAt: "2026-12-27T09:30",
    });
  });
});
