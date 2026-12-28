import { StrictMode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useSearch,
} from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { authKeys } from "../api";
import type { PublicUser } from "../api";
import { readReturnTo, saveReturnTo } from "../utils";
import AuthCallbackPage from "./auth-callback-page";

const publicUser: PublicUser = {
  id: "user-1",
  email: "dev@example.com",
  timezone: "Asia/Jakarta",
};

function LoginProbe() {
  const search = useSearch({ from: "/login" });
  return <div>Login page for {search.returnTo ?? "/"}</div>;
}

function makeRouter(initialEntry: string) {
  const rootRoute = createRootRoute({ component: Outlet });
  const callbackRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/auth/callback",
    validateSearch: (search: Record<string, unknown>) => ({
      error: typeof search.error === "string" ? search.error : undefined,
    }),
    component: AuthCallbackPage,
  });
  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    validateSearch: (search: Record<string, unknown>) => ({
      returnTo:
        typeof search.returnTo === "string" ? search.returnTo : undefined,
    }),
    component: LoginProbe,
  });
  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <div>Dashboard home</div>,
  });
  const transactionsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/transactions",
    component: () => <div>Transactions page</div>,
  });

  return createRouter({
    routeTree: rootRoute.addChildren([
      callbackRoute,
      loginRoute,
      homeRoute,
      transactionsRoute,
    ]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
}

function renderCallback(initialEntry: string, client: QueryClient) {
  const router = makeRouter(initialEntry);
  const replaceSpy = vi.spyOn(router.history, "replace");
  render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
  return { client, router, replaceSpy };
}

function userResponse() {
  return Response.json({
    code: 200,
    message: "OK",
    data: { user: publicUser },
  });
}

function unauthorizedResponse() {
  return Response.json(
    { code: 401, message: "Unauthorized", data: null },
    { status: 401 },
  );
}

describe("AuthCallbackPage", () => {
  it("stores the public user, clears returnTo, and navigates once", async () => {
    window.sessionStorage.clear();
    saveReturnTo("/transactions?month=2026-12");
    const fetchMock = vi.fn().mockResolvedValue(userResponse());
    vi.stubGlobal("fetch", fetchMock);

    const client = new QueryClient();
    const { router, replaceSpy } = renderCallback("/auth/callback", client);

    expect(await screen.findByText("Transactions page")).toBeInTheDocument();
    await waitFor(() =>
      expect(router.state.location.href).toBe("/transactions?month=2026-12"),
    );
    expect(
      replaceSpy.mock.calls.filter(
        ([href]) => href === "/transactions?month=2026-12",
      ),
    ).toHaveLength(1);
    expect(client.getQueryData(authKeys.me)).toEqual(publicUser);
    expect(window.sessionStorage.length).toBe(0);
    expect(readReturnTo()).toBe("/");
    expect(screen.getAllByText("Transactions page")).toHaveLength(1);
  });

  it("clears the key and shows Retry on a 401", async () => {
    window.sessionStorage.clear();
    saveReturnTo("/transactions?month=2026-12");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(unauthorizedResponse()),
    );

    const client = new QueryClient();
    renderCallback("/auth/callback", client);

    expect(await screen.findByText("Sign-in failed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(client.getQueryData(authKeys.me)).toBeUndefined();
    expect(readReturnTo()).toBe("/");
  });

  it("skips /auth/me for auth_failed and restores the route on Retry", async () => {
    window.sessionStorage.clear();
    saveReturnTo("/transactions?month=2026-12");
    const fetchMock = vi.fn().mockResolvedValue(userResponse());
    vi.stubGlobal("fetch", fetchMock);

    const client = new QueryClient();
    client.setQueryData(authKeys.me, publicUser);
    const { router } = renderCallback(
      "/auth/callback?error=auth_failed",
      client,
    );

    expect(await screen.findByText("Sign-in failed")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    await waitFor(() => expect(client.getQueryData(authKeys.me)).toBeUndefined());
    expect(readReturnTo()).toBe("/");
    expect(screen.queryByText("Dashboard home")).not.toBeInTheDocument();
    expect(screen.queryByText("Transactions page")).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByText("Login page for /transactions?month=2026-12"),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toMatchObject({
      returnTo: "/transactions?month=2026-12",
    });
    expect(readReturnTo()).toBe("/transactions?month=2026-12");
  });
});
