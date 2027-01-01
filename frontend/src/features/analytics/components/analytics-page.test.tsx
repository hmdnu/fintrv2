import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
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
   makeReport: (endpoint: Endpoint) => unknown = reportPayload,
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
          : { report: makeReport(endpoint) },
    });
  });

  vi.stubGlobal("fetch", fetchMock);
  return { urls, calls, fetchMock };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <AnalyticsPage />
    </QueryClientProvider>,
  );
  return queryClient;
}

function reportUrls(urls: readonly string[]): string[] {
  return urls.filter((url) => url.startsWith("/reports/"));
}

async function selectRange(name: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Range" }));
  await user.click(await screen.findByRole("option", { name }));
}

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
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    expect(screen.getByRole("combobox", { name: "Range" })).toHaveTextContent(
      "This month",
    );
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("To")).not.toBeInTheDocument();
    expect(reportUrls(urls)).toEqual(
      expect.arrayContaining([
        "/reports/income?groupBy=month&currency=IDR&from=2026-12-01&to=2026-12-31",
        "/reports/spending?groupBy=month&currency=IDR&from=2026-12-01&to=2026-12-31",
      ]),
    );
  });

  it("applies the last month preset to every report", async () => {
    const { urls } = installFetch();
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    await selectRange("Last month");

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(6);
    });
    expect(reportUrls(urls).slice(3)).toEqual(
      expect.arrayContaining([
        "/reports/income?groupBy=month&currency=IDR&from=2026-11-01&to=2026-11-30",
        "/reports/spending?groupBy=month&currency=IDR&from=2026-11-01&to=2026-11-30",
        "/reports/spending?groupBy=category&currency=IDR&from=2026-11-01&to=2026-11-30",
      ]),
    );
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("To")).not.toBeInTheDocument();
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
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    await selectRange("Custom range");

    expect(screen.getByLabelText("From")).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-31");
    expect(reportUrls(urls)).toHaveLength(3);
  });

  it("sends exact query params, including literal category grouping", async () => {
    const { urls } = installFetch();
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });

    expect(reportUrls(urls).sort()).toEqual(
      [
        "/reports/income?groupBy=month&currency=IDR&from=2026-12-01&to=2026-12-31",
        "/reports/spending?groupBy=category&currency=IDR&from=2026-12-01&to=2026-12-31",
        "/reports/spending?groupBy=month&currency=IDR&from=2026-12-01&to=2026-12-31",
      ].sort(),
    );
  });

  it("refetches trends but not the category report when grouping changes", async () => {
    const { urls, calls } = installFetch();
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
    expect(calls.category).toBe(1);
    expect(
      await screen.findByRole("heading", {
        name: "Income trend by week",
        level: 2,
      }),
    ).toBeVisible();
  });

  it("requires a date pair and stops all report requests", async () => {
    const { urls } = installFetch();
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });
    const requestCount = reportUrls(urls).length;

    await selectRange("Custom range");

    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "" },
    });

    expect(
      await screen.findByText("to is required when from is provided"),
    ).toBeVisible();
    expect(reportUrls(urls)).toHaveLength(requestCount);

    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "" },
    });

    expect(
      screen.queryByText("to is required when from is provided"),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-12-31" },
    });

    expect(
      await screen.findByText("from is required when to is provided"),
    ).toBeVisible();
    expect(reportUrls(urls)).toHaveLength(requestCount);
  });

  it("rejects a reversed range without requesting reports", async () => {
    const { urls } = installFetch();
    renderPage();

    await waitFor(() => {
      expect(reportUrls(urls)).toHaveLength(3);
    });
    const requestCount = reportUrls(urls).length;

    await selectRange("Custom range");

    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-11-30" },
    });
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-12-31" },
    });

    expect(await screen.findByText("to must be on or after from")).toBeVisible();
    expect(reportUrls(urls)).toHaveLength(requestCount);
    expect(
      reportUrls(urls).filter(
        (url) =>
          url.includes("from=2026-12-31") && url.includes("to=2026-11-30"),
      ),
    ).toHaveLength(0);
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
});
