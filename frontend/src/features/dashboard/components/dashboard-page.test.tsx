import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AppToaster } from "@/components/shared/app-toaster";
import { ThemeProvider } from "@/components/shared/theme-provider";
import DashboardPage from "./dashboard-page";

const USER = {
  id: "user-1",
  email: "user@example.com",
  timezone: "Asia/Jakarta",
};

const TRANSACTION = {
  id: "tx-1",
  categoryId: "cat-1",
  kind: "expense",
  amount: 1000,
  amountFormatted: "Rp 1.000",
  currency: "IDR",
  merchant: "Seed 01",
  postedAt: "2026-12-27T02:30:00Z",
  origin: "manual",
  createdAt: "2026-12-27T02:30:00Z",
  updatedAt: "2026-12-27T02:30:00Z",
};

const ENDPOINTS = [
  "auth",
  "balances",
  "cashflow",
  "reports",
  "transactions",
  "categories",
] as const;

type Endpoint = (typeof ENDPOINTS)[number];

function endpointOf(url: string): Endpoint {
  if (url.startsWith("/auth/me")) return "auth";
  if (url.startsWith("/balances")) return "balances";
  if (url.startsWith("/cashflow")) return "cashflow";
  if (url.startsWith("/reports")) return "reports";
  if (url.startsWith("/transactions")) return "transactions";
  if (url.startsWith("/categories")) return "categories";
  throw new Error(`Unexpected request: ${url}`);
}

function payloadFor(endpoint: Endpoint): unknown {
  switch (endpoint) {
    case "auth":
      return { user: USER };
    case "balances":
      return {
        balances: [
          {
            currency: "IDR",
            starterBalance: 10000000,
            starterBalanceFormatted: "Rp 10.000.000",
            currentBalance: 9989000,
            currentBalanceFormatted: "Rp 9.989.000",
          },
        ],
      };
    case "cashflow":
      return {
        summary: {
          currency: "IDR",
          income: 2000000,
          incomeFormatted: "Rp 2.000.000",
          spending: 1000,
          spendingFormatted: "Rp 1.000",
        },
      };
    case "reports":
      return {
        report: {
          currency: "IDR",
          groupBy: "category",
          from: "2026-12-01",
          to: "2026-12-31",
          total: 1000,
          totalFormatted: "Rp 1.000",
          points: [
            {
              key: "cat-1",
              label: "Food",
              amount: 1000,
              amountFormatted: "Rp 1.000",
            },
          ],
        },
      };
    case "transactions":
      return { transactions: [TRANSACTION], limit: 10, offset: 0 };
    case "categories":
      return {
        categories: [
          {
            id: "cat-1",
            name: "Food",
            kind: "expense",
            createdAt: "2026-12-01T00:00:00Z",
            updatedAt: "2026-12-01T00:00:00Z",
          },
        ],
      };
  }
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetch(failures: Partial<Record<Endpoint, boolean>> = {}) {
  const calls: Record<Endpoint, number> = {
    auth: 0,
    balances: 0,
    cashflow: 0,
    reports: 0,
    transactions: 0,
    categories: 0,
  };
  const urls: string[] = [];

  const fetchMock = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const endpoint = endpointOf(url);
      calls[endpoint] += 1;
      urls.push(url);

      if (endpoint === "transactions" && init?.method === "POST") {
        return jsonResponse(
          {
            code: 201,
            message: "Transaction created.",
            data: { transaction: TRANSACTION },
          },
          201,
        );
      }

      if (failures[endpoint]) {
        return jsonResponse(
          { code: 500, message: "Request failed", data: null },
          500,
        );
      }
      return jsonResponse(
        { code: 200, message: "OK", data: payloadFor(endpoint) },
        200,
      );
    },
  );

  vi.stubGlobal("fetch", fetchMock);
  return { calls, urls };
}

function makeRouter() {
  const rootRoute = createRootRoute({ component: Outlet });
  const dashboardRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: DashboardPage,
  });
  const transactionsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/transactions",
    component: () => <div>Transactions route</div>,
  });

  return createRouter({
    routeTree: rootRoute.addChildren([dashboardRoute, transactionsRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
}

function renderDashboard() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
    },
  });
  render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={makeRouter()} />
        <AppToaster />
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return queryClient;
}

