import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { validateAnalyticsSearch } from "@/app/filter-search";
import { analyticsKeys } from "../api";
import AnalyticsPage from "./analytics-page";

const USER = {
  id: "user-1",
  email: "user@example.com",
  timezone: "Asia/Jakarta",
};

type Endpoint = "auth" | "income" | "spending" | "category";

const INCOME_POINTS = [
  {
    key: "2026-12-01",
    label: "Dec 1",
    amount: 2_000_000,
    amountFormatted: "Rp 2.000.000",
  },
];

const SPENDING_POINTS = [
  {
    key: "2026-12-05",
    label: "Dec 5",
    amount: 150_000,
    amountFormatted: "Rp 150.000",
  },
];

const CATEGORY_POINTS = [
  {
    key: "cat-food",
    label: "Food",
    amount: 150_000,
    amountFormatted: "Rp 150.000",
  },
];

function reportPayload(endpoint: Endpoint) {
  if (endpoint === "income") {
    return {
      currency: "IDR",
      groupBy: "month",
      from: "2026-12-01",
      to: "2026-12-31",
      total: 2_000_000,
      totalFormatted: "Rp 2.000.000",
      points: INCOME_POINTS,
    };
  }
  if (endpoint === "category") {
    return {
      currency: "IDR",
      groupBy: "category",
      from: "2026-12-01",
      to: "2026-12-31",
      total: 150_000,
      totalFormatted: "Rp 150.000",
      points: CATEGORY_POINTS,
    };
  }
  return {
    currency: "IDR",
    groupBy: "month",
    from: "2026-12-01",
    to: "2026-12-31",
    total: 150_000,
    totalFormatted: "Rp 150.000",
    points: SPENDING_POINTS,
  };
}

function reportForUrl(endpoint: Endpoint, url: string) {
  const report = reportPayload(endpoint);
  const groupBy = new URL(url, "http://localhost").searchParams.get("groupBy");
  return endpoint !== "category" &&
    (groupBy === "day" || groupBy === "week" || groupBy === "month")
    ? { ...report, groupBy }
    : report;
}

function endpointOf(url: string): Endpoint {
  if (url.startsWith("/auth/me")) return "auth";
  const parsed = new URL(url, "http://localhost");
  if (parsed.pathname === "/reports/income") return "income";
  if (parsed.pathname === "/reports/spending") {
    return parsed.searchParams.get("groupBy") === "category"
      ? "category"
      : "spending";
  }
  throw new Error(`Unexpected request: ${url}`);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetch(
  failures: Partial<Record<Endpoint, boolean>> = {},
  makeReport: (endpoint: Endpoint, url: string) => unknown = reportForUrl,
  holdReports?: (url: string) => Promise<void> | undefined,
): { urls: string[]; calls: Record<Endpoint, number>; fetchMock: Mock } {
  const urls: string[] = [];
  const calls: Record<Endpoint, number> = {
    auth: 0,
    income: 0,
    spending: 0,
    category: 0,
  };

  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const endpoint = endpointOf(url);
    calls[endpoint] += 1;
    urls.push(url);

    const held = endpoint === "auth" ? undefined : holdReports?.(url);
    if (held) await held;

    if (failures[endpoint]) {
      return jsonResponse(
        { code: 500, message: "Request failed", data: null },
        500,
      );
    }

    return jsonResponse({
      code: 200,
      message: "OK",
      data:
        endpoint === "auth"
          ? { user: USER }
          : { report: makeReport(endpoint, url) },
    });
  });

  vi.stubGlobal("fetch", fetchMock);
  return { urls, calls, fetchMock };
}

