import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { WidgetError } from "@/components/shared/widget-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { formatDate, formatTime } from "@/lib/format";
import {
  disconnectGmailAccount,
  gmailAccountsQueryOptions,
  type GmailAccount,
} from "../api";
import { GmailForm } from "./gmail-form";

const STATUS_LABELS: Record<GmailAccount["status"], string> = {
  ok: "Credential saved",
  syncing: "Syncing",
  error: "Needs attention",
};

const STATUS_VARIANTS: Record<
  GmailAccount["status"],
  "secondary" | "outline" | "destructive"
> = {
  ok: "secondary",
  syncing: "outline",
  error: "destructive",
};

function formatTimestamp(value: string, timeZone: string): string {
  return `${formatDate(value, timeZone)} ${formatTime(value, timeZone)}`;
}

const INVALIDATION_PREFIXES = [
  "gmail",
  "transactions",
  "balances",
  "cashflow",
  "reports",
] as const;

type GmailAccountsProps = {
  timezone: string;
};

export function GmailAccounts({ timezone }: GmailAccountsProps) {
  const queryClient = useQueryClient();
  const accountsQuery = useQuery(gmailAccountsQueryOptions());
  const [formOpen, setFormOpen] = useState(false);
  const [formAccount, setFormAccount] = useState<GmailAccount | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GmailAccount | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  function openConnect() {
    setFormAccount(null);
    setFormOpen(true);
  }

  function openReconnect(account: GmailAccount) {
    setFormAccount(account);
    setFormOpen(true);
  }

  async function refreshStatus() {
    setRefreshing(true);
    try {
      await Promise.all(
        INVALIDATION_PREFIXES.map((prefix) =>
          queryClient.invalidateQueries({ queryKey: [prefix] }),
        ),
      );
    } finally {
      setRefreshing(false);
    }
  }

  function openDisconnect(account: GmailAccount) {
    setDeleteTarget(account);
    setDeleteError(null);
  }

  async function confirmDisconnect() {
    if (!deleteTarget) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await disconnectGmailAccount(deleteTarget.id);
      await Promise.all(
        INVALIDATION_PREFIXES.map((prefix) =>
          queryClient.invalidateQueries({ queryKey: [prefix] }),
        ),
      );
      setDeleteTarget(null);
      toast.success("Gmail account disconnected");
    } catch (error) {
      setDeleteError(
        error instanceof ApiError
          ? error.message
          : "Unable to disconnect Gmail account. Try again.",
      );
    } finally {
      setDeletePending(false);
    }
  }

  const accounts = accountsQuery.data ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          Gmail accounts
        </CardTitle>
        <CardDescription>
          A saved credential does not prove a sync. The timestamps below show
          actual Gmail checks.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2 md:justify-end">
          <p className="text-sm leading-5 text-muted-foreground text-pretty md:mr-auto md:self-center">
            Checks Gmail automatically every minute
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 md:h-8"
            disabled={refreshing}
            aria-busy={refreshing}
            onClick={() => {
              void refreshStatus();
            }}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            Check status
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-11 md:h-8"
            onClick={openConnect}
          >
            Connect account
          </Button>
        </div>
        {accountsQuery.isPending ? (
          <div className="space-y-2" aria-busy="true">
            {Array.from({ length: 2 }, (_, index) => (
              <Skeleton key={index} className="h-20 w-full" />
            ))}
          </div>
        ) : accountsQuery.isError && accounts.length === 0 ? (
          <WidgetError
            message="Unable to load Gmail accounts"
            onRetry={() => {
              void accountsQuery.refetch();
            }}
          />
        ) : accounts.length === 0 ? (
          <div className="flex flex-col items-start gap-2">
            <Mail
              aria-hidden="true"
              className="size-5 text-muted-foreground"
            />
            <p className="text-sm font-medium">No Gmail accounts yet</p>
            <p className="text-sm text-muted-foreground">
              Connect Gmail to import transactions automatically.
            </p>
            <Button
              type="button"
              variant="outline"
              className="h-11 md:h-7"
              onClick={openConnect}
            >
              Connect Gmail account
            </Button>
          </div>
        ) : (
          <ul className="divide-y">
            {accounts.map((account) => (
              <li
                key={account.id}
                className="flex flex-col gap-3 py-3 md:flex-row md:items-start md:justify-between md:gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-medium">
                      {account.gmailAddress}
                    </p>
                    <Badge
                      variant={STATUS_VARIANTS[account.status]}
                      data-testid={`gmail-status-${account.id}`}
                    >
                      {STATUS_LABELS[account.status]}
                    </Badge>
                  </div>
                  <p
                    className="text-sm text-muted-foreground"
                    data-testid={`gmail-counts-${account.id}`}
                  >
                    <span className="font-medium text-foreground">
                      For this address
                    </span>
                    {` ${account.activeImportedTransactionCount} active imported · `}
                    {`${account.failedMessageCount} failed messages (all time)`}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Last attempt:{" "}
                    {account.lastAttemptAt
                      ? formatTimestamp(account.lastAttemptAt, timezone)
                      : "No sync attempts yet"}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Last successful sync:{" "}
                    {account.lastSuccessfulSyncAt
                      ? formatTimestamp(account.lastSuccessfulSyncAt, timezone)
                      : "No successful sync yet"}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-11 md:h-8"
                    aria-label={`Reconnect ${account.gmailAddress}`}
                    onClick={() => {
                      openReconnect(account);
                    }}
                  >
                    Reconnect
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-11 md:h-8"
                    aria-label={`Disconnect ${account.gmailAddress}`}
                    onClick={() => {
                      openDisconnect(account);
                    }}
                  >
                    Disconnect
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <GmailForm
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setFormAccount(null);
        }}
        account={formAccount}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Disconnect Gmail account"
        description="This removes the Gmail account and stops importing new email. Imported transactions stay."
        confirmLabel="Disconnect"
        pending={deletePending}
        error={deleteError}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={confirmDisconnect}
      />
    </Card>
  );
}
