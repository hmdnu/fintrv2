import { useEffect } from "react";
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { queryClient } from "@/app/query-client";
import { router } from "@/app/router";
import { AppToaster } from "@/components/shared/app-toaster";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { clearReturnTo, normalizeReturnTo } from "@/features/auth/utils";

function UnauthorizedRedirectListener() {
  const client = useQueryClient();

  useEffect(() => {
    const handleUnauthorized = () => {
      client.clear();
      clearReturnTo();
      void router.navigate({
        to: "/login",
        search: {
          returnTo: normalizeReturnTo(
            window.location.pathname +
              window.location.search +
              window.location.hash,
          ),
        },
      });
    };

    window.addEventListener("fintr:unauthorized", handleUnauthorized);
    return () =>
      window.removeEventListener("fintr:unauthorized", handleUnauthorized);
  }, [client]);

  return null;
}

export default function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <UnauthorizedRedirectListener />
        <AppToaster />
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
