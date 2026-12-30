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
} from "@tanstack/react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "./login-page";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { error: toastError },
}));

function makeRouter(initialEntry: string) {
  const rootRoute = createRootRoute({ component: Outlet });
  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    validateSearch: (search: Record<string, unknown>) => ({
      returnTo:
        typeof search.returnTo === "string" ? search.returnTo : undefined,
    }),
    component: LoginPage,
  });
  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <div>Home page</div>,
  });
  const transactionsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/transactions",
    component: () => <div>Transactions page</div>,
  });

  return createRouter({
    routeTree: rootRoute.addChildren([
      loginRoute,
      homeRoute,
      transactionsRoute,
    ]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function renderLogin(initialEntry: string) {
  const router = makeRouter(initialEntry);
  const client = makeQueryClient();
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { client, router };
}

function userResponse() {
  return Response.json({
    code: 200,
    message: "OK",
    data: {
      user: {
        id: "user-1",
        email: "dev@example.com",
        timezone: "Asia/Jakarta",
      },
    },
  });
}

function unauthorizedResponse() {
  return Response.json(
    { code: 401, message: "Unauthorized", data: null },
    { status: 401 },
  );
}

function serverErrorResponse() {
  return Response.json(
    { code: 500, message: "Internal error", data: null },
    { status: 500 },
  );
}

function stubLocationAssign() {
  const assign = vi.fn();
  const { origin, href } = window.location;
  vi.stubGlobal("location", { origin, href, assign, replace: vi.fn() });
  return assign;
}

function authorizationResponse(authorizationUrl: string) {
  return Response.json({
    code: 200,
    message: "OK",
    data: { authorizationUrl },
  });
}

describe("LoginPage", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    toastError.mockClear();
  });

  it("redirects a restored session to the normalized internal returnTo", async () => {
    const fetchMock = vi.fn().mockResolvedValue(userResponse());
    vi.stubGlobal("fetch", fetchMock);
    const assignSpy = stubLocationAssign();

    const { router } = renderLogin(
      "/login?returnTo=%2Ftransactions%3Fmonth%3D2026-12",
    );

    expect(await screen.findByText("Transactions page")).toBeInTheDocument();
    await waitFor(() =>
      expect(router.state.location.href).toBe("/transactions?month=2026-12"),
    );
    expect(assignSpy).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/auth/me");
  });

  it("shows Restore failure with Retry and keeps Google SSO available", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(serverErrorResponse())
      .mockResolvedValue(userResponse());
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    renderLogin("/login");

    expect(
      await screen.findByText("Unable to restore session"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Continue with Google SSO" }),
    ).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Home page")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/auth/me");
  });

  it("prevents duplicate Google submits and assigns the returned URL", async () => {
    const pendingAuthorization = Promise.withResolvers<Response>();
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input) === "/auth/google") {
        return pendingAuthorization.promise;
      }
      return Promise.resolve(unauthorizedResponse());
    });
    vi.stubGlobal("fetch", fetchMock);
    const assignSpy = stubLocationAssign();
    const user = userEvent.setup();

    renderLogin("/login");

    const ssoButton = await screen.findByRole("button", {
      name: "Continue with Google SSO",
    });
    const stayLoggedIn = screen.getByRole("checkbox", {
      name: "Stay logged in",
    });
    expect(stayLoggedIn).not.toBeChecked();
    expect(stayLoggedIn).toBeEnabled();

    await user.click(ssoButton);

    const pendingButton = await screen.findByRole("button", {
      name: "Redirecting to Google…",
    });
    expect(pendingButton).toBeDisabled();
    expect(stayLoggedIn).toBeDisabled();

    await user.click(pendingButton);
    await user.click(pendingButton);

    const googleCalls = fetchMock.mock.calls.filter(
      ([input]) => String(input) === "/auth/google",
    );
    expect(googleCalls).toHaveLength(1);
    expect(assignSpy).not.toHaveBeenCalled();

    const authorizationUrl =
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=test";
    pendingAuthorization.resolve(authorizationResponse(authorizationUrl));

    await waitFor(() =>
      expect(assignSpy).toHaveBeenCalledWith(authorizationUrl),
    );
    expect(assignSpy).toHaveBeenCalledTimes(1);
  });

  it("toasts and preserves the inline error when Google sign-in fails", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input) === "/auth/google") {
        return Promise.resolve(serverErrorResponse());
      }
      return Promise.resolve(unauthorizedResponse());
    });
    vi.stubGlobal("fetch", fetchMock);
    const assignSpy = stubLocationAssign();
    const user = userEvent.setup();

    renderLogin("/login");

    await user.click(
      await screen.findByRole("button", { name: "Continue with Google SSO" }),
    );

    expect(await screen.findByText("Internal error")).toBeInTheDocument();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith("Internal error");
    expect(assignSpy).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Continue with Google SSO" }),
    ).toBeEnabled();
  });

  it("requests a 30-day session when Stay logged in is checked", async () => {
    const pendingAuthorization = Promise.withResolvers<Response>();
    const stayPath = "/auth/google?stayLoggedIn=true";
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input) === stayPath) {
        return pendingAuthorization.promise;
      }
      return Promise.resolve(unauthorizedResponse());
    });
    vi.stubGlobal("fetch", fetchMock);
    const assignSpy = stubLocationAssign();
    const user = userEvent.setup();

    renderLogin("/login");

    const stayLoggedIn = await screen.findByRole("checkbox", {
      name: "Stay logged in",
    });
    expect(stayLoggedIn).not.toBeChecked();
    expect(stayLoggedIn).toBeEnabled();

    await user.click(stayLoggedIn);
    expect(stayLoggedIn).toBeChecked();

    await user.click(
      screen.getByRole("button", { name: "Continue with Google SSO" }),
    );

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(stayPath, expect.anything()),
    );
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input) === stayPath),
    ).toHaveLength(1);
    expect(
      fetchMock.mock.calls.some(([input]) => String(input) === "/auth/google"),
    ).toBe(false);
    expect(assignSpy).not.toHaveBeenCalled();

    const authorizationUrl =
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=test&state=stay";
    pendingAuthorization.resolve(authorizationResponse(authorizationUrl));

    await waitFor(() =>
      expect(assignSpy).toHaveBeenCalledWith(authorizationUrl),
    );
    expect(assignSpy).toHaveBeenCalledTimes(1);
  });
});
