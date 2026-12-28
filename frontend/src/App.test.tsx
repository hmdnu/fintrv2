import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "@/App";
import { queryClient } from "@/app/query-client";
import { router } from "@/app/router";
import { readReturnTo, saveReturnTo } from "@/features/auth/utils";

const publicUser = {
  id: "user-1",
  email: "dev@example.com",
  timezone: "Asia/Jakarta",
} as const;

function okResponse(data: unknown) {
  return Response.json({ code: 200, message: "OK", data });
}

function unauthorizedResponse() {
  return Response.json(
    { code: 401, message: "Unauthorized", data: null },
    { status: 401 },
  );
}

async function flushTasks(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  await promise;
}

describe("App unauthorized handling", () => {
  it("clears auth state, redirects to Login with the current path, and stops after unmount", async () => {
    window.sessionStorage.clear();
    queryClient.setQueryData(["balances"], { currentBalance: 1 });
    saveReturnTo("/transactions");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/auth/me")) {
          return okResponse({ user: publicUser });
        }
        if (url.startsWith("/transactions")) {
          return okResponse({ transactions: [], limit: 20, offset: 0 });
        }
        if (url.startsWith("/categories")) {
          return okResponse({ categories: [] });
        }
        return unauthorizedResponse();
      }),
    );

    await router.navigate({ href: "/__not-found__" });
    const view = render(<App />);
    expect(await screen.findByText("Page not found")).toBeInTheDocument();

    await router.navigate({ href: "/transactions?month=2026-12" });
    expect(
      await screen.findByRole("heading", { name: "Transactions" }),
    ).toBeInTheDocument();

    window.dispatchEvent(new Event("fintr:unauthorized"));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/login"),
    );
    expect(router.state.location.search).toMatchObject({
      returnTo: "/transactions?month=2026-12",
    });
    expect(queryClient.getQueryData(["balances"])).toBeUndefined();
    expect(readReturnTo()).toBe("/");
    expect(window.sessionStorage.length).toBe(0);

    const locationAfterRedirect = router.state.location.href;
    view.unmount();
    window.dispatchEvent(new Event("fintr:unauthorized"));
    await flushTasks();
    expect(router.state.location.href).toBe(locationAfterRedirect);
  });
});
