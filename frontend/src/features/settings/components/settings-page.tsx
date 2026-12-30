import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { RoutePending } from "@/app/route-state";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { formatIDR } from "@/lib/format";
import { authKeys, currentUserQueryOptions } from "@/features/auth/api";
import type { PublicUser } from "@/features/auth/api";
import {
  balancesQueryOptions,
  setStarterBalance,
} from "@/features/balances/api";
import { GmailAccounts } from "@/features/gmail/components/gmail-accounts";
import { updateTimezone } from "../api";
import {
  starterBalanceFormSchema,
  timezoneFormSchema,
} from "../schemas";
import { TimezoneCombobox } from "./timezone-combobox";

const TIMEZONE_INVALIDATION_PREFIXES = [
  "transactions",
  "balances",
  "cashflow",
  "reports",
  "income-schedules",
  "gmail",
] as const;

function ProfileCard({ user }: { user: PublicUser }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          Profile
        </CardTitle>
        <CardDescription>Your sign-in account.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Label htmlFor="settings-email">Email</Label>
        <Input
          id="settings-email"
          type="email"
          value={user.email}
          readOnly
          className="min-h-11 md:min-h-0"
        />
      </CardContent>
    </Card>
  );
}

function TimezoneCard({ user }: { user: PublicUser }) {
  const queryClient = useQueryClient();
  const [selectedTimezone, setSelectedTimezone] = useState<string | null>(
    null,
  );
  const timezone = selectedTimezone ?? user.timezone;
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSave() {
    const parsed = timezoneFormSchema.safeParse({ timezone });
    if (!parsed.success) {
      setFieldError(
        parsed.error.issues[0]?.message ?? "Choose a valid IANA timezone",
      );
      return;
    }

    setFieldError(null);
    setGeneralError(null);
    setPending(true);
    try {
      const updatedUser = await updateTimezone(parsed.data.timezone);
      queryClient.setQueryData(authKeys.me, updatedUser);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: authKeys.me }),
        ...TIMEZONE_INVALIDATION_PREFIXES.map((prefix) =>
          queryClient.invalidateQueries({ queryKey: [prefix] }),
        ),
      ]);
      setSelectedTimezone(null);
      toast.success("Timezone updated");
    } catch (error) {
      setGeneralError(
        error instanceof ApiError
          ? error.message
          : "Unable to update timezone. Try again.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          Timezone
        </CardTitle>
        <CardDescription>
          Dates, periods, and sync times use this timezone.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="settings-timezone">Timezone</Label>
            <TimezoneCombobox
              id="settings-timezone"
              value={timezone}
              onValueChange={setSelectedTimezone}
              aria-invalid={Boolean(fieldError)}
              aria-describedby={
                fieldError ? "settings-timezone-error" : undefined
              }
            />
            {fieldError ? (
              <p
                id="settings-timezone-error"
                className="text-sm text-destructive"
              >
                {fieldError}
              </p>
            ) : null}
          </div>

          {generalError ? (
            <p className="text-sm text-destructive" role="alert">
              {generalError}
            </p>
          ) : null}

          <Button
            type="submit"
            className="min-h-11 self-start md:min-h-0"
            disabled={pending}
            aria-busy={pending}
          >
            Save timezone
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function StarterBalanceCard() {
  const queryClient = useQueryClient();
  const balancesQuery = useQuery(balancesQueryOptions());
  const idrBalance = balancesQuery.data?.find(
    (balance) => balance.currency === "IDR",
  );
  const [draft, setDraft] = useState<string | null>(null);
  const value = balancesQuery.isSuccess
    ? (draft ?? (idrBalance ? String(idrBalance.starterBalance) : "0"))
    : "";
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const parsedPreview = starterBalanceFormSchema.safeParse({
    starterBalance: value,
  });
  const preview = parsedPreview.success
    ? `Preview: ${formatIDR(Number(parsedPreview.data.starterBalance))}`
    : "Whole rupiah only. Negative values are allowed.";

  async function handleSave() {
    const parsed = starterBalanceFormSchema.safeParse({
      starterBalance: value,
    });
    if (!parsed.success) {
      setFieldError(
        parsed.error.issues[0]?.message ?? "Enter a valid whole IDR amount",
      );
      return;
    }

    setFieldError(null);
    setGeneralError(null);
    setPending(true);
    try {
      await setStarterBalance(Number(parsed.data.starterBalance));
      await queryClient.invalidateQueries({ queryKey: ["balances"] });
      toast.success("Starter balance updated");
    } catch (error) {
      setGeneralError(
        error instanceof ApiError
          ? error.message
          : "Unable to update starter balance. Try again.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          Starter balance
        </CardTitle>
        <CardDescription>
          Opening IDR balance before recorded transactions.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {balancesQuery.isPending ? (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : balancesQuery.isError ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-negative">
              Unable to load starter balance
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-11 md:h-7"
              onClick={() => {
                void balancesQuery.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void handleSave();
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="settings-starter-balance">
                Starter balance (IDR)
              </Label>
              <Input
                id="settings-starter-balance"
                type="text"
                className="min-h-11 md:min-h-0"
                autoComplete="off"
                value={value}
                aria-invalid={Boolean(fieldError)}
                aria-describedby={
                  fieldError
                    ? "settings-starter-preview settings-starter-error"
                    : "settings-starter-preview"
                }
                onChange={(event) => setDraft(event.target.value)}
              />
              <p
                id="settings-starter-preview"
                className="text-sm text-muted-foreground tabular-nums"
              >
                {preview}
              </p>
              {fieldError ? (
                <p
                  id="settings-starter-error"
                  className="text-sm text-destructive"
                >
                  {fieldError}
                </p>
              ) : null}
            </div>

            {generalError ? (
              <p className="text-sm text-destructive" role="alert">
                {generalError}
              </p>
            ) : null}

            <Button
              type="submit"
              className="min-h-11 self-start md:min-h-0"
              disabled={pending}
              aria-busy={pending}
            >
              Save starter balance
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export default function SettingsPage() {
  const { data: user } = useQuery(currentUserQueryOptions());

  if (!user) return <RoutePending />;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Manage your profile, balance, and Gmail import.
        </p>
        <p data-testid="app-version" className="text-xs text-muted-foreground">
          Version {import.meta.env.APP_VERSION}
        </p>
      </header>

      <ProfileCard user={user} />
      <TimezoneCard user={user} />
      <StarterBalanceCard />
      <GmailAccounts timezone={user.timezone} />
    </div>
  );
}
