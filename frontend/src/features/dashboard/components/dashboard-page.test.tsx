import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { validateDashboardSearch } from "@/app/filter-search";
import { AppToaster } from "@/components/shared/app-toaster";
import { ThemeProvider } from "@/components/shared/theme-provider";
import type { GmailAccount } from "@/features/gmail/api";
import { formatDate, formatDateOnly, formatTime } from "@/lib/format";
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

const LATEST_SYNC = "2026-12-27T02:35:00Z";
const OLDER_SYNC = "2026-12-26T09:00:00Z";

const GMAIL_ACCOUNT: GmailAccount = {
  id: "gmail-1",
  gmailAddress: "user@example.com",
  status: "ok",
  lastAttemptAt: "2026-12-27T02:40:00Z",
  lastSuccessfulSyncAt: LATEST_SYNC,
  activeImportedTransactionCount: 12,
  failedMessageCount: 3,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-27T02:40:00Z",
};

const GMAIL_ACCOUNTS: readonly GmailAccount[] = [
  {
    id: "gmail-2",
    gmailAddress: "primary@example.com",
    status: "ok",
    lastAttemptAt: "2026-12-26T09:05:00Z",
    lastSuccessfulSyncAt: OLDER_SYNC,
    activeImportedTransactionCount: 5,
    failedMessageCount: 2,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-26T09:05:00Z",
  },
  {
    id: "gmail-3",
    gmailAddress: "receipts@example.com",
    status: "error",
    lastAttemptAt: "2026-12-27T02:40:00Z",
    lastSuccessfulSyncAt: LATEST_SYNC,
    activeImportedTransactionCount: 12,
    failedMessageCount: 3,
    createdAt: "2026-12-02T00:00:00Z",
    updatedAt: "2026-12-27T02:40:00Z",
  },
];

const ENDPOINTS = [
  "auth",
  "balances",
  "cashflow",
  "reports",
  "transactions",
  "categories",
  "gmail",
] as const;

type Endpoint = (typeof ENDPOINTS)[number];

function endpointOf(url: string): Endpoint {
  if (url.startsWith("/auth/me")) return "auth";
  if (url.startsWith("/balances")) return "balances";
  if (url.startsWith("/cashflow")) return "cashflow";
  if (url.startsWith("/reports")) return "reports";
  if (url.startsWith("/transactions")) return "transactions";
  if (url.startsWith("/categories")) return "categories";
  if (url.startsWith("/gmail/accounts")) return "gmail";
  throw new Error(`Unexpected request: ${url}`);
}

function reportUrls(urls: readonly string[]): string[] {
  return urls.filter((url) => url.startsWith("/reports/spending"));
}

function payloadFor(
  endpoint: Endpoint,
  gmailAccounts: readonly GmailAccount[],
): unknown {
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
    case "gmail":
      return { accounts: gmailAccounts };
  }
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

 function installFetch(
   failures: Partial<Record<Endpoint, boolean>> = {},
   gmailAccounts: readonly GmailAccount[] = [],
   reportFactory?: (url: string) => unknown,
 ) {
  const calls: Record<Endpoint, number> = {
    auth: 0,
    balances: 0,
    cashflow: 0,
    reports: 0,
    transactions: 0,
    categories: 0,
    gmail: 0,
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
      const payload =
        endpoint === "reports" && reportFactory
          ? reportFactory(url)
          : payloadFor(endpoint, gmailAccounts);
      return jsonResponse(
        {
          code: 200,
          message: "OK",
          data: payload,
        },
        200,
      );
    },
  );

  vi.stubGlobal("fetch", fetchMock);
  return { calls, urls };
}

function makeRouter(initialEntries: readonly string[] = ["/"]) {
  const rootRoute = createRootRoute({ component: Outlet });
  const authenticatedRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "authenticated",
    component: Outlet,
  });
  const dashboardRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: "/",
    validateSearch: validateDashboardSearch,
    component: DashboardPage,
  });
  const transactionsRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: "/transactions",
    component: () => <div>Transactions route</div>,
  });
  const settingsRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: "/settings",
    component: () => <div>Settings route</div>,
  });

  return createRouter({
    routeTree: rootRoute.addChildren([
      authenticatedRoute.addChildren([
        dashboardRoute,
        transactionsRoute,
        settingsRoute,
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [...initialEntries] }),
  });
}

function renderDashboard(initialEntries: readonly string[] = ["/"]) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
    },
  });
  const router = makeRouter(initialEntries);
  render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <AppToaster />
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { queryClient, router };
}

