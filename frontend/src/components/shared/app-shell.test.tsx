import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockMatchMedia } from "@/test/match-media";
import { readReturnTo, saveReturnTo } from "@/features/auth/utils";
import type { PublicUser } from "@/features/auth/api";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { AppShell } from "./app-shell";

const publicUser: PublicUser = {
  id: "user-1",
  email: "dev@example.com",
  timezone: "Asia/Jakarta",
};

const seededKey = ["transactions", "list", "recent", "Asia/Jakarta"];
const seededTransaction = { id: "transaction-1" };

function makeRouter(initialEntries: string[] = ["/"]) {
  const rootRoute = createRootRoute({ component: Outlet });
  const shellRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "authenticated",
    component: () => <AppShell user={publicUser} />,
  });
  const homeRoute = createRoute({
    getParentRoute: () => shellRoute,
    path: "/",
    component: () => <div>Dashboard route</div>,
  });
  const transactionsRoute = createRoute({
    getParentRoute: () => shellRoute,
    path: "/transactions",
    component: () => <div>Transactions route</div>,
  });
  const categoriesRoute = createRoute({
    getParentRoute: () => shellRoute,
    path: "/categories",
    component: () => <div>Categories route</div>,
  });
  const incomeSchedulesRoute = createRoute({
    getParentRoute: () => shellRoute,
    path: "/income-schedules",
    component: () => <div>Scheduled income route</div>,
  });
  const analyticsRoute = createRoute({
    getParentRoute: () => shellRoute,
    path: "/analytics",
    component: () => <div>Analytics route</div>,
  });
  const settingsRoute = createRoute({
    getParentRoute: () => shellRoute,
    path: "/settings",
    component: () => <div>Settings route</div>,
  });
  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    component: () => <div>Login page probe</div>,
  });

  return createRouter({
    routeTree: rootRoute.addChildren([
      shellRoute.addChildren([
        homeRoute,
        transactionsRoute,
        categoriesRoute,
        incomeSchedulesRoute,
        analyticsRoute,
        settingsRoute,
      ]),
      loginRoute,
    ]),
    history: createMemoryHistory({ initialEntries }),
  });
}

function renderShell(initialEntries: string[] = ["/"]) {
  const router = makeRouter(initialEntries);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(seededKey, [seededTransaction]);
  render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { client, router };
}

function logoutSuccessResponse() {
  return Response.json({ code: 200, message: "OK", data: null });
}

function logoutFailureResponse() {
  return Response.json(
    { code: 500, message: "Unable to log out right now", data: null },
    { status: 500 },
  );
}

function unauthorizedResponse() {
  return Response.json(
    { code: 401, message: "Unauthorized", data: null },
    { status: 401 },
  );
}

async function openLogout(user: UserEvent): Promise<HTMLElement> {
  await user.click(await screen.findByRole("button", { name: "Account menu" }));
  return screen.findByRole("menuitem", { name: "Logout" });
}

