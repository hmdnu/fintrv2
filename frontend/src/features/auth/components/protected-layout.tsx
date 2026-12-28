import { useQuery } from "@tanstack/react-query";
import { Navigate, useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { RoutePending } from "@/app/route-state";
import { ApiError } from "@/lib/api-client";
import { AppShell } from "@/components/shared/app-shell";
import { currentUserQueryOptions } from "../api";
import { normalizeReturnTo } from "../utils";

export function ProtectedLayout() {
  const router = useRouter();
  const userQuery = useQuery(currentUserQueryOptions());

  if (userQuery.isPending) {
    return <RoutePending />;
  }

  if (userQuery.error) {
    if (userQuery.error instanceof ApiError && userQuery.error.status === 401) {
      const returnTo = normalizeReturnTo(router.state.location.href);
      return <Navigate to="/login" search={{ returnTo }} replace />;
    }

    return (
      <main className="flex min-h-svh items-center justify-center bg-background px-4 py-10">
        <Card className="w-full max-w-[400px]">
          <CardHeader className="gap-2">
            <span className="text-2xl font-semibold tracking-tight">FINTR</span>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <p role="alert" className="text-sm text-foreground">
              Unable to restore session
            </p>
            <Button
              type="button"
              size="lg"
              className="min-h-11 self-start"
              onClick={() => void userQuery.refetch()}
            >
              Retry
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (!userQuery.data) {
    return <RoutePending />;
  }

  return <AppShell user={userQuery.data} />;
}
