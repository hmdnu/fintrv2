import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearch } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { currentUserQueryOptions, startGoogleOAuth } from "../api";
import { normalizeReturnTo, readReturnTo, saveReturnTo } from "../utils";

export default function LoginPage() {
  const router = useRouter();
  const search = useSearch({ from: "/login" });
  const userQuery = useQuery(currentUserQueryOptions());
  const [pending, setPending] = useState(false);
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
      const authorizationUrl = await startGoogleOAuth();
      window.location.assign(authorizationUrl);
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.message
          ? cause.message
          : "Unable to start Google sign-in",
      );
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
        <Card className="w-full max-w-[400px]">
          <CardHeader className="gap-2">
            <span className="text-2xl font-semibold tracking-tight">FINTR</span>
            <Skeleton className="h-4 w-3/4" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-11 w-full" />
          </CardContent>
        </Card>
      </main>
    );
  }

  if (restored) {
    return null;
  }

  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-4 py-10">
      <Card className="w-full max-w-[400px]">
        <CardHeader className="gap-2">
          <span className="text-2xl font-semibold tracking-tight">FINTR</span>
          <p className="text-sm text-muted-foreground">
            Track your income and spending in one place.
          </p>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {restoreFailed ? (
            <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-3">
              <p role="alert" className="text-sm text-foreground">
                Unable to restore session
              </p>
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="min-h-11 self-start"
                onClick={() => void userQuery.refetch()}
              >
                Retry
              </Button>
            </div>
          ) : null}

          <Button
            type="button"
            size="lg"
            className="min-h-11 w-full"
            disabled={pending}
            onClick={() => void beginGoogleSignIn()}
          >
            {pending ? "Redirecting to Google…" : "Continue with Google SSO"}
          </Button>

          {error ? (
            <div className="flex flex-col gap-2" role="alert">
              <p className="text-sm text-destructive">{error}</p>
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="min-h-11 self-start"
                disabled={pending}
                onClick={() => void beginGoogleSignIn()}
              >
                Retry
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}