describe("AppShell", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("mounts the desktop shell with one account menu", async () => {
    mockMatchMedia(true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));

    renderShell();

    expect(await screen.findByText("Dashboard route")).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Main navigation" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: "Primary navigation" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Account menu" }),
    ).toHaveLength(1);
    expect(screen.getByText("dev@example.com")).toBeInTheDocument();
  });

  it("renders every desktop destination in order with the active one marked", async () => {
    mockMatchMedia(true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));

    renderShell();

    await screen.findByText("Dashboard route");
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const links = within(nav).getAllByRole("link");

    expect(links.map((link) => link.textContent)).toEqual([
      "Dashboard",
      "Transactions",
      "Categories",
      "Scheduled income",
      "Analytics",
      "Settings",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/",
      "/transactions",
      "/categories",
      "/income-schedules",
      "/analytics",
      "/settings",
    ]);
    expect(links.every((link) => !link.classList.contains("border-l-2"))).toBe(
      true,
    );
    expect(links[0]).toHaveAttribute("aria-current", "page");
    expect(links.slice(1).every((link) => !link.hasAttribute("aria-current")))
      .toBe(true);
  });

  it("navigates to Settings and shows the build version from the account menu", async () => {
    mockMatchMedia(true);
    vi.stubEnv("APP_VERSION", "1.2.3");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));
    const user = userEvent.setup();

    const { router } = renderShell();

    await screen.findByText("Dashboard route");
    await user.click(screen.getByRole("button", { name: "Account menu" }));
    expect(await screen.findByTestId("app-version")).toHaveTextContent(
      "Version 1.2.3",
    );
    await user.click(screen.getByRole("menuitem", { name: "Settings" }));

    expect(await screen.findByText("Settings route")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings");
  });

  it("navigates to Settings from the desktop sidebar", async () => {
    mockMatchMedia(true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));
    const user = userEvent.setup();
    const { router } = renderShell(["/settings"]);

    await screen.findByText("Settings route");
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const settingsLink = within(nav).getByRole("link", { name: "Settings" });
    expect(settingsLink).toHaveAttribute("aria-current", "page");

    await user.click(within(nav).getByRole("link", { name: "Dashboard" }));
    expect(await screen.findByText("Dashboard route")).toBeInTheDocument();
    await user.click(settingsLink);
    expect(await screen.findByText("Settings route")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings");
  });

  it("marks the matching desktop destination active", async () => {
    mockMatchMedia(true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));

    renderShell(["/analytics"]);

    await screen.findByText("Analytics route");
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Analytics" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      within(nav).getByRole("link", { name: "Dashboard" }),
    ).not.toHaveAttribute("aria-current");
  });

  it("opens the mobile More sheet and closes it after navigation", async () => {
    mockMatchMedia(false);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));
    const user = userEvent.setup();

    renderShell();

    await screen.findByText("Dashboard route");
    const nav = screen.getByRole("navigation", { name: "Primary navigation" });
    expect(within(nav).getAllByRole("link").map((link) => link.textContent))
      .toEqual(["Dashboard", "Transactions", "Categories", "Analytics"]);

    const more = within(nav).getByRole("button", { name: "More" });
    expect(more).not.toHaveClass("text-primary-text");

    await user.click(more);

    const moreNav = await screen.findByRole("navigation", {
      name: "More navigation",
    });
    const moreLinks = within(moreNav).getAllByRole("link");
    expect(moreLinks.map((link) => link.textContent)).toEqual([
      "Scheduled income",
      "Settings",
    ]);
    expect(
      moreLinks.every((link) => !link.classList.contains("border-l-2")),
    ).toBe(true);

    await user.click(within(moreNav).getByRole("link", { name: "Settings" }));

    expect(await screen.findByText("Settings route")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole("navigation", { name: "More navigation" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("marks More active for scheduled income and settings", async () => {
    mockMatchMedia(false);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));
    const user = userEvent.setup();

    renderShell(["/settings"]);

    await screen.findByText("Settings route");
    const nav = screen.getByRole("navigation", { name: "Primary navigation" });
    expect(within(nav).getByRole("button", { name: "More" })).toHaveClass(
      "text-primary-text",
    );

    await user.click(within(nav).getByRole("button", { name: "More" }));

    const moreNav = await screen.findByRole("navigation", {
      name: "More navigation",
    });
    expect(
      within(moreNav).getByRole("link", { name: "Settings" }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      within(moreNav).getByRole("link", { name: "Scheduled income" }),
    ).not.toHaveAttribute("aria-current");
  });

  it("mounts the mobile shell with one account menu", async () => {
    mockMatchMedia(false);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));

    renderShell();

    expect(await screen.findByText("Dashboard route")).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Primary navigation" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: "Main navigation" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Account menu" }),
    ).toHaveLength(1);
  });

  it("clears the cache and returnTo then navigates to Login on logout", async () => {
    mockMatchMedia(true);
    const pendingLogout = Promise.withResolvers<Response>();
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input) === "/auth/logout") {
        return pendingLogout.promise;
      }
      return Promise.resolve(unauthorizedResponse());
    });
    vi.stubGlobal("fetch", fetchMock);
    saveReturnTo("/");
    const user = userEvent.setup();

    const { client, router } = renderShell();

    const logoutItem = await openLogout(user);
    await user.click(logoutItem);

    expect(await screen.findByText("Logging out…")).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: /Logging out/ }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(fetchMock.mock.calls.filter(([i]) => String(i) === "/auth/logout"))
      .toHaveLength(1);

    pendingLogout.resolve(logoutSuccessResponse());

    expect(await screen.findByText("Login page probe")).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(client.getQueryData(seededKey)).toBeUndefined();
    expect(window.sessionStorage.length).toBe(0);
    expect(readReturnTo()).toBe("/");
  });

  it("keeps the route and cache and shows the failure inline on a 500 logout", async () => {
    mockMatchMedia(true);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(logoutFailureResponse()),
    );
    const user = userEvent.setup();

    const { client, router } = renderShell();

    await user.click(await openLogout(user));

    expect(
      await screen.findByText("Unable to log out right now"),
    ).toBeInTheDocument();
    expect(await screen.findByRole("menuitem", { name: "Logout" })).toBeEnabled();
    expect(client.getQueryData(seededKey)).toEqual([seededTransaction]);
    expect(router.state.location.pathname).toBe("/");
    expect(screen.getByText("Dashboard route")).toBeInTheDocument();
  });

  it("does not clear or navigate and shows no inline error on a 401 logout", async () => {
    mockMatchMedia(true);
    const pendingLogout = Promise.withResolvers<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => pendingLogout.promise),
    );
    const user = userEvent.setup();

    const { client, router } = renderShell();

    await user.click(await openLogout(user));

    expect(await screen.findByText("Logging out…")).toBeInTheDocument();

    pendingLogout.resolve(unauthorizedResponse());

    expect(
      await screen.findByRole("menuitem", { name: "Logout" }),
    ).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(client.getQueryData(seededKey)).toEqual([seededTransaction]);
    expect(router.state.location.pathname).toBe("/");
    expect(screen.getByText("Dashboard route")).toBeInTheDocument();
  });

  it("places the theme control above Account menu at the desktop sidebar bottom", async () => {
    mockMatchMedia(true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));
    const user = userEvent.setup();
    renderShell();

    await screen.findByText("Dashboard route");
    const sidebar = screen.getByRole("complementary");
    const themeTrigger = within(sidebar).getByRole("button", {
      name: /^Theme:/,
    });
    const account = within(sidebar).getByRole("button", {
      name: "Account menu",
    });

    expect(themeTrigger.parentElement?.parentElement).toBe(account.parentElement);
    expect(
      themeTrigger.compareDocumentPosition(account) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await user.click(themeTrigger);
    await user.click(await screen.findByRole("menuitemradio", { name: "Dark" }));
    expect(document.documentElement).toHaveClass("dark");
  });

  it("places a working theme control after navigation in the mobile More sheet", async () => {
    mockMatchMedia(false);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(unauthorizedResponse()));
    const user = userEvent.setup();
    renderShell();

    await screen.findByText("Dashboard route");
    await user.click(screen.getByRole("button", { name: "More" }));
    const dialog = await screen.findByRole("dialog", { name: "More" });
    const navigation = within(dialog).getByRole("navigation", {
      name: "More navigation",
    });
    const themeTrigger = within(dialog).getByRole("button", {
      name: /^Theme:/,
    });

    expect(
      themeTrigger.compareDocumentPosition(navigation) &
        Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();

    await user.click(themeTrigger);
    await user.click(await screen.findByRole("menuitemradio", { name: "Dark" }));
    expect(document.documentElement).toHaveClass("dark");
  });
});
