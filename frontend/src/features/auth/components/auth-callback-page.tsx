import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearch } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { authKeys, fetchCurrentUser } from "../api";
import type { PublicUser } from "../api";
import { clearReturnTo, readReturnTo, saveReturnTo } from "../utils";

async function restoreCallbackSession(): Promise<PublicUser> {
  try {
    return await fetchCurrentUser();
  } finally {
    clearReturnTo();
  }
}

export default function AuthCallbackPage() {
  const router = useRouter();
  const search = useSearch({ from: "/auth/callback" });
  const queryClient = useQueryClient();
  const [capturedRoute] = useState(readReturnTo);
  const completed = useRef(false);
  const failed = search.error === "auth_failed";

  const restoreQuery = useQuery({
    queryKey: authKeys.callback,
    queryFn: restoreCallbackSession,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    enabled: !failed,
  });
  const restoreSucceeded =
    restoreQuery.isSuccess &&
    !restoreQuery.isFetching &&
    restoreQuery.data !== undefined;

  useEffect(() => {
    if (!failed) return;
    clearReturnTo();
    queryClient.removeQueries({ queryKey: authKeys.me });
  }, [failed, queryClient]);

  useEffect(() => {
    if (failed || completed.current || !restoreSucceeded) {
      return;
    }
    completed.current = true;
    queryClient.setQueryData(authKeys.me, restoreQuery.data);
    router.history.replace(capturedRoute);
  }, [
    failed,
    restoreSucceeded,
    restoreQuery.data,
    queryClient,
    router,
    capturedRoute,
  ]);

  function retry() {
    saveReturnTo(capturedRoute);
    void router.navigate({
      to: "/login",
      search: { returnTo: capturedRoute },
      replace: true,
    });
  }

  const showFailure =
    failed || (restoreQuery.isError && !restoreQuery.isFetching);

  if (showFailure) {
    return (
      <main className="flex min-h-svh items-center justify-center bg-background px-4 py-10">
        <Card className="w-full max-w-[400px]">
          <CardHeader className="gap-2">
            <span className="text-2xl font-semibold tracking-tight">K.A.S</span>
            <p className="text-sm text-muted-foreground">
              We could not finish signing you in.
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <p role="alert" className="text-sm text-foreground">
              Sign-in failed
            </p>
            <Button
              type="button"
              size="lg"
              className="min-h-11 w-full"
              onClick={retry}
            >
              Retry
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (restoreSucceeded) {
    return null;
  }

  return (
    <main
      aria-busy="true"
      aria-label="Restoring session"
      className="flex min-h-svh items-center justify-center bg-background px-4 py-10"
    >
      <Card className="w-full max-w-[400px]">
        <CardHeader className="gap-2">
          <span className="text-2xl font-semibold tracking-tight">K.A.S</span>
          <Skeleton className="h-4 w-2/3" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-11 w-full" />
        </CardContent>
      </Card>
    </main>
  );
}