function emptyReport(url: string) {
  const period = new URL(url, "http://localhost").searchParams.get("period");
  const [from, to] =
    period === "today"
      ? ["2026-12-26", "2026-12-26"]
      : period === "week"
        ? ["2026-12-21", "2026-12-27"]
        : period === "all"
          ? ["2025-12-01", "2026-12-27"]
          : ["2026-12-01", "2026-12-31"];
  return {
    report: {
      currency: "IDR",
      groupBy: "category",
      from,
      to,
      total: 0,
      totalFormatted: "Rp 0",
      points: [],
    },
  };
}

function mixedReport(url: string) {
  const period = new URL(url, "http://localhost").searchParams.get("period");
  if (period !== "month") return emptyReport(url);
  return {
    report: {
      currency: "IDR",
      groupBy: "category",
      from: "2026-12-01",
      to: "2026-12-31",
      total: 1500,
      totalFormatted: "Rp 1.500",
      points: [
        {
          key: "cat-1",
          label: "Food",
          amount: 1000,
          amountFormatted: "Rp 1.000",
        },
        {
          key: "cat-2",
          label: "Transport",
          amount: 500,
          amountFormatted: "Rp 500",
        },
      ],
    },
  };
}

async function waitForReports(count: number, urls: readonly string[]) {
  await waitFor(() => {
    expect(reportUrls(urls)).toHaveLength(count);
  });
}

