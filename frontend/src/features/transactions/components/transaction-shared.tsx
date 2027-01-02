import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { formatDate, formatTime } from "@/lib/format";
import type { Transaction } from "../api";

export { isEditableTransaction } from "../api";
export type { EditableTransaction } from "../api";

const ORIGIN_LABELS = {
  manual: "Manual",
  gmail: "Gmail",
  scheduled: "Scheduled",
} as const;

export function TransactionAmount({
  transaction,
}: {
  transaction: Transaction;
}) {
  if (transaction.kind === "income") {
    return (
      <span className="font-medium tabular-nums text-income">
        +{transaction.amountFormatted}
      </span>
    );
  }

  if (transaction.kind === "expense") {
    return (
      <span className="font-medium tabular-nums text-destructive">
        −{transaction.amountFormatted}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-2 font-medium tabular-nums">
      <Badge variant="outline">Transfer</Badge>
      <span className="text-foreground">{transaction.amountFormatted}</span>
    </span>
  );
}

export function TransactionOriginBadge({
  origin,
}: {
  origin: Transaction["origin"];
}) {
  return <Badge variant="outline">{ORIGIN_LABELS[origin]}</Badge>;
}

export function getTransactionCategoryName(
  transaction: Transaction,
  categoryNames: ReadonlyMap<string, string>,
): string {
  if (transaction.kind === "transfer" || transaction.categoryId === null) {
    return "Uncategorized";
  }
  return categoryNames.get(transaction.categoryId) ?? "Uncategorized";
}

type TransactionCollectionProps = {
  caption: string;
  transactions: readonly Transaction[];
  timezone: string;
  categoryNames: ReadonlyMap<string, string>;
  renderActions?: (transaction: Transaction) => ReactNode;
};

export function TransactionCollection({
  caption,
  transactions,
  timezone,
  categoryNames,
  renderActions,
}: TransactionCollectionProps) {
  return (
    <>
      <table className="hidden w-full text-sm md:table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th scope="col" className="py-2 pr-3 font-medium">
              Date
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Merchant
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Category
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Origin
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Amount
            </th>
            {renderActions ? (
              <th scope="col" className="py-2 pl-3 text-right font-medium">
                Actions
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {transactions.map((transaction) => (
            <tr key={transaction.id} className="border-b last:border-0">
              <td className="py-3 pr-3 whitespace-nowrap tabular-nums">
                {formatDate(transaction.postedAt, timezone)}
                <span className="ml-2 text-xs text-muted-foreground">
                  {formatTime(transaction.postedAt, timezone)}
                </span>
              </td>
              <td className="py-3 pr-3">{transaction.merchant ?? "No merchant"}</td>
              <td className="py-3 pr-3">
                {getTransactionCategoryName(transaction, categoryNames)}
              </td>
              <td className="py-3 pr-3">
                <TransactionOriginBadge origin={transaction.origin} />
              </td>
              <td className="py-3 text-right">
                <TransactionAmount transaction={transaction} />
              </td>
              {renderActions ? (
                <td className="py-3 pl-3 text-right">
                  {renderActions(transaction)}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="space-y-3 md:hidden">
        {transactions.map((transaction) => (
          <li
            key={transaction.id}
            className="rounded-lg border border-border p-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {transaction.merchant ?? "No merchant"}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {formatDate(transaction.postedAt, timezone)} ·{" "}
                  {formatTime(transaction.postedAt, timezone)}
                </p>
              </div>
              <TransactionAmount transaction={transaction} />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>
                {getTransactionCategoryName(transaction, categoryNames)}
              </span>
              <TransactionOriginBadge origin={transaction.origin} />
            </div>
            {renderActions ? (
              <div className="mt-2 flex justify-end">
                {renderActions(transaction)}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}
