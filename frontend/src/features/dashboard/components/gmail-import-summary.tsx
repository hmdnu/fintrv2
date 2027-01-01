import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { WidgetError } from "@/components/shared/widget-error";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { gmailAccountsQueryOptions } from "@/features/gmail/api";
import { formatDate, formatTime } from "@/lib/format";

type GmailImportSummaryProps = {
  timezone: string;
};

export function GmailImportSummary({ timezone }: GmailImportSummaryProps) {
  const accountsQuery = useQuery(gmailAccountsQueryOptions());
  const accounts = accountsQuery.data ?? [];
  const activeImported = accounts.reduce(
    (total, account) => total + account.activeImportedTransactionCount,
    0,
  );
  const failedMessages = accounts.reduce(
    (total, account) => total + account.failedMessageCount,
    0,
  );
  const latestSuccessfulSync = accounts.reduce<string | null>(
    (latest, account) => {
      if (account.lastSuccessfulSyncAt === null) return latest;
      if (
        latest === null ||
        Date.parse(account.lastSuccessfulSyncAt) > Date.parse(latest)
      ) {
        return account.lastSuccessfulSyncAt;
      }
      return latest;
    },
    null,
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          Gmail import
        </CardTitle>
        <CardDescription>Automatic checks every minute</CardDescription>
      </CardHeader>
      <CardContent>
        {accountsQuery.isPending ? (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-64" />
          </div>
        ) : accountsQuery.isError ? (
          <WidgetError
            message="Unable to load Gmail import"
            onRetry={() => {
              void accountsQuery.refetch();
            }}
          />
        ) : accounts.length === 0 ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm font-medium">No Gmail imports yet</p>
            <Link
              to="/settings"
              className="inline-flex min-h-11 items-center text-sm font-medium text-primary-text hover:underline lg:min-h-7"
            >
              Manage Gmail import
            </Link>
          </div>
        ) : (
          <div className="space-y-1 text-sm">
            <p className="text-muted-foreground">
              {accounts.length === 1
                ? "For this address"
                : "For connected addresses"}
            </p>
            <p className="font-medium tabular-nums">
              {activeImported} active imported transactions
            </p>
            <p className="text-muted-foreground tabular-nums">
              {failedMessages} failed messages (all time)
            </p>
            <p className="text-muted-foreground">
              Last successful sync:{" "}
              {latestSuccessfulSync === null
                ? "No successful sync yet"
                : `${formatDate(latestSuccessfulSync, timezone)} ${formatTime(latestSuccessfulSync, timezone)}`}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
