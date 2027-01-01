import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearch } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { currentUserQueryOptions, startGoogleOAuth } from "../api";
import { normalizeReturnTo, readReturnTo, saveReturnTo } from "../utils";

export default function LoginPage() {
  const router = useRouter();
  const search = useSearch({ from: "/login" });
  const userQuery = useQuery(currentUserQueryOptions());
  const [pending, setPending] = useState(false);
  const [stayLoggedIn, setStayLoggedIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestedReturnTo = normalizeReturnTo(
    search.returnTo ?? readReturnTo(),
  );
  const restored = userQuery.data !== undefined;

  useEffect(() => {
    if (restored) {
      router.history.replace(requestedReturnTo);
    }
  }, [restored, requestedReturnTo, router]);

  const restoreFailed =
    userQuery.error !== null &&
    !(userQuery.error instanceof ApiError && userQuery.error.status === 401);

  async function beginGoogleSignIn() {
    setPending(true);
    setError(null);
    saveReturnTo(search.returnTo ?? readReturnTo());

    try {
      const authorizationUrl = await startGoogleOAuth({ stayLoggedIn });
      window.location.assign(authorizationUrl);
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.message
          ? cause.message
          : "Unable to start Google sign-in";
      setError(message);
      toast.error(message);
      setPending(false);
    }
  }

  if (userQuery.isPending) {
    return (
      <main
        aria-busy="true"
        aria-label="Restoring session"
        className="flex min-h-svh items-center justify-center bg-background px-4 py-10"
      >
        <div className="flex w-full max-w-[368px] flex-col items-center rounded-2xl border border-border bg-card p-5 text-center shadow-sm sm:p-6">
          <span className="mb-6 flex items-center justify-center gap-2 text-2xl font-semibold tracking-tight text-primary-text">
            <img
              src="/favicon.svg"
              alt=""
              aria-hidden="true"
              className="size-8"
            />
            K.A.S
          </span>
          <div className="flex w-full flex-col items-center gap-3">
            <Skeleton className="h-7 w-40" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-11 w-full rounded-full" />
          </div>
        </div>
      </main>
    );
  }

  if (restored) {
    return null;
  }

  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-4 py-10">
      <div className="flex w-full max-w-[368px] flex-col items-center rounded-2xl border border-border bg-card p-5 text-center shadow-sm sm:p-6">
        <header className="mb-8 flex flex-col items-center">
          <span className="mb-6 flex items-center justify-center gap-2 text-2xl font-semibold tracking-tight text-primary-text">
            <img
              src="/favicon.svg"
              alt=""
              aria-hidden="true"
              className="size-8"
            />
            K.A.S
          </span>
          <h1 className="text-lg leading-7 font-medium tracking-tight">
            Welcome back
          </h1>
          <p className="mt-2 max-w-[280px] text-[13px] leading-5 text-muted-foreground text-pretty">
            Track your income and spending in one place.
          </p>
        </header>

        <div className="flex w-full flex-col gap-3 text-left">
          {restoreFailed ? (
            <div className="flex flex-col gap-2 rounded-xl border border-border bg-muted/40 p-3">
              <p role="alert" className="text-sm text-foreground">
                Unable to restore session
              </p>
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="h-11 self-start rounded-full px-[18px]"
                onClick={() => void userQuery.refetch()}
              >
                Retry
              </Button>
            </div>
          ) : null}

          <Button
            type="button"
            size="lg"
            className="h-11 w-full rounded-full px-[18px] text-[13px]"
            disabled={pending}
            onClick={() => void beginGoogleSignIn()}
          >
            {pending ? "Redirecting to Google…" : "Continue with Google"}
          </Button>

          <div className="flex flex-col gap-1 px-1">
            <div className="flex min-h-11 items-center gap-2">
              <input
                id="stay-logged-in"
                type="checkbox"
                className="size-4 accent-primary disabled:cursor-not-allowed disabled:opacity-50"
                checked={stayLoggedIn}
                disabled={pending}
                onChange={(event) => setStayLoggedIn(event.target.checked)}
              />
              <Label
                htmlFor="stay-logged-in"
                className="min-h-11 cursor-pointer font-normal"
              >
                Stay logged in
              </Label>
            </div>
            <p className="pl-6 text-xs leading-4 text-muted-foreground text-pretty">
              Stay signed in on this device for 30 days.
            </p>
          </div>

          {error ? (
            <div className="flex flex-col gap-2 px-1" role="alert">
              <p className="text-sm text-destructive">{error}</p>
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="h-11 self-start rounded-full px-[18px]"
                disabled={pending}
                onClick={() => void beginGoogleSignIn()}
              >
                Retry
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </main>
  );
}
