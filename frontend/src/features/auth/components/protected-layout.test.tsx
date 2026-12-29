import { act, render, screen } from "@testing-library/react";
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
import { mockMatchMedia } from "@/test/match-media";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { ProtectedLayout } from "./protected-layout";

function LoginProbe() {
  const search = useSearch({ from: "/login" });
  return <div>Login page for {search.returnTo ?? "/"}</div>;
}

function makeRouter() {
  const rootRoute = createRootRoute({ component: Outlet });
  const protectedRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "protected",
    component: ProtectedLayout,
  });
  const childRoute = createRoute({
    getParentRoute: () => protectedRoute,
    path: "/protected",
    component: () => <div>Protected dashboard</div>,
  });
  const laterRoute = createRoute({
    getParentRoute: () => protectedRoute,
    path: "/protected/later",
    component: () => <div>Later protected</div>,
  });
  const transactionsRoute = createRoute({
    getParentRoute: () => protectedRoute,
    path: "/transactions",
    component: () => <div>Transactions page probe</div>,
  });
  const categoriesRoute = createRoute({
    getParentRoute: () => protectedRoute,
    path: "/categories",
    component: () => <div>Categories page probe</div>,
  });
  const incomeSchedulesRoute = createRoute({
    getParentRoute: () => protectedRoute,
    path: "/income-schedules",
    component: () => <div>Scheduled income page probe</div>,
  });
  const analyticsRoute = createRoute({
    getParentRoute: () => protectedRoute,
    path: "/analytics",
    component: () => <div>Analytics page probe</div>,
  });
  const settingsRoute = createRoute({
    getParentRoute: () => protectedRoute,
    path: "/settings",
    component: () => <div>Settings page probe</div>,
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

  return createRouter({
    routeTree: rootRoute.addChildren([
      protectedRoute.addChildren([
        childRoute,
        laterRoute,
        transactionsRoute,
        categoriesRoute,
        incomeSchedulesRoute,
        analyticsRoute,
        settingsRoute,
      ]),
      loginRoute,
    ]),
    history: createMemoryHistory({ initialEntries: ["/protected"] }),
  });
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function userResponse() {
  return Response.json({
    code: 200,
    message: "OK",
    data: {
      user: { id: "user-1", email: "dev@example.com", timezone: "Asia/Jakarta" },
    },
  });
}

function unauthorizedResponse() {
  return Response.json(
    { code: 401, message: "Unauthorized", data: null },
    { status: 401 },
  );
}

function renderApp() {
  const router = makeRouter();
  const client = makeQueryClient();
  render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { client, router };
}

describe("ProtectedLayout", () => {
  it("redirects a 401 to Login with the current internal path", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(unauthorizedResponse()),
    );
    const { router } = renderApp();

    expect(
      await screen.findByText("Login page for /protected"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Protected dashboard")).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toMatchObject({
      returnTo: "/protected",
    });
  });

  it("renders the shell and outlet for a public user", async () => {
    mockMatchMedia(true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(userResponse()));
    renderApp();

    expect(await screen.findByText("Protected dashboard")).toBeInTheDocument();
    expect(screen.getAllByText("dev@example.com").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("navigation", { name: "Main navigation" }),
    ).toBeInTheDocument();
  });

  it("shows Retry without protected content on a network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    );
    renderApp();

    expect(
      await screen.findByText("Unable to restore session"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.queryByText("Protected dashboard")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: "Main navigation" }),
    ).not.toBeInTheDocument();
  });

  it("keeps content hidden while pending and uses the latest path on 401", async () => {
    const gate = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn(() => gate.promise));
    const { router } = renderApp();

    expect(await screen.findByLabelText("Loading page")).toBeInTheDocument();
    expect(screen.queryByText("Protected dashboard")).not.toBeInTheDocument();

    await act(async () => {
      await router.navigate({ href: "/protected/later?tab=1" });
    });
    expect(screen.queryByText("Later protected")).not.toBeInTheDocument();

    await act(async () => {
      gate.resolve(unauthorizedResponse());
      await gate.promise;
    });

    expect(
      await screen.findByText("Login page for /protected/later?tab=1"),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toMatchObject({
      returnTo: "/protected/later?tab=1",
    });
  });
});