async function chooseOption(
  user: UserEvent,
  trigger: string,
  option: string,
) {
  await user.click(screen.getByRole("combobox", { name: trigger }));
  await user.click(await screen.findByRole("option", { name: option }));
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

  it("refetches cashflow and the category report when the period changes", async () => {
    const { calls, urls } = installFetch();
    renderDashboard();

    await screen.findAllByText("Seed 01");
    await waitForReports(1, urls);
    expect(calls.cashflow).toBe(1);

    const user = userEvent.setup();
    await chooseOption(user, "Income & spending period", "Week");

    await waitForReports(2, urls);
    await waitFor(() => {
      expect(calls.cashflow).toBe(2);
    });
    expect(calls.balances).toBe(1);
    expect(calls.reports).toBe(2);
    expect(calls.transactions).toBe(1);

    const cashflowUrls = urls.filter((url) => url.startsWith("/cashflow"));
    expect(cashflowUrls[1]).toContain("period=week");
    expect(reportUrls(urls)).toEqual([
      "/reports/spending?groupBy=category&currency=IDR&period=month",
      "/reports/spending?groupBy=category&currency=IDR&period=week",
    ]);
  });

  it("offers All and refetches cashflow and the category report", async () => {
    const { calls, urls } = installFetch();
    renderDashboard();

    await screen.findAllByText("Seed 01");
    await waitForReports(1, urls);
    expect(calls.cashflow).toBe(1);

    const user = userEvent.setup();
    const trigger = screen.getByRole("combobox", {
      name: "Income & spending period",
    });
    expect(trigger).toHaveTextContent("Month");
    await user.click(trigger);
    for (const label of ["All", "Today", "Week", "Month"]) {
      expect(
        await screen.findByRole("option", { name: label }),
      ).toBeVisible();
    }
    await user.click(await screen.findByRole("option", { name: "All" }));

    await waitForReports(2, urls);
    await waitFor(() => {
      expect(calls.cashflow).toBe(2);
    });
    expect(calls.balances).toBe(1);
    expect(calls.reports).toBe(2);
    expect(calls.transactions).toBe(1);

    const cashflowUrls = urls.filter((url) => url.startsWith("/cashflow"));
    expect(cashflowUrls[0]).toContain("period=month");
    expect(cashflowUrls[1]).toContain("period=all");
    expect(reportUrls(urls)).toEqual([
      "/reports/spending?groupBy=category&currency=IDR&period=month",
      "/reports/spending?groupBy=category&currency=IDR&period=all",
    ]);
    expect(await screen.findAllByText("All through now")).toHaveLength(2);
  });

  it("reads the initial period from the URL", async () => {
    const { calls, urls } = installFetch();
    renderDashboard(["/?period=all"]);

    await waitFor(() => {
      expect(screen.getAllByText("All through now")).toHaveLength(2);
    });
    expect(
      screen.getByRole("combobox", { name: "Income & spending period" }),
    ).toHaveTextContent("All");
    await waitFor(() => {
      expect(calls.cashflow).toBe(1);
    });
    expect(urls.filter((url) => url.startsWith("/cashflow"))).toEqual([
      "/cashflow?period=all&currency=IDR",
    ]);
    expect(reportUrls(urls)).toEqual([
      "/reports/spending?groupBy=category&currency=IDR&period=all",
    ]);
  });

  it("defaults to month without writing the period to the URL", async () => {
    const { urls } = installFetch();
    const { router } = renderDashboard();

    await waitFor(() => {
      expect(screen.getAllByText("This month")).toHaveLength(2);
    });
    expect(router.state.location.searchStr).toBe("");
    expect(urls.filter((url) => url.startsWith("/cashflow"))).toEqual([
      "/cashflow?period=month&currency=IDR",
    ]);
    expect(reportUrls(urls)).toEqual([
      "/reports/spending?groupBy=category&currency=IDR&period=month",
    ]);
  });

  it("falls back to month for an invalid period", async () => {
    const { calls, urls } = installFetch();
    const { router } = renderDashboard(["/?period=decade"]);

    await waitFor(() => {
      expect(screen.getAllByText("This month")).toHaveLength(2);
    });
    expect(calls.cashflow).toBe(1);
    expect(urls.filter((url) => url.startsWith("/cashflow"))).toEqual([
      "/cashflow?period=month&currency=IDR",
    ]);
    expect(reportUrls(urls)).toEqual([
      "/reports/spending?groupBy=category&currency=IDR&period=month",
    ]);
    expect(router.state.location.pathname).toBe("/");
  });

  it("drops the period key when returning to the month default", async () => {
    const { urls } = installFetch();
    const { router } = renderDashboard(["/?period=today"]);

    await waitFor(() => {
      expect(
        screen.getByRole("combobox", { name: "Income & spending period" }),
      ).toHaveTextContent("Today");
    });
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("combobox", { name: "Income & spending period" }),
    );
    await user.click(await screen.findByRole("option", { name: "Month" }));

    await waitFor(() => {
      expect(router.state.location.searchStr).toBe("");
    });
    await waitForReports(2, urls);
    expect(urls.filter((url) => url.startsWith("/cashflow"))).toEqual([
      "/cashflow?period=today&currency=IDR",
      "/cashflow?period=month&currency=IDR",
    ]);
    expect(reportUrls(urls)).toEqual([
      "/reports/spending?groupBy=category&currency=IDR&period=today",
      "/reports/spending?groupBy=category&currency=IDR&period=month",
    ]);
  });

  it("restores the period after back and forward", async () => {
    const { urls } = installFetch();
    const { router } = renderDashboard();
    const user = userEvent.setup();

    await waitFor(() => {
      expect(screen.getAllByText("This month")).toHaveLength(2);
    });
    expect(router.state.location.searchStr).toBe("");
    await user.click(
      screen.getByRole("combobox", { name: "Income & spending period" }),
    );
    await user.click(await screen.findByRole("option", { name: "Week" }));

    await waitFor(() => {
      expect(router.state.location.searchStr).toBe("?period=week");
    });
    expect(
      screen.getByRole("combobox", { name: "Income & spending period" }),
    ).toHaveTextContent("Week");

    await act(async () => {
      router.history.back();
    });
    await waitFor(() => {
      expect(router.state.location.searchStr).toBe("");
    });
    expect(
      screen.getByRole("combobox", { name: "Income & spending period" }),
    ).toHaveTextContent("Month");

    await act(async () => {
      router.history.forward();
    });
    await waitFor(() => {
      expect(router.state.location.searchStr).toBe("?period=week");
    });
    expect(
      screen.getByRole("combobox", { name: "Income & spending period" }),
    ).toHaveTextContent("Week");

    await waitFor(() => {
      expect(reportUrls(urls).at(-1)).toBe(
        "/reports/spending?groupBy=category&currency=IDR&period=week",
      );
    });
    const cashflowUrls = urls.filter((url) => url.startsWith("/cashflow"));
    expect(cashflowUrls.at(-1)).toBe("/cashflow?period=week&currency=IDR");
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
    const { queryClient } = renderDashboard();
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

  it("changes category chart type without refetching the report", async () => {
    const { calls, urls } = installFetch();
    renderDashboard();
    const user = userEvent.setup();

    await waitForReports(1, urls);
    const trigger = await screen.findByRole("combobox", {
      name: "Spending by category chart type",
    });
    expect(trigger).toHaveTextContent("Bar chart");
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Pie chart" }));

    await waitFor(() => {
      expect(
        screen.getByRole("img", { name: "Spending by category chart" }),
      ).toHaveAttribute("data-chart-type", "pie");
    });
    expect(calls.reports).toBe(1);
    expect(
      screen.getByRole("list", { name: "Spending by category legend" }),
    ).toBeVisible();
  });

  it("updates category empty copy with the selected period", async () => {
    const { urls } = installFetch({}, [], emptyReport);
    renderDashboard(["/?period=today"]);

    await waitForReports(1, urls);
    expect(await screen.findByText("No spending today")).toBeVisible();
    expect(
      screen.getByText("Spending you record today shows up here by category."),
    ).toBeVisible();

    const user = userEvent.setup();
    await user.click(
      screen.getByRole("combobox", { name: "Income & spending period" }),
    );
    await user.click(await screen.findByRole("option", { name: "Week" }));

    expect(await screen.findByText("No spending this week")).toBeVisible();
    expect(
      screen.getByText("Spending you record this week shows up here by category."),
    ).toBeVisible();
    await waitForReports(2, urls);
    expect(reportUrls(urls)).toEqual([
      "/reports/spending?groupBy=category&currency=IDR&period=today",
      "/reports/spending?groupBy=category&currency=IDR&period=week",
    ]);
  });

  it("shows All and Month empty copy without a chart type control", async () => {
    const { urls } = installFetch({}, [], emptyReport);
    renderDashboard(["/?period=all"]);
    const user = userEvent.setup();

    expect(await screen.findByText("No spending in this period")).toBeVisible();
    expect(
      screen.getByText("Spending you record shows up here by category."),
    ).toBeVisible();
    await waitForReports(1, urls);

    await chooseOption(user, "Income & spending period", "Month");

    expect(
      await screen.findByText("No spending in the current month"),
    ).toBeVisible();
    expect(
      screen.getByText("Spending you record this month shows up here by category."),
    ).toBeVisible();
    await waitForReports(2, urls);
    expect(reportUrls(urls)).toEqual([
      "/reports/spending?groupBy=category&currency=IDR&period=all",
      "/reports/spending?groupBy=category&currency=IDR&period=month",
    ]);
    expect(
      screen.queryByRole("combobox", {
        name: "Spending by category chart type",
      }),
    ).not.toBeInTheDocument();
  });

  it("keeps the selected chart type across empty and nonempty periods", async () => {
    const { calls, urls } = installFetch({}, [], mixedReport);
    renderDashboard();
    const user = userEvent.setup();

    await waitForReports(1, urls);
    expect(
      await screen.findByRole("img", { name: "Spending by category chart" }),
    ).toHaveAttribute("data-chart-type", "bar");

    await chooseOption(user, "Spending by category chart type", "Pie chart");

    await waitFor(() => {
      expect(
        screen.getByRole("img", { name: "Spending by category chart" }),
      ).toHaveAttribute("data-chart-type", "pie");
    });
    expect(calls.reports).toBe(1);

    await chooseOption(user, "Income & spending period", "Week");
    expect(await screen.findByText("No spending this week")).toBeVisible();
    await waitForReports(2, urls);
    expect(
      screen.queryByRole("combobox", {
        name: "Spending by category chart type",
      }),
    ).not.toBeInTheDocument();

    await chooseOption(user, "Income & spending period", "Month");
    await waitForReports(3, urls);
    expect(
      await screen.findByRole("combobox", {
        name: "Spending by category chart type",
      }),
    ).toHaveTextContent("Pie chart");
    expect(
      screen.getByRole("img", { name: "Spending by category chart" }),
    ).toHaveAttribute("data-chart-type", "pie");

    await chooseOption(user, "Spending by category chart type", "Donut chart");
    await waitFor(() => {
      expect(
        screen.getByRole("img", { name: "Spending by category chart" }),
      ).toHaveAttribute("data-chart-type", "donut");
    });

    await chooseOption(user, "Income & spending period", "Week");
    expect(await screen.findByText("No spending this week")).toBeVisible();
    await waitForReports(4, urls);

    await chooseOption(user, "Income & spending period", "Month");
    await waitForReports(5, urls);
    expect(
      await screen.findByRole("combobox", {
        name: "Spending by category chart type",
      }),
    ).toHaveTextContent("Donut chart");
    expect(
      screen.getByRole("img", { name: "Spending by category chart" }),
    ).toHaveAttribute("data-chart-type", "donut");
    expect(
      screen.getByRole("list", { name: "Spending by category legend" }),
    ).toBeVisible();
  });

  it("exposes the category report as a captioned screen-reader table", async () => {
    const { urls } = installFetch();
    renderDashboard();

    await waitForReports(1, urls);
    const caption = `Spending by category for this month, ${formatDateOnly("2026-12-01")} – ${formatDateOnly("2026-12-31")}`;
    const table = await screen.findByRole("table", { name: caption });
    const view = within(table);
    expect(view.getByRole("columnheader", { name: "Category" })).toBeVisible();
    expect(view.getByRole("columnheader", { name: "Amount" })).toBeVisible();
    expect(view.getByRole("rowheader", { name: "Food" })).toBeVisible();
    expect(view.getByRole("cell", { name: "Rp 1.000" })).toBeVisible();
  });

  it("names the cashflow scope and marks the balance all-time", async () => {
    installFetch();
    renderDashboard();

    expect(
      await screen.findByText("Income & spending period"),
    ).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: "Income & spending period" }),
    ).toBeVisible();
    expect(screen.getByText("All-time IDR balance")).toBeVisible();
    expect(screen.queryByText("Cashflow period")).not.toBeInTheDocument();
  });

  it("shows empty Gmail import state with a settings link", async () => {
    installFetch();
    renderDashboard();

    expect(await screen.findByText("No Gmail imports yet")).toBeVisible();
    expect(screen.getByText("Automatic checks every minute")).toBeVisible();
    const manage = screen.getByRole("link", {
      name: "Manage Gmail import",
    });
    expect(manage).toHaveAttribute("href", "/settings");
    expect(
      screen.queryByText("For connected addresses"),
    ).not.toBeInTheDocument();
  });

  it("keeps other widgets when the Gmail endpoint fails", async () => {
    installFetch({ gmail: true });
    renderDashboard();

    expect(
      await screen.findByText("Unable to load Gmail import"),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.getByText("Rp 9.989.000")).toBeVisible();
    expect((await screen.findAllByText("Seed 01")).length).toBeGreaterThan(0);
    expect(screen.queryByText("No Gmail imports yet")).not.toBeInTheDocument();
  });

  it("reports counts for a single connected address", async () => {
    installFetch({}, [GMAIL_ACCOUNT]);
    renderDashboard();

    expect(await screen.findByText("For this address")).toBeVisible();
    expect(screen.getByText("12 active imported transactions")).toBeVisible();
    expect(screen.getByText("3 failed messages (all time)")).toBeVisible();
    expect(
      screen.getByText(
        `Last successful sync: ${formatDate(LATEST_SYNC, USER.timezone)} ${formatTime(LATEST_SYNC, USER.timezone)}`,
      ),
    ).toBeVisible();
  });

  it("aggregates connected addresses and shows the latest sync", async () => {
    installFetch({}, GMAIL_ACCOUNTS);
    renderDashboard();

    expect(await screen.findByText("For connected addresses")).toBeVisible();
    expect(screen.getByText("17 active imported transactions")).toBeVisible();
    expect(screen.getByText("5 failed messages (all time)")).toBeVisible();
    expect(
      screen.getByText(
        `Last successful sync: ${formatDate(LATEST_SYNC, USER.timezone)} ${formatTime(LATEST_SYNC, USER.timezone)}`,
      ),
    ).toBeVisible();
    expect(screen.queryByText("For this address")).not.toBeInTheDocument();
  });

  it("refetches Gmail import on Refresh", async () => {
    const { calls } = installFetch({}, GMAIL_ACCOUNTS);
    renderDashboard();

    await screen.findByText("For connected addresses");
    expect(calls.gmail).toBe(1);

    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => {
      expect(calls.gmail).toBe(2);
    });
  });
});