function makeRouter(initialEntry: string) {
  const rootRoute = createRootRoute({ component: Outlet });
  const authenticatedRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "authenticated",
    component: Outlet,
  });
  const analyticsRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: "/analytics",
    validateSearch: validateAnalyticsSearch,
    component: AnalyticsPage,
  });

  return createRouter({
    routeTree: rootRoute.addChildren([
      authenticatedRoute.addChildren([analyticsRoute]),
    ]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
}

function renderPage(initialEntry = "/analytics") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  const router = makeRouter(initialEntry);
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { queryClient, router };
}

function currentParams(router: {
  state: { location: { searchStr: string } };
}): URLSearchParams {
  return new URLSearchParams(router.state.location.searchStr);
}

function reportUrls(urls: readonly string[]): string[] {
  return urls.filter((url) => url.startsWith("/reports/"));
}

async function selectRange(name: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Range" }));
  await user.click(await screen.findByRole("option", { name }));
}

const DEC_QUERIES = [
  "/reports/income?groupBy=month&currency=IDR&from=2026-12-01&to=2026-12-31",
  "/reports/spending?groupBy=month&currency=IDR&from=2026-12-01&to=2026-12-31",
  "/reports/spending?groupBy=category&currency=IDR&from=2026-12-01&to=2026-12-31",
];

const ALL_QUERIES = [
  "/reports/income?groupBy=month&currency=IDR&period=all",
  "/reports/spending?groupBy=month&currency=IDR&period=all",
  "/reports/spending?groupBy=category&currency=IDR&period=all",
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-27T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("AnalyticsPage", () => {
  it("defaults to the current month in the user timezone", async () => {
    const { urls } = installFetch();
    const { router } = renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    expect(screen.getByRole("combobox", { name: "Range" })).toHaveTextContent(
      "This month",
    );
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("To")).not.toBeInTheDocument();
    expect(reportUrls(urls).sort()).toEqual([...DEC_QUERIES].sort());

    await waitFor(() => {
      expect(currentParams(router).get("from")).toBe("2026-12-01");
    });
    expect(currentParams(router).get("to")).toBe("2026-12-31");
    expect(currentParams(router).has("range")).toBe(false);
    expect(currentParams(router).has("groupBy")).toBe(false);

    const totals = screen.getByRole("region", { name: "Totals" });
    expect(
      await within(totals).findByText(/Rp\s*2\.000\.000/),
    ).toHaveClass("text-income");
    expect(
      await within(totals).findByText(/Rp\s*150\.000/),
    ).toHaveClass("text-negative");
  });

  it("restores an initial URL without refetching canonical values", async () => {
    const { urls } = installFetch();
    const { router } = renderPage(
      "/analytics?range=last-month&groupBy=week&from=2026-11-01&to=2026-11-30",
    );

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });
    expect(reportUrls(urls).sort()).toEqual(
      [
        "/reports/income?groupBy=week&currency=IDR&from=2026-11-01&to=2026-11-30",
        "/reports/spending?groupBy=week&currency=IDR&from=2026-11-01&to=2026-11-30",
        "/reports/spending?groupBy=category&currency=IDR&from=2026-11-01&to=2026-11-30",
      ].sort(),
    );
    expect(screen.getByRole("combobox", { name: "Range" })).toHaveTextContent(
      "Last month",
    );
    expect(
      screen.getByRole("combobox", { name: "Group by" }),
    ).toHaveTextContent("Week");

    expect(currentParams(router).get("range")).toBe("last-month");
    expect(currentParams(router).get("groupBy")).toBe("week");
  });

  it("drops malformed params and canonicalizes the preset dates", async () => {
    const { urls } = installFetch();
    const { router } = renderPage(
      "/analytics?range=bogus&groupBy=fortnight&from=2026-13-01&to=nope",
    );

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });
    expect(reportUrls(urls).sort()).toEqual([...DEC_QUERIES].sort());
    expect(screen.getByRole("combobox", { name: "Range" })).toHaveTextContent(
      "This month",
    );

    await waitFor(() => {
      expect(currentParams(router).get("from")).toBe("2026-12-01");
    });
    expect(currentParams(router).get("to")).toBe("2026-12-31");
    expect(currentParams(router).has("range")).toBe(false);
    expect(currentParams(router).has("groupBy")).toBe(false);
  });

  it("canonicalizes inconsistent non-custom dates without a wrong request", async () => {
    const { urls } = installFetch();
    const { router } = renderPage(
      "/analytics?range=last-month&from=2026-12-01&to=2026-12-31",
    );

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });
    expect(reportUrls(urls).sort()).toEqual(
      [
        "/reports/income?groupBy=month&currency=IDR&from=2026-11-01&to=2026-11-30",
        "/reports/spending?groupBy=month&currency=IDR&from=2026-11-01&to=2026-11-30",
        "/reports/spending?groupBy=category&currency=IDR&from=2026-11-01&to=2026-11-30",
      ].sort(),
    );
    expect(reportUrls(urls).filter((url) => url.includes("from=2026-12-01")))
      .toHaveLength(0);

    await waitFor(() => {
      expect(currentParams(router).get("from")).toBe("2026-11-01");
    });
    expect(currentParams(router).get("to")).toBe("2026-11-30");
  });

  it("applies presets immediately and writes their dates to the URL", async () => {
    const { urls } = installFetch();
    const { router } = renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    await selectRange("Last month");

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(6);
    });
    expect(reportUrls(urls).slice(3).sort()).toEqual(
      [
        "/reports/income?groupBy=month&currency=IDR&from=2026-11-01&to=2026-11-30",
        "/reports/spending?groupBy=month&currency=IDR&from=2026-11-01&to=2026-11-30",
        "/reports/spending?groupBy=category&currency=IDR&from=2026-11-01&to=2026-11-30",
      ].sort(),
    );
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("To")).not.toBeInTheDocument();
    expect(currentParams(router).get("range")).toBe("last-month");
    expect(currentParams(router).get("from")).toBe("2026-11-01");
    expect(currentParams(router).get("to")).toBe("2026-11-30");
  });

  it("applies the last 3 months preset to every report", async () => {
    const { urls } = installFetch();
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    await selectRange("Last 3 months");

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(6);
    });
    expect(reportUrls(urls).slice(3)).toEqual(
      expect.arrayContaining([
        "/reports/income?groupBy=month&currency=IDR&from=2026-10-01&to=2026-12-31",
        "/reports/spending?groupBy=month&currency=IDR&from=2026-10-01&to=2026-12-31",
        "/reports/spending?groupBy=category&currency=IDR&from=2026-10-01&to=2026-12-31",
      ]),
    );
  });

  it("reveals custom dates without refetching an unchanged range", async () => {
    const { urls } = installFetch();
    const { router } = renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    await selectRange("Custom range");

    expect(screen.getByLabelText("From")).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-31");
    expect(reportUrls(urls)).toHaveLength(3);
    expect(currentParams(router).get("range")).toBe("custom");
  });

  it("writes custom dates immediately with range=custom", async () => {
    const { urls } = installFetch();
    const { router } = renderPage(
      "/analytics?range=custom&from=2026-12-05&to=2026-12-20",
    );

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });
    expect(reportUrls(urls).sort()).toEqual(
      [
        "/reports/income?groupBy=month&currency=IDR&from=2026-12-05&to=2026-12-20",
        "/reports/spending?groupBy=month&currency=IDR&from=2026-12-05&to=2026-12-20",
        "/reports/spending?groupBy=category&currency=IDR&from=2026-12-05&to=2026-12-20",
      ].sort(),
    );

    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-12-02" },
    });

    await waitFor(() => {
      expect(currentParams(router).get("from")).toBe("2026-12-02");
    });
    expect(currentParams(router).get("range")).toBe("custom");
    await waitFor(() => {
      expect(
        reportUrls(urls).filter(
          (url) =>
            url.includes("from=2026-12-02") && url.includes("to=2026-12-20"),
        ),
      ).toHaveLength(3);
    });
  });

  it("keeps a missing custom bound, stays custom, and sends no requests", async () => {
    const { urls } = installFetch();
    const { router } = renderPage("/analytics?range=custom&from=nope");

    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Range" })).toHaveTextContent(
        "Custom range",
      );
    });
    expect(screen.getByLabelText("From")).toHaveValue("");
    expect(screen.getByLabelText("To")).toHaveValue("");
    expect(currentParams(router).get("range")).toBe("custom");
    expect(reportUrls(urls)).toHaveLength(0);
    expect(
      screen.getAllByText("Choose a start and end date to view this report"),
    ).toHaveLength(5);
    expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(0);
  });

  it("names a missing start date and sends no requests", async () => {
    const { urls } = installFetch();
    renderPage("/analytics?range=custom&to=2026-12-31");

    await waitFor(() => {
      expect(
        screen.getAllByText("Choose a start date to view this report"),
      ).toHaveLength(5);
    });
    expect(screen.getByLabelText("From")).toHaveValue("");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-31");
    expect(reportUrls(urls)).toHaveLength(0);
    expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(0);
  });

  it("names a missing end date and sends no requests", async () => {
    const { urls } = installFetch();
    renderPage("/analytics?range=custom&from=2026-12-01");

    await waitFor(() => {
      expect(
        screen.getAllByText("Choose an end date to view this report"),
      ).toHaveLength(5);
    });
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("To")).toHaveValue("");
    expect(reportUrls(urls)).toHaveLength(0);
    expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(0);
  });

  it("rejects a reversed range without requesting reports", async () => {
    const { urls } = installFetch();
    renderPage(
      "/analytics?range=custom&from=2026-12-31&to=2026-11-30",
    );

    expect(await screen.findByText("to must be on or after from")).toBeVisible();
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-31");
    expect(screen.getByLabelText("To")).toHaveValue("2026-11-30");
    expect(reportUrls(urls)).toHaveLength(0);
    const invalidCopies = screen.getAllByText("Fix the dates to view this report");
    expect(invalidCopies).toHaveLength(5);
    for (const copy of invalidCopies) {
      expect(copy.getAttribute("aria-describedby")).toContain(
        "analytics-to-error",
      );
    }
    expect(document.querySelectorAll("#analytics-to-error")).toHaveLength(1);
    expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(0);
  });

  it("requires a date pair and stops all report requests", async () => {
    const { urls } = installFetch();
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });
    const requestCount = reportUrls(urls).length;
    const totals = screen.getByRole("region", { name: "Totals" });
    expect(
      within(totals).getAllByText("01 Dec 2026 – 31 Dec 2026"),
    ).toHaveLength(2);

    await selectRange("Custom range");

    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "" },
    });

    expect(
      await screen.findByText("to is required when from is provided"),
    ).toBeVisible();
    expect(reportUrls(urls)).toHaveLength(requestCount);
    expect(
      screen.getAllByText("Choose an end date to view this report"),
    ).toHaveLength(5);
    expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(0);
    expect(
      within(totals).queryAllByText("01 Dec 2026 – 31 Dec 2026"),
    ).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "" },
    });

    await waitFor(() => {
      expect(
        screen.queryByText("to is required when from is provided"),
      ).not.toBeInTheDocument();
    });
    expect(
      screen.getAllByText("Choose a start and end date to view this report"),
    ).toHaveLength(5);
    expect(reportUrls(urls)).toHaveLength(requestCount);

    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-12-31" },
    });

    expect(
      await screen.findByText("from is required when to is provided"),
    ).toBeVisible();
    expect(reportUrls(urls)).toHaveLength(requestCount);
    expect(
      screen.getAllByText("Choose a start date to view this report"),
    ).toHaveLength(5);
  });

  it("sends exact query params, including literal category grouping", async () => {
    const { urls } = installFetch();
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    expect(reportUrls(urls).sort()).toEqual([...DEC_QUERIES].sort());
  });

  it("summarizes single-point trends without line charts", async () => {
    const { urls } = installFetch();
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    expect(await screen.findByText("Dec 1")).toBeVisible();
    expect(screen.getByText("Dec 5")).toBeVisible();
    expect(
      screen.queryByRole("img", { name: "Income trend by month chart" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: "Spending trend by month chart" }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole("img", { name: "Spending by category chart" }),
    ).toBeVisible();
  });

  it("constrains filter controls and keeps mobile target sizes", async () => {
    installFetch();
    renderPage("/analytics?range=custom&from=2026-12-01&to=2026-12-31");

    const range = await screen.findByRole("combobox", { name: "Range" });
    expect(range.parentElement).toHaveClass("w-full", "max-w-xs");
    expect(range).toHaveClass("h-11", "lg:h-8");
    const grouping = screen.getByRole("combobox", { name: "Group by" });
    expect(grouping.parentElement).toHaveClass("w-full", "max-w-xs");
    expect(grouping).toHaveClass("h-11", "lg:h-8");

    expect(screen.getByLabelText("From")).toHaveClass("min-h-11", "md:min-h-0");
    expect(screen.getByLabelText("To")).toHaveClass("min-h-11", "md:min-h-0");
    expect(
      screen.getByText("Dates are inclusive in Asia/Jakarta."),
    ).toHaveClass("text-pretty");
    expect(screen.getByLabelText("From").parentElement).toHaveClass(
      "max-w-xs",
    );
    expect(screen.getByLabelText("To").parentElement).toHaveClass("max-w-xs");
  });

  it("refetches trends but not the category report when grouping changes", async () => {
    const { urls, calls } = installFetch();
    const user = userEvent.setup();
    const { router } = renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    await user.click(screen.getByRole("combobox", { name: "Group by" }));
    await user.click(await screen.findByRole("option", { name: "Week" }));

    await waitFor(() => {
      expect(
        reportUrls(urls).filter((url) => url.includes("groupBy=week")),
      ).toHaveLength(2);
    });
    expect(calls.category).toBe(1);
    expect(currentParams(router).get("groupBy")).toBe("week");
    expect(
      await screen.findByRole("heading", {
        name: "Income trend by week",
        level: 2,
      }),
    ).toBeVisible();
  });

  it("keeps previous reports mounted while the next range loads", async () => {
    const held = Promise.withResolvers<void>();
    const { urls } = installFetch({}, reportPayload, (url) =>
      url.includes("from=2026-11-01") ? held.promise : undefined,
    );
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });
    expect(
      (await screen.findAllByText(/Rp\s*2\.000\.000/)).length,
    ).toBeGreaterThan(0);

    await selectRange("Last month");

    await waitFor(() => {
      expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
    });
    expect(
      screen.getAllByRole("status")[0]?.textContent,
    ).toBe("Updating results…");
    expect(screen.getAllByText(/Rp\s*2\.000\.000/).length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[aria-busy="true"]').length)
      .toBeGreaterThan(0);

    held.resolve();

    await waitFor(() => {
      expect(screen.queryAllByRole("status")).toHaveLength(0);
    });
    expect(reportUrls(urls)).toHaveLength(6);
  });

  it("restores input and rows on back and forward", async () => {
    const { urls } = installFetch();
    const { router } = renderPage(
      "/analytics?range=custom&from=2026-12-05&to=2026-12-20",
    );

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-12-10" },
    });
    await waitFor(() => {
      expect(screen.getByLabelText("From")).toHaveValue("2026-12-10");
    });
    expect(currentParams(router).get("from")).toBe("2026-12-10");

    act(() => {
      router.history.back();
    });

    await waitFor(() => {
      expect(screen.getByLabelText("From")).toHaveValue("2026-12-05");
    });
    expect(currentParams(router).get("from")).toBe("2026-12-05");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-20");
    expect(screen.getAllByText(/Rp\s*2\.000\.000/).length).toBeGreaterThan(0);

    act(() => {
      router.history.forward();
    });

    await waitFor(() => {
      expect(screen.getByLabelText("From")).toHaveValue("2026-12-10");
    });
    expect(currentParams(router).get("from")).toBe("2026-12-10");
    await waitFor(() => {
      expect(
        reportUrls(urls).filter(
          (url) =>
            url.includes("from=2026-12-10") && url.includes("to=2026-12-20"),
        ),
      ).toHaveLength(6);
    });
  });

  it("rejects 367 inclusive days and accepts 366", async () => {
    const { urls } = installFetch();
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    await selectRange("Custom range");

    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2027-01-02" },
    });
    await waitFor(() => {
      expect(screen.getByLabelText("To")).toHaveValue("2027-01-02");
    });

    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-01-01" },
    });

    expect(
      await screen.findByText("Date range must not exceed 366 days"),
    ).toBeVisible();
    expect(
      reportUrls(urls).filter(
        (url) =>
          url.includes("from=2026-01-01") && url.includes("to=2027-01-02"),
      ),
    ).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2027-01-01" },
    });

    await waitFor(() => {
      expect(
        reportUrls(urls).filter(
          (url) =>
            url.includes("from=2026-01-01") && url.includes("to=2027-01-01"),
        ),
      ).toHaveLength(3);
    });
    expect(
      screen.queryByText("Date range must not exceed 366 days"),
    ).not.toBeInTheDocument();
  });

  it("gives stale-refresh Retry a mobile hit area", async () => {
    const failures: Partial<Record<Endpoint, boolean>> = {};
    const { urls } = installFetch(failures);
    const { queryClient } = renderPage();

    await waitFor(() => expect(reportUrls(urls)).toHaveLength(3));
    await screen.findAllByText(/Rp\s*2\.000\.000/);
    await screen.findAllByText(/Rp\s*150\.000/);
    failures.income = true;

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["reports"] });
    });

    const retries = await screen.findAllByRole("button", { name: "Retry" });
    const staleRetries = retries.filter((retry) =>
      retry.classList.contains("underline"),
    );
    expect(staleRetries.length).toBeGreaterThan(0);
    for (const retry of staleRetries) {
      expect(retry).toHaveClass("min-h-11", "md:min-h-0");
    }
    expect(screen.getAllByText(/Rp\s*2\.000\.000/).length).toBeGreaterThan(0);
    expect(reportUrls(urls).length).toBeGreaterThanOrEqual(6);
  });

  it("keeps spending and category views when only income fails", async () => {
    installFetch({ income: true });
    renderPage();

    expect(
      await screen.findByText("Unable to load income total"),
    ).toBeVisible();
    expect(screen.getByText("Unable to load income trend")).toBeVisible();
    expect(
      screen.queryByText("Unable to load spending total"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Unable to load category breakdown"),
    ).not.toBeInTheDocument();

    expect(
      (await screen.findAllByText(/Rp\s*150\.000/)).length,
    ).toBeGreaterThan(0);
    await selectRange("Custom range");
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-31");
  });

  it("keeps summary and trends when only the category report fails", async () => {
    installFetch({ category: true });
    renderPage();

    expect(
      await screen.findByText("Unable to load category breakdown"),
    ).toBeVisible();
    expect(
      screen.queryByText("Unable to load income total"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Unable to load spending total"),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText(/Rp\s*2\.000\.000/).length).toBeGreaterThan(0);
  });

  it("keeps placeholder chart titles aligned with their report grouping", async () => {
    const held = Promise.withResolvers<void>();
    const { urls } = installFetch(
      {},
      reportForUrl,
      (url) => (url.includes("groupBy=week") ? held.promise : undefined),
    );
    const user = userEvent.setup();
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    await user.click(screen.getByRole("combobox", { name: "Group by" }));
    await user.click(await screen.findByRole("option", { name: "Week" }));

    await waitFor(() => {
      expect(
        reportUrls(urls).filter((url) => url.includes("groupBy=week")),
      ).toHaveLength(2);
    });
    expect(
      screen.getByRole("heading", {
        name: "Income trend by month",
        level: 2,
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", {
        name: "Income trend by week",
        level: 2,
      }),
    ).not.toBeInTheDocument();

    held.resolve();
    expect(
      await screen.findByRole("heading", {
        name: "Income trend by week",
        level: 2,
      }),
    ).toBeVisible();
  });

  it("shows Retry when an empty report fails to refresh", async () => {
    const failures: Partial<Record<Endpoint, boolean>> = {};
    const { urls } = installFetch(failures, (endpoint) => ({
      ...reportPayload(endpoint),
      total: 0,
      totalFormatted: "Rp 0",
      points: [],
    }));
    const { queryClient } = renderPage();

    await waitFor(() => expect(reportUrls(urls)).toHaveLength(3));
    const trends = screen.getByRole("region", { name: "Trends" });
    expect(within(trends).getByText("No income in this range.")).toBeVisible();

    failures.income = true;
    await act(async () => {
      await queryClient.refetchQueries({
        queryKey: ["reports", "analytics", "income"],
      });
    });

    expect(
      await within(trends).findByRole("button", { name: "Retry" }),
    ).toBeVisible();
    expect(within(trends).getByText("No income in this range.")).toBeVisible();
  });

  it("treats zero-filled report buckets as empty", async () => {
    installFetch({}, (endpoint) => {
      const report = reportPayload(endpoint);
      return {
        ...report,
        total: 0,
        totalFormatted: "Rp 0",
        points:
          endpoint === "category"
            ? []
            : [
                {
                  key: "2026-12-01",
                  label: "Dec 1",
                  amount: 0,
                  amountFormatted: "Rp 0",
                },
              ],
      };
    });
    renderPage();

    expect(await screen.findByText("No income in this range.")).toBeVisible();
    expect(screen.getByText("No spending in this range.")).toBeVisible();
    expect(
      screen.getByText("No category spending in this range."),
    ).toBeVisible();
  });

  it("offers All time and requests every report with period=all", async () => {
    const { urls } = installFetch();
    const { router } = renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    await selectRange("All time");

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(6);
    });
    expect(reportUrls(urls).slice(3).sort()).toEqual([...ALL_QUERIES].sort());
    expect(
      reportUrls(urls).filter((url) => url.includes("period=all")),
    ).toHaveLength(3);
    expect(
      reportUrls(urls).filter(
        (url) => url.includes("from=") || url.includes("to="),
      ),
    ).toEqual([...DEC_QUERIES]);

    expect(screen.getByRole("combobox", { name: "Range" })).toHaveTextContent(
      "All time",
    );
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("To")).not.toBeInTheDocument();

    await waitFor(() => {
      expect(currentParams(router).get("range")).toBe("all");
    });
    expect(currentParams(router).has("from")).toBe(false);
    expect(currentParams(router).has("to")).toBe(false);
  });

  it("restores an All time URL and drops stale dates without a wrong request", async () => {
    const { urls } = installFetch();
    const { router } = renderPage(
      "/analytics?range=all&from=2026-12-01&to=2026-12-31",
    );

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });
    expect(reportUrls(urls).sort()).toEqual([...ALL_QUERIES].sort());
    expect(screen.getByRole("combobox", { name: "Range" })).toHaveTextContent(
      "All time",
    );
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("To")).not.toBeInTheDocument();

    await waitFor(() => {
      expect(currentParams(router).has("from")).toBe(false);
    });
    expect(currentParams(router).get("range")).toBe("all");
    expect(currentParams(router).has("to")).toBe(false);
    expect(reportUrls(urls)).toHaveLength(3);
  });

  it("sends All time reports with the selected grouping", async () => {
    const { urls, calls } = installFetch();
    const user = userEvent.setup();
    const { router } = renderPage("/analytics?range=all");

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });
    expect(reportUrls(urls).sort()).toEqual([...ALL_QUERIES].sort());

    await user.click(screen.getByRole("combobox", { name: "Group by" }));
    await user.click(await screen.findByRole("option", { name: "Week" }));

    await waitFor(() => {
      expect(
        reportUrls(urls).filter(
          (url) => url.includes("groupBy=week") && url.includes("period=all"),
        ),
      ).toHaveLength(2);
    });
    expect(calls.category).toBe(1);
    expect(currentParams(router).get("groupBy")).toBe("week");
    expect(currentParams(router).get("range")).toBe("all");
    expect(
      await screen.findByRole("heading", {
        name: "Income trend by week",
        level: 2,
      }),
    ).toBeVisible();
  });

  it("uses current-month dates when switching from All time to Custom range", async () => {
    const { urls } = installFetch();
    const { router } = renderPage("/analytics?range=all");

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    await selectRange("Custom range");

    expect(screen.getByLabelText("From")).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-31");
    expect(currentParams(router).get("range")).toBe("custom");
    expect(currentParams(router).get("from")).toBe("2026-12-01");
    expect(currentParams(router).get("to")).toBe("2026-12-31");

    await waitFor(() => {
      expect(
        reportUrls(urls).filter(
          (url) => url.includes("from=2026-12-01&to=2026-12-31"),
        ),
      ).toHaveLength(3);
    });
  });

  it("restores canonical preset dates after All time", async () => {
    const { urls } = installFetch();
    const { router } = renderPage("/analytics?range=all");

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    await selectRange("Last month");

    await waitFor(() => {
      expect(
        reportUrls(urls).filter(
          (url) => url.includes("from=2026-11-01&to=2026-11-30"),
        ),
      ).toHaveLength(3);
    });
    expect(
      reportUrls(urls).filter((url) => url.includes("period=all")),
    ).toHaveLength(3);
    expect(screen.getByRole("combobox", { name: "Range" })).toHaveTextContent(
      "Last month",
    );
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(currentParams(router).get("range")).toBe("last-month");
    expect(currentParams(router).get("from")).toBe("2026-11-01");
    expect(currentParams(router).get("to")).toBe("2026-11-30");
  });

  it("restores All time and the preset range on back and forward", async () => {
    const { urls } = installFetch();
    const { router } = renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });
    await waitFor(() => {
      expect(currentParams(router).get("from")).toBe("2026-12-01");
    });

    await selectRange("All time");

    await waitFor(() => {
      expect(currentParams(router).get("range")).toBe("all");
    });
    expect(currentParams(router).has("from")).toBe(false);
    expect(currentParams(router).has("to")).toBe(false);

    act(() => {
      router.history.back();
    });

    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Range" })).toHaveTextContent(
        "This month",
      );
    });
    await waitFor(() => {
      expect(currentParams(router).get("from")).toBe("2026-12-01");
    });
    expect(currentParams(router).get("to")).toBe("2026-12-31");
    expect(currentParams(router).has("range")).toBe(false);

    act(() => {
      router.history.forward();
    });

    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Range" })).toHaveTextContent(
        "All time",
      );
    });
    await waitFor(() => {
      expect(currentParams(router).get("range")).toBe("all");
    });
    expect(currentParams(router).has("from")).toBe(false);
    expect(currentParams(router).has("to")).toBe(false);
  });

  it("keys All time reports by period", () => {
    expect(
      analyticsKeys.income("Asia/Jakarta", { groupBy: "month", period: "all" }),
    ).toEqual([
      "reports",
      "analytics",
      "income",
      "Asia/Jakarta",
      "month",
      "all",
      null,
      null,
    ]);
    expect(
      analyticsKeys.spending("Asia/Jakarta", {
        groupBy: "category",
        period: "all",
      }),
    ).toEqual([
      "reports",
      "analytics",
      "spending",
      "Asia/Jakarta",
      "category",
      "all",
      null,
      null,
    ]);
  });
});