describe("DashboardPage", () => {
  it("keeps other widgets when the balance endpoint fails", async () => {
    installFetch({ balances: true });
    renderDashboard();

    expect(await screen.findByText("Unable to load balance")).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.queryByText("Unable to load income")).not.toBeInTheDocument();
    expect((await screen.findAllByText("Seed 01")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("Food")).length).toBeGreaterThan(0);
  });

  it("keeps the recent list when categories fail to load", async () => {
    installFetch({ categories: true });
    renderDashboard();

    expect((await screen.findAllByText("Seed 01")).length).toBeGreaterThan(0);
    expect(
      (await screen.findAllByText("Uncategorized")).length,
    ).toBeGreaterThan(0);
  });

  it("refetches only cashflow when the period changes", async () => {
    const { calls, urls } = installFetch();
    renderDashboard();

    await screen.findAllByText("Seed 01");
    await waitFor(() => {
      expect(calls.cashflow).toBe(1);
    });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole("combobox", { name: "Cashflow period" }),
    );
    await user.click(await screen.findByRole("option", { name: "Week" }));

    await waitFor(() => {
      expect(calls.cashflow).toBe(2);
    });
    expect(calls.balances).toBe(1);
    expect(calls.reports).toBe(1);
    expect(calls.transactions).toBe(1);

    const cashflowUrls = urls.filter((url) => url.startsWith("/cashflow"));
    expect(cashflowUrls[1]).toContain("period=week");
  });

  it("offers All and refetches only cashflow", async () => {
    const { calls, urls } = installFetch();
    renderDashboard();

    await screen.findAllByText("Seed 01");
    await waitFor(() => {
      expect(calls.cashflow).toBe(1);
    });

    const user = userEvent.setup();
    const trigger = screen.getByRole("combobox", {
      name: "Cashflow period",
    });
    expect(trigger).toHaveTextContent("Month");
    await user.click(trigger);
    for (const label of ["All", "Today", "Week", "Month"]) {
      expect(
        await screen.findByRole("option", { name: label }),
      ).toBeVisible();
    }
    await user.click(await screen.findByRole("option", { name: "All" }));

    await waitFor(() => {
      expect(calls.cashflow).toBe(2);
    });
    expect(calls.balances).toBe(1);
    expect(calls.reports).toBe(1);
    expect(calls.transactions).toBe(1);

    const cashflowUrls = urls.filter((url) => url.startsWith("/cashflow"));
    expect(cashflowUrls[0]).toContain("period=month");
    expect(cashflowUrls[1]).toContain("period=all");
    expect(await screen.findAllByText("All through now")).toHaveLength(2);
  });

  it("links to the full transactions page from View all", async () => {
    installFetch();
    renderDashboard();

    const viewAll = await screen.findByRole("link", { name: "View all" });
    expect(viewAll).toHaveAttribute("href", "/transactions");

    await userEvent.click(viewAll);

    expect(await screen.findByText("Transactions route")).toBeInTheDocument();
  });

  it("opens the transaction form from Add transaction", async () => {
    installFetch();
    renderDashboard();

    await screen.findAllByText("Seed 01");
    await userEvent.click(
      screen.getByRole("button", { name: "Add transaction" }),
    );

    expect(await screen.findByRole("dialog")).toBeVisible();
  });

  it("invalidates dashboard queries and toasts once after a create", async () => {
    installFetch();
    const queryClient = renderDashboard();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await screen.findAllByText("Seed 01");
    await userEvent.click(
      screen.getByRole("button", { name: "Add transaction" }),
    );
    const amount = await screen.findByLabelText("Expense amount");
    await userEvent.type(amount, "250000");
    await userEvent.click(screen.getByRole("button", { name: "Save expense" }));

    expect(await screen.findByText("Transaction created")).toBeVisible();
    expect(invalidate).toHaveBeenCalledTimes(4);

    const invalidatedKeys = invalidate.mock.calls.map((call) =>
      JSON.stringify(call[0]?.queryKey),
    );
    expect(invalidatedKeys).toEqual(
      expect.arrayContaining([
        JSON.stringify(["transactions"]),
        JSON.stringify(["balances"]),
        JSON.stringify(["cashflow"]),
        JSON.stringify(["reports"]),
      ]),
    );
  });
});
