import { formatMoney } from "../../libs/money.lib";
import type { Transaction } from "./transactions.service";
import type { TransactionKind, TransactionOrigin } from "./transactions.dto";

const KIND_LABELS: Record<TransactionKind, string> = {
  income: "Income",
  expense: "Expense",
  transfer: "Transfer",
};

const ORIGIN_LABELS: Record<TransactionOrigin, string> = {
  manual: "Manual",
  gmail: "Gmail",
  scheduled: "Scheduled",
};

type DisplayFormatters = {
  readonly date: Intl.DateTimeFormat;
  readonly time: Intl.DateTimeFormat;
};

const formatterCache = new Map<string, DisplayFormatters>();

function getDisplayFormatters(timeZone: string): DisplayFormatters {
  const cached = formatterCache.get(timeZone);
  if (cached) {
    return cached;
  }
  const formatters = {
    date: new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone,
    }),
    time: new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone,
    }),
  };
  formatterCache.set(timeZone, formatters);
  return formatters;
}

export function getTransactionSearchValues(
  transaction: Transaction,
  categoryName: string | null | undefined,
  timeZone: string,
): readonly string[] {
  const formatters = getDisplayFormatters(timeZone);
  const postedAt = new Date(transaction.postedAt);
  const formattedAmount = formatMoney(transaction.amount, transaction.currency);
  const values = [
    transaction.merchant ?? "No merchant",
    transaction.kind === "transfer"
      ? "Uncategorized"
      : (categoryName ?? "Uncategorized"),
    KIND_LABELS[transaction.kind],
    ORIGIN_LABELS[transaction.origin],
    formattedAmount,
    formatters.date.format(postedAt),
    formatters.time.format(postedAt),
  ];
  if (transaction.kind === "income") {
    values.push(`+${formattedAmount}`);
  } else if (transaction.kind === "expense") {
    values.push(`−${formattedAmount}`);
  }
  return values;
}
