import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { validateTransactionsSearch } from "@/app/filter-search";
import { AppToaster } from "@/components/shared/app-toaster";
import { ThemeProvider } from "@/components/shared/theme-provider";
import TransactionsPage from "./transactions-page";

const USER = {
  id: "user-1",
  email: "user@example.com",
  timezone: "Asia/Jakarta",
};

const CATEGORIES = [
  {
    id: "cat-food",
    name: "Food",
    kind: "expense",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  },
];

function transaction(
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    categoryId: "cat-food",
    kind: "expense",
    amount: 250000,
    amountFormatted: "Rp 250.000",
    currency: "IDR",
    merchant: `Merchant ${id}`,
    postedAt: "2026-12-27T02:30:00Z",
    origin: "manual",
    createdAt: "2026-12-27T02:30:00Z",
    updatedAt: "2026-12-27T02:30:00Z",
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function listResponse(
  offset: number,
  transactions: readonly Record<string, unknown>[],
  limit = 20,
): Response {
  return jsonResponse({
    code: 200,
    message: "OK",
    data: { transactions, limit, offset },
  });
}

function parseUrl(url: string): URL {
  return new URL(url, "http://localhost");
}

type ListPageStub = (
  offset: number,
  search: URLSearchParams,
) => Response | Promise<Response>;

function installFetch(options: {
  pages?: Record<number, readonly Record<string, unknown>[]>;
  transactions?: readonly Record<string, unknown>[];
  listPage?: ListPageStub;
  categoriesFail?: boolean;
  deleteResponse?: () => Response;
  updateResponse?: () => Response;
} = {}) {
  const calls: { url: string; method: string; body: unknown }[] = [];

  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });

      if (url === "/auth/me") {
        return jsonResponse({
          code: 200,
          message: "OK",
          data: { user: USER },
        });
      }

      if (url.startsWith("/categories")) {
        if (options.categoriesFail) {
          return jsonResponse(
            { code: 500, message: "Request failed", data: null },
            500,
          );
        }
        return jsonResponse({
          code: 200,
          message: "OK",
          data: { categories: CATEGORIES },
        });
      }

      if (method === "DELETE") {
        return options.deleteResponse
          ? options.deleteResponse()
          : jsonResponse({ code: 200, message: "Deleted", data: null });
      }

      if (method === "PATCH") {
        return options.updateResponse
          ? options.updateResponse()
          : jsonResponse({
              code: 200,
              message: "Updated",
              data: { transaction: transaction("tx-1") },
            });
      }

      if (url.startsWith("/transactions")) {
        const parsed = parseUrl(url);
        const offset = Number(parsed.searchParams.get("offset") ?? "0");
        const limit = Number(parsed.searchParams.get("limit") ?? "20");

        if (options.listPage) {
          return options.listPage(offset, parsed.searchParams);
        }

        if (options.pages) {
          return listResponse(
            offset,
            options.pages[offset] ?? [],
            limit,
          );
        }

        return listResponse(offset, options.transactions ?? [], limit);
      }

      return jsonResponse({ code: 404, message: "Not found", data: null }, 404);
    },
  );

  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

function renderPage(initialEntry = "/transactions") {
  const rootRoute = createRootRoute({ component: Outlet });
  const authenticatedRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "authenticated",
    component: Outlet,
  });
  const transactionsRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: "/transactions",
    validateSearch: validateTransactionsSearch,
    component: TransactionsPage,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      authenticatedRoute.addChildren([transactionsRoute]),
    ]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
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

function rowsFor(merchant: string): HTMLElement[] {
  return screen
    .getAllByText(merchant)
    .map((element) => element.closest("tr, li"))
    .filter((row): row is HTMLElement => row instanceof HTMLElement);
}

function listRequests(
  calls: readonly { url: string; method: string }[],
): { url: string; method: string }[] {
  return calls.filter(
    (call) => call.url.startsWith("/transactions") && call.method === "GET",
  );
}

async function selectDateOrder(name: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Date order" }));
  await user.click(await screen.findByRole("option", { name }));
}

const KIND_LABELS = {
  income: "Income",
  expense: "Expense",
  transfer: "Transfer",
} as const;

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("TransactionsPage filters", () => {
  it("defaults to today and switches independently between all dates and today", async () => {
    const now = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-11-30T17:30:00Z"));
    try {
      const { calls } = installFetch({
        transactions: [transaction("tx-1")],
      });
      const { router } = renderPage();

      await screen.findAllByText("Merchant tx-1");
      const listCalls = () =>
        calls.filter(
          (call) =>
            call.url.startsWith("/transactions") && call.method === "GET",
        );

      expect(screen.getByLabelText("Date")).toHaveValue("2026-12-01");
      expect(listCalls()[0]?.url).toBe(
        "/transactions?limit=20&offset=0&date=2026-12-01",
      );
      expect(screen.getByText("Showing 01 Dec 2026")).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Back to today" }),
      ).toBeNull();

      fireEvent.click(
        screen.getByRole("button", { name: "View all transactions" }),
      );

      await waitFor(() => {
        expect(listCalls().at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0",
        );
      });
      expect(screen.getByLabelText("Date")).toHaveValue("");
      expect(screen.getByText("All dates")).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "View all transactions" }),
      ).toBeNull();
      expect(
        screen.getByRole("button", { name: "Back to today" }),
      ).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: "Back to today" }));

      await waitFor(() => {
        expect(listCalls().at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-12-01",
        );
      });
      expect(screen.getByLabelText("Date")).toHaveValue("2026-12-01");
      expect(router.state.location.search.date).toBeUndefined();
      expect(router.state.location.searchStr).not.toContain("date=");
      expect(
        screen.getByRole("button", { name: "View all transactions" }),
      ).toBeEnabled();
      expect(
        screen.queryByRole("button", { name: "Back to today" }),
      ).toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it("switches between descending and ascending date order", async () => {
    const now = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-11-30T17:30:00Z"));
    try {
      const { calls } = installFetch({
        transactions: [transaction("tx-1")],
      });
      const { router } = renderPage(
        "/transactions?date=2026-11-15&search=Coffee",
      );
      await screen.findAllByText("Merchant tx-1");

      const trigger = screen.getByRole("combobox", { name: "Date order" });
      expect(trigger).toHaveTextContent("Descending (newest first)");
      await selectDateOrder("Ascending (oldest first)");

      await waitFor(() => {
        expect(router.state.location.search.order).toBe("asc");
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-11-15&search=Coffee&order=asc",
        );
      });
      expect(trigger).toHaveTextContent("Ascending (oldest first)");

      fireEvent.click(
        screen.getByRole("button", { name: "View all transactions" }),
      );
      await waitFor(() => {
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&order=asc",
        );
      });
      expect(router.state.location.search.order).toBe("asc");

      await selectDateOrder("Descending (newest first)");
      await waitFor(() => {
        expect(router.state.location.search.order).toBeUndefined();
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0",
        );
      });
      expect(trigger).toHaveTextContent("Descending (newest first)");
    } finally {
      now.mockRestore();
    }
  });

  it("keeps ascending order when returning to today", async () => {
    const now = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-11-30T17:30:00Z"));
    try {
      const { calls } = installFetch({
        transactions: [transaction("tx-1")],
      });
      renderPage("/transactions?date=2026-11-15&order=asc");
      await screen.findAllByText("Merchant tx-1");

      fireEvent.click(screen.getByRole("button", { name: "Back to today" }));

      await waitFor(() => {
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-12-01&order=asc",
        );
      });
      expect(
        screen.getByRole("combobox", { name: "Date order" }),
      ).toHaveTextContent("Ascending (oldest first)");
    } finally {
      now.mockRestore();
    }
  });

  it("keeps both actions and the search when all dates are shown", async () => {
    const now = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-11-30T17:30:00Z"));
    try {
      const { calls } = installFetch({ transactions: [transaction("tx-1")] });
      const { router } = renderPage();

      await screen.findAllByText("Merchant tx-1");
      fireEvent.click(
        screen.getByRole("button", { name: "View all transactions" }),
      );
      await waitFor(() =>
        expect(screen.getByLabelText("Date")).toHaveValue(""),
      );

      fireEvent.change(screen.getByLabelText("Search transactions"), {
        target: { value: "Coffee" },
      });
      await waitFor(
        () => {
          expect(listRequests(calls).at(-1)?.url).toBe(
            "/transactions?limit=20&offset=0&search=Coffee",
          );
        },
        { timeout: 2000 },
      );
      expect(screen.getByText("Search: Coffee")).toBeVisible();
      expect(
        screen.getByRole("button", { name: "View all transactions" }),
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Back to today" }),
      ).toBeVisible();

      fireEvent.click(screen.getByRole("button", { name: "Back to today" }));

      await waitFor(() => {
        expect(screen.getByLabelText("Date")).toHaveValue("2026-12-01");
        expect(router.state.location.search.date).toBeUndefined();
        expect(router.state.location.search.search).toBe("Coffee");
        expect(router.state.location.searchStr).not.toContain("date=");
      });
      expect(screen.getByLabelText("Search transactions")).toHaveValue(
        "Coffee",
      );
      await waitFor(() => {
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-12-01&search=Coffee",
        );
      });
    } finally {
      now.mockRestore();
    }
  });

  it("filters transactions by date", async () => {
    const now = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-11-30T17:30:00Z"));
    try {
      const { calls } = installFetch({
        transactions: [transaction("tx-1")],
      });
      renderPage();

      await screen.findAllByText("Merchant tx-1");
      const listCalls = () =>
        calls.filter(
          (call) =>
            call.url.startsWith("/transactions") && call.method === "GET",
        );

      fireEvent.change(screen.getByLabelText("Date"), {
        target: { value: "2026-11-15" },
      });

      await waitFor(() => {
        expect(listCalls().at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-11-15",
        );
      });
      expect(screen.getByLabelText("Date")).toHaveValue("2026-11-15");
      expect(
        screen.getByRole("button", { name: "View all transactions" }),
      ).toBeEnabled();
    } finally {
      now.mockRestore();
    }
  });

  it("returns from a custom date to today without clearing search", async () => {
    const now = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-11-30T17:30:00Z"));
    try {
      const { calls } = installFetch({
        transactions: [transaction("tx-1")],
      });
      const { router } = renderPage(
        "/transactions?date=2026-11-15&search=Coffee",
      );

      await screen.findAllByText("Merchant tx-1");
      fireEvent.click(
        screen.getByRole("button", { name: "Back to today" }),
      );

      await waitFor(() => {
        expect(router.state.location.search.date).toBeUndefined();
        expect(router.state.location.search.search).toBe("Coffee");
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-12-01&search=Coffee",
        );
      });
      expect(screen.getByLabelText("Date")).toHaveValue("2026-12-01");
      expect(screen.getByLabelText("Search transactions")).toHaveValue(
        "Coffee",
      );
    } finally {
      now.mockRestore();
    }
  });

  it("shows one results card with a Filter transactions toolbar", async () => {
    installFetch({ transactions: [transaction("tx-1")] });
    renderPage();

    await screen.findAllByText("Merchant tx-1");
    const heading = screen.getByRole("heading", {
      name: "Filter transactions",
      level: 2,
    });
    expect(heading).toBeVisible();
    const card = heading.closest("[data-slot='card']") as HTMLElement;
    expect(card).not.toBeNull();
    expect(within(card).getByLabelText("Date")).toBeVisible();
    expect(within(card).getByLabelText("Search transactions")).toBeVisible();
    expect(within(card).getAllByText("Merchant tx-1").length).toBeGreaterThan(
      0,
    );
    expect(
      within(card).getByRole("button", { name: "View all transactions" }),
    ).toBeVisible();
  });
});

describe("TransactionsPage search", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(
      Date.parse("2026-11-30T17:30:00Z"),
    );
  });

  it("debounces 300ms, keeps the previous rows, then shows the empty result", async () => {
    const { calls } = installFetch({
      listPage: (offset, params) =>
        listResponse(
          offset,
          params.get("search") ? [] : [transaction("tx-1")],
        ),
    });
    renderPage();

    await screen.findAllByText("Merchant tx-1");
    expect(listRequests(calls)).toHaveLength(1);

    fireEvent.change(screen.getByLabelText("Search transactions"), {
      target: { value: "  Coffee  " },
    });

    expect(screen.getAllByText("Merchant tx-1").length).toBeGreaterThan(0);
    expect(screen.getByRole("status")).toHaveTextContent("Updating results…");
    expect(screen.queryByText("No transactions match")).toBeNull();
    expect(
      screen.getAllByText("Merchant tx-1")[0]?.closest("[aria-busy='true']"),
    ).not.toBeNull();
    expect(listRequests(calls)).toHaveLength(1);

    await waitFor(
      () => {
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-12-01&search=Coffee",
        );
      },
      { timeout: 2000 },
    );

    expect(
      await screen.findByText("No transactions match", undefined, {
        timeout: 2000,
      }),
    ).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByText("Merchant tx-1")).toBeNull(),
    );
  });

  it("omits search from the request when the input is blank", async () => {
    const { calls } = installFetch({ transactions: [transaction("tx-1")] });
    renderPage();
    await screen.findAllByText("Merchant tx-1");

    const input = screen.getByLabelText("Search transactions");
    fireEvent.change(input, { target: { value: "Coffee" } });
    await waitFor(
      () => {
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-12-01&search=Coffee",
        );
      },
      { timeout: 2000 },
    );

    fireEvent.change(input, { target: { value: "   " } });
    await waitFor(
      () => {
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-12-01",
        );
      },
      { timeout: 2000 },
    );
    expect(input).toHaveValue("   ");
  });

  it("combines Date and search with AND", async () => {
    const { calls } = installFetch({
      listPage: (offset, params) =>
        listResponse(
          offset,
          params.get("date") === "2026-11-15" &&
            params.get("search") === "Coffee"
            ? [transaction("tx-2", { merchant: "Coffee Shop" })]
            : [],
        ),
    });
    renderPage();
    await screen.findByText("No transactions on 01 Dec 2026");

    fireEvent.change(screen.getByLabelText("Date"), {
      target: { value: "2026-11-15" },
    });
    await waitFor(() => {
      expect(listRequests(calls).at(-1)?.url).toBe(
        "/transactions?limit=20&offset=0&date=2026-11-15",
      );
    });

    fireEvent.change(screen.getByLabelText("Search transactions"), {
      target: { value: "Coffee" },
    });
    await waitFor(
      () => {
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-11-15&search=Coffee",
        );
      },
      { timeout: 2000 },
    );

    expect(
      await screen.findAllByText("Coffee Shop", undefined, { timeout: 2000 }),
    ).not.toHaveLength(0);
    expect(screen.getByLabelText("Date")).toHaveValue("2026-11-15");
  });

  it("clears Date and search immediately from View all transactions", async () => {
    const { calls } = installFetch({ transactions: [transaction("tx-1")] });
    const { router } = renderPage();
    await screen.findAllByText("Merchant tx-1");

    fireEvent.change(screen.getByLabelText("Date"), {
      target: { value: "2026-11-15" },
    });
    await waitFor(() => {
      expect(listRequests(calls).at(-1)?.url).toBe(
        "/transactions?limit=20&offset=0&date=2026-11-15",
      );
    });

    fireEvent.change(screen.getByLabelText("Search transactions"), {
      target: { value: "Coffee" },
    });
    await waitFor(
      () => {
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-11-15&search=Coffee",
        );
      },
      { timeout: 2000 },
    );

    fireEvent.click(
      screen.getByRole("button", { name: "View all transactions" }),
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Date")).toHaveValue("");
      expect(screen.getByLabelText("Search transactions")).toHaveValue("");
      expect(router.state.location.search).toEqual({ date: "" });
    });
    expect(
      screen.getByRole("button", { name: "Back to today" }),
    ).toBeEnabled();

    await waitFor(() => {
      expect(listRequests(calls).at(-1)?.url).toBe(
        "/transactions?limit=20&offset=0",
      );
    });
  });

  it("keeps search at offset 20 when loading more", async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) =>
      transaction(`tx-${index}`),
    );
    const { calls } = installFetch({
      listPage: (offset, params) => {
        if (params.get("search") !== "Coffee") {
          return listResponse(offset, []);
        }
        return listResponse(
          offset,
          offset === 0 ? firstPage : [transaction("tx-extra")],
        );
      },
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("No transactions on 01 Dec 2026");

    fireEvent.change(screen.getByLabelText("Search transactions"), {
      target: { value: "Coffee" },
    });
    await waitFor(
      () => {
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-12-01&search=Coffee",
        );
      },
      { timeout: 2000 },
    );
    await screen.findAllByText("Merchant tx-19", undefined, {
      timeout: 2000,
    });

    await user.click(screen.getByRole("button", { name: "Load more" }));

    expect(await screen.findAllByText("Merchant tx-extra")).not.toHaveLength(0);
    expect(
      listRequests(calls)
        .map((call) => call.url)
        .filter(
          (url) => parseUrl(url).searchParams.get("search") === "Coffee",
        ),
    ).toEqual([
      "/transactions?limit=20&offset=0&date=2026-12-01&search=Coffee",
      "/transactions?limit=20&offset=20&date=2026-12-01&search=Coffee",
    ]);
    expect(
      screen.queryByRole("button", { name: "Load more" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the category lookup unfiltered during an active search", async () => {
    const { calls } = installFetch({
      listPage: (offset, params) =>
        listResponse(
          offset,
          params.get("search") ? [transaction("tx-1")] : [],
        ),
    });
    renderPage();
    await screen.findByText("No transactions on 01 Dec 2026");

    fireEvent.change(screen.getByLabelText("Search transactions"), {
      target: { value: "Merchant" },
    });
    await waitFor(
      () => {
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-12-01&search=Merchant",
        );
      },
      { timeout: 2000 },
    );

    await screen.findAllByText("Merchant tx-1");
    const row = rowsFor("Merchant tx-1")[0] as HTMLElement;
    expect(within(row).getByText("Food")).toBeVisible();
    expect(screen.queryByText("Uncategorized")).toBeNull();

    const categoryCalls = calls.filter((call) =>
      call.url.startsWith("/categories"),
    );
    expect(categoryCalls.length).toBeGreaterThan(0);
    for (const call of categoryCalls) {
      expect(call.url).toBe("/categories");
    }
  });

  it("shows the date-specific empty state instead of onboarding on first run", async () => {
    const { calls } = installFetch({ transactions: [] });
    const { router } = renderPage();

    const message = await screen.findByText("No transactions on 01 Dec 2026");
    expect(message).toBeVisible();
    expect(screen.queryByText("No transactions yet")).toBeNull();
    expect(
      screen.queryByText("Add your first transaction to see it here."),
    ).toBeNull();
    const emptyState = message.closest("div") as HTMLElement;
    expect(
      within(emptyState).queryByRole("button", { name: "Add transaction" }),
    ).toBeNull();
    expect(
      within(emptyState).getByRole("button", {
        name: "View all transactions",
      }),
    ).toBeVisible();
    expect(listRequests(calls).at(-1)?.url).toBe(
      "/transactions?limit=20&offset=0&date=2026-12-01",
    );

    fireEvent.click(
      within(emptyState).getByRole("button", {
        name: "View all transactions",
      }),
    );

    await waitFor(() => {
      expect(router.state.location.search).toEqual({ date: "" });
    });
    const onboarding = await screen.findByText("No transactions yet");
    expect(onboarding).toBeVisible();
    expect(
      screen.getByText("Add your first transaction to see it here."),
    ).toBeVisible();
    expect(listRequests(calls).at(-1)?.url).toBe(
      "/transactions?limit=20&offset=0",
    );
  });

  it("shows the no-match state and clears both filters", async () => {
    const { calls } = installFetch({ transactions: [] });
    renderPage();
    await screen.findByText("No transactions on 01 Dec 2026");

    fireEvent.change(screen.getByLabelText("Date"), {
      target: { value: "2026-11-15" },
    });
    await waitFor(() => {
      expect(listRequests(calls).at(-1)?.url).toBe(
        "/transactions?limit=20&offset=0&date=2026-11-15",
      );
    });

    fireEvent.change(screen.getByLabelText("Search transactions"), {
      target: { value: "zzz" },
    });
    expect(
      await screen.findByText("No transactions match", undefined, {
        timeout: 2000,
      }),
    ).toBeVisible();
    expect(screen.getByText("Try a different search or date.")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Date")).toHaveValue("");
      expect(screen.getByLabelText("Search transactions")).toHaveValue("");
      expect(listRequests(calls).at(-1)?.url).toBe(
        "/transactions?limit=20&offset=0",
      );
    });
    expect(
      await screen.findByText("No transactions yet", undefined, {
        timeout: 2000,
      }),
    ).toBeVisible();
    expect(screen.getByText("All dates")).toBeVisible();
  });

  it("shows the date-only empty state and reveals rows through the empty-state action", async () => {
    const { calls } = installFetch({
      listPage: (offset, params) =>
        listResponse(
          offset,
          params.get("date") ? [] : [transaction("tx-all")],
        ),
    });
    renderPage();

    const empty = await screen.findByText("No transactions on 01 Dec 2026");
    await waitFor(() => {
      expect(listRequests(calls).at(-1)?.url).toBe(
        "/transactions?limit=20&offset=0&date=2026-12-01",
      );
    });
    expect(
      screen.getByText("Try another date or view all transactions."),
    ).toBeVisible();
    expect(screen.queryByText("No transactions match")).toBeNull();
    expect(
      screen.queryByText("Add your first transaction to see it here."),
    ).toBeNull();

    fireEvent.click(
      within(empty.closest("div") as HTMLElement).getByRole("button", {
        name: "View all transactions",
      }),
    );

    expect(await screen.findAllByText("Merchant tx-all")).not.toHaveLength(0);
    await waitFor(() => {
      expect(listRequests(calls).at(-1)?.url).toBe(
        "/transactions?limit=20&offset=0",
      );
    });
  });
});

describe("TransactionsPage URL state", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(
      Date.parse("2026-11-30T17:30:00Z"),
    );
  });

  it("requests the exact filters from the initial URL", async () => {
    const { calls } = installFetch({
      listPage: (offset, params) =>
        listResponse(
          offset,
          params.get("date") === "2026-11-15" &&
            params.get("search") === "Coffee"
            ? [transaction("tx-url", { merchant: "Coffee Shop" })]
            : [],
        ),
    });
    renderPage("/transactions?date=2026-11-15&search=Coffee");

    await screen.findAllByText("Coffee Shop");
    expect(screen.getByLabelText("Date")).toHaveValue("2026-11-15");
    expect(screen.getByLabelText("Search transactions")).toHaveValue(
      "Coffee",
    );
    expect(listRequests(calls).map((call) => call.url)).toEqual([
      "/transactions?limit=20&offset=0&date=2026-11-15&search=Coffee",
    ]);
  });

  it("restores ascending order and keeps it on later pages", async () => {
    const now = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-11-30T17:30:00Z"));
    try {
      const firstPage = Array.from({ length: 20 }, (_, index) =>
        transaction(`tx-${index}`),
      );
      const { calls } = installFetch({
        pages: { 0: firstPage, 20: [transaction("tx-extra")] },
      });
      const user = userEvent.setup();
      renderPage("/transactions?order=asc");

      await screen.findAllByText("Merchant tx-0");
      expect(
        screen.getByRole("combobox", { name: "Date order" }),
      ).toHaveTextContent("Ascending (oldest first)");
      await user.click(screen.getByRole("button", { name: "Load more" }));
      await screen.findAllByText("Merchant tx-extra");

      expect(listRequests(calls).map((call) => call.url)).toEqual([
        "/transactions?limit=20&offset=0&date=2026-12-01&order=asc",
        "/transactions?limit=20&offset=20&date=2026-12-01&order=asc",
      ]);
    } finally {
      now.mockRestore();
    }
  });

  it("treats an explicit descending order as the default", async () => {
    const now = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-11-30T17:30:00Z"));
    try {
      const { calls } = installFetch({
        transactions: [transaction("tx-1")],
      });
      renderPage("/transactions?order=desc");

      await screen.findAllByText("Merchant tx-1");
      expect(
        screen.getByRole("combobox", { name: "Date order" }),
      ).toHaveTextContent("Descending (newest first)");
      expect(listRequests(calls).map((call) => call.url)).toEqual([
        "/transactions?limit=20&offset=0&date=2026-12-01",
      ]);
    } finally {
      now.mockRestore();
    }
  });

  it("drops a malformed date and restores the local default with replace", async () => {
    const { calls } = installFetch({ transactions: [transaction("tx-1")] });
    const { router } = renderPage("/transactions?date=2026-02-31&search=");

    await screen.findAllByText("Merchant tx-1");
    expect(screen.getByLabelText("Date")).toHaveValue("2026-12-01");
    await waitFor(() => {
      expect(router.state.location.search.date).toBeUndefined();
      expect(router.state.location.searchStr).not.toContain("date=");
    });
    expect(router.history.length).toBe(1);
    expect(listRequests(calls).map((call) => call.url)).toEqual([
      "/transactions?limit=20&offset=0&date=2026-12-01",
    ]);
  });

  it("writes the debounced search to the URL only after 300ms", async () => {
    installFetch({ transactions: [transaction("tx-1")] });
    const { router } = renderPage();
    await screen.findAllByText("Merchant tx-1");

    fireEvent.change(screen.getByLabelText("Search transactions"), {
      target: { value: "Coffee" },
    });
    expect(router.state.location.search.search).toBeUndefined();

    await waitFor(
      () => expect(router.state.location.search.search).toBe("Coffee"),
      { timeout: 2000 },
    );
    expect(router.history.length).toBe(2);
  });

  it("restores the input, URL, and rows on back and forward", async () => {
    const { calls } = installFetch({
      listPage: (offset, params) =>
        listResponse(
          offset,
          params.get("search") === "Coffee"
            ? [transaction("tx-search", { merchant: "Coffee Shop" })]
            : [transaction("tx-all")],
        ),
    });
    const { router } = renderPage();
    await screen.findAllByText("Merchant tx-all");

    fireEvent.change(screen.getByLabelText("Search transactions"), {
      target: { value: "Coffee" },
    });
    await screen.findAllByText("Coffee Shop", undefined, { timeout: 2000 });
    await waitFor(() =>
      expect(router.state.location.search.search).toBe("Coffee"),
    );

    await act(async () => {
      router.history.back();
    });
    await screen.findAllByText("Merchant tx-all");
    await waitFor(() =>
      expect(screen.getByLabelText("Search transactions")).toHaveValue(""),
    );
    expect(router.state.location.search.search).toBeUndefined();
    expect(listRequests(calls).at(-1)?.url).toBe(
      "/transactions?limit=20&offset=0&date=2026-12-01",
    );

    await act(async () => {
      router.history.forward();
    });
    await screen.findAllByText("Coffee Shop");
    await waitFor(() =>
      expect(screen.getByLabelText("Search transactions")).toHaveValue(
        "Coffee",
      ),
    );
    expect(listRequests(calls).at(-1)?.url).toBe(
      "/transactions?limit=20&offset=0&date=2026-12-01&search=Coffee",
    );
  });

  it("restores the draft and cancels a pending debounce on history navigation", async () => {
    const { calls } = installFetch({
      listPage: (offset, params) =>
        listResponse(
          offset,
          params.get("search") === "Coffee"
            ? [transaction("tx-search", { merchant: "Coffee Shop" })]
            : [transaction("tx-all")],
        ),
    });
    const { router } = renderPage();
    await screen.findAllByText("Merchant tx-all");

    fireEvent.change(screen.getByLabelText("Search transactions"), {
      target: { value: "Coffee" },
    });
    fireEvent.change(screen.getByLabelText("Date"), {
      target: { value: "2026-11-15" },
    });
    await waitFor(() => {
      expect(router.state.location.search.date).toBe("2026-11-15");
    });

    await act(async () => {
      router.history.back();
    });

    await waitFor(() => {
      expect(screen.getByLabelText("Search transactions")).toHaveValue("");
      expect(screen.getByLabelText("Date")).toHaveValue("2026-12-01");
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(router.state.location.search.search).toBeUndefined();
    expect(listRequests(calls).at(-1)?.url).toBe(
      "/transactions?limit=20&offset=0&date=2026-12-01",
    );
  });

  it("keeps the previous rows during a deferred fetch", async () => {
    const deferred = Promise.withResolvers<Response>();
    const { calls } = installFetch({
      listPage: (offset, params) => {
        if (params.get("search") !== "Coffee") {
          return listResponse(offset, [transaction("tx-1")]);
        }
        return deferred.promise;
      },
    });
    renderPage();
    await screen.findAllByText("Merchant tx-1");

    fireEvent.change(screen.getByLabelText("Search transactions"), {
      target: { value: "Coffee" },
    });
    await waitFor(
      () => {
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-12-01&search=Coffee",
        );
      },
      { timeout: 2000 },
    );

    expect(screen.getAllByText("Merchant tx-1").length).toBeGreaterThan(0);
    expect(screen.getByRole("status")).toHaveTextContent("Updating results…");
    expect(screen.queryByText("No transactions match")).toBeNull();
    expect(
      screen.getAllByText("Merchant tx-1")[0]?.closest("[aria-busy='true']"),
    ).not.toBeNull();

    await act(async () => {
      deferred.resolve(listResponse(0, []));
    });

    expect(await screen.findByText("No transactions match")).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("keeps empty copy hidden while a deferred search is pending", async () => {
    const deferred = Promise.withResolvers<Response>();
    const { calls } = installFetch({
      listPage: (offset, params) =>
        params.get("search") === "Coffee"
          ? deferred.promise
          : listResponse(offset, []),
    });
    renderPage();

    await screen.findByText("No transactions on 01 Dec 2026");
    fireEvent.change(screen.getByLabelText("Search transactions"), {
      target: { value: "Coffee" },
    });
    await waitFor(
      () => {
        expect(listRequests(calls).at(-1)?.url).toBe(
          "/transactions?limit=20&offset=0&date=2026-12-01&search=Coffee",
        );
      },
      { timeout: 2000 },
    );

    expect(screen.queryByText("No transactions on 01 Dec 2026")).toBeNull();
    expect(screen.queryByText("No transactions match")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Updating results…");
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();

    await act(async () => {
      deferred.resolve(listResponse(0, []));
    });

    expect(await screen.findByText("No transactions match")).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("marks same-key refetches busy without unmounting rows", async () => {
    const deferred = Promise.withResolvers<Response>();
    let deferRefetch = false;
    const { calls } = installFetch({
      listPage: (offset) =>
        deferRefetch
          ? deferred.promise
          : listResponse(offset, [transaction("tx-1")]),
    });
    const { queryClient } = renderPage();
    await screen.findAllByText("Merchant tx-1");
    const initialRequestCount = listRequests(calls).length;

    deferRefetch = true;
    act(() => {
      void queryClient.refetchQueries({ queryKey: ["transactions"] });
    });
    await waitFor(() => {
      expect(listRequests(calls).length).toBeGreaterThan(initialRequestCount);
    });

    expect(screen.getAllByText("Merchant tx-1").length).toBeGreaterThan(0);
    expect(screen.getByRole("status")).toHaveTextContent("Updating results…");
    expect(
      screen.getAllByText("Merchant tx-1")[0]?.closest("[aria-busy='true']"),
    ).not.toBeNull();

    await act(async () => {
      deferred.resolve(listResponse(0, [transaction("tx-1")]));
    });
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("keeps the previous rows and retries inline when a refetch fails", async () => {
    let fail = false;
    installFetch({
      listPage: (offset) =>
        fail
          ? jsonResponse(
              { code: 500, message: "Request failed", data: null },
              500,
            )
          : listResponse(offset, [transaction("tx-1")]),
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText("Merchant tx-1");

    fail = true;
    fireEvent.change(screen.getByLabelText("Date"), {
      target: { value: "2026-11-15" },
    });

    expect(
      await screen.findByText("Unable to update transactions"),
    ).toBeVisible();
    expect(screen.getAllByText("Merchant tx-1").length).toBeGreaterThan(0);
    expect(screen.queryByText("Unable to load transactions")).toBeNull();

    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(screen.queryByText("Unable to update transactions")).toBeNull(),
    );
    expect(screen.getAllByText("Merchant tx-1").length).toBeGreaterThan(0);
  });
});

describe("TransactionsPage list", () => {
  it("appends the next offset and hides Load more on a short page", async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) =>
      transaction(`tx-${index}`),
    );
    const secondPage = [transaction("tx-extra")];
    const { calls } = installFetch({ pages: { 0: firstPage, 20: secondPage } });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Merchant tx-0");
    await user.click(screen.getByRole("button", { name: "Load more" }));

    expect(await screen.findAllByText("Merchant tx-extra")).not.toHaveLength(0);
    const offsets = calls
      .filter(
        (call) => call.url.startsWith("/transactions") && call.method === "GET",
      )
      .map((call) => parseUrl(call.url).searchParams.get("offset"));
    expect(offsets).toEqual(["0", "20"]);
    expect(
      screen.queryByRole("button", { name: "Load more" }),
    ).not.toBeInTheDocument();
  });

  it("labels transfers as Uncategorized even with a legacy category", async () => {
    installFetch({
      transactions: [
        transaction("tx-transfer", {
          kind: "transfer",
          categoryId: "cat-food",
        }),
      ],
    });
    renderPage();

    await screen.findAllByText("Merchant tx-transfer");
    for (const row of rowsFor("Merchant tx-transfer")) {
      expect(within(row).getByText("Uncategorized")).toBeVisible();
      expect(within(row).queryByText("Food")).toBeNull();
    }
  });

  it("falls back to Uncategorized without blanking the list", async () => {
    installFetch({
      transactions: [transaction("tx-1")],
      categoriesFail: true,
    });
    renderPage();

    expect((await screen.findAllByText("Merchant tx-1")).length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByText("Uncategorized").length).toBeGreaterThan(0);
  });

  it("shows Retry when the initial page fails", async () => {
    let fail = true;
    installFetch({
      listPage: () =>
        fail
          ? jsonResponse(
              { code: 500, message: "Request failed", data: null },
              500,
            )
          : listResponse(0, [transaction("tx-1")]),
    });
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("Unable to load transactions")).toBeVisible();

    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect((await screen.findAllByText("Merchant tx-1")).length).toBeGreaterThan(
      0,
    );
  });

  it("shows Retry when the next page fails", async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) =>
      transaction(`tx-${index}`),
    );
    let fail = true;
    installFetch({
      listPage: (offset) => {
        if (offset === 0) return listResponse(0, firstPage);
        if (fail) {
          return jsonResponse(
            { code: 500, message: "Request failed", data: null },
            500,
          );
        }
        return listResponse(20, [transaction("tx-extra")]);
      },
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Merchant tx-0");
    await user.click(screen.getByRole("button", { name: "Load more" }));

    expect(
      await screen.findByText("Unable to load more transactions"),
    ).toBeVisible();

    expect(screen.queryByText("Unable to update transactions")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);

    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findAllByText("Merchant tx-extra")).not.toHaveLength(0);
  });

  it("colors income green and expense red while transfer stays neutral", async () => {
    installFetch({
      transactions: [
        transaction("tx-income", { kind: "income", categoryId: null }),
        transaction("tx-expense"),
        transaction("tx-transfer", { kind: "transfer", categoryId: null }),
      ],
    });
    renderPage();

    await screen.findAllByText("Merchant tx-income");
    const cases = [
      {
        merchant: "Merchant tx-income",
        amount: "+Rp 250.000",
        color: "text-income",
      },
      {
        merchant: "Merchant tx-expense",
        amount: "−Rp 250.000",
        color: "text-destructive",
      },
      {
        merchant: "Merchant tx-transfer",
        amount: "Rp 250.000",
        color: "text-foreground",
      },
    ];

    for (const { merchant, amount, color } of cases) {
      const rows = rowsFor(merchant);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(within(row).getByText(amount)).toHaveClass(color);
      }
    }
  });
});

describe("TransactionsPage actions", () => {
  it("shows Edit and Delete for manual income/expense and every Gmail row", async () => {
    installFetch({
      transactions: [
        transaction("tx-manual-expense"),
        transaction("tx-manual-income", { kind: "income" }),
        transaction("tx-manual-transfer", {
          kind: "transfer",
          categoryId: null,
        }),
        transaction("tx-gmail-expense", { origin: "gmail" }),
        transaction("tx-gmail-income", {
          origin: "gmail",
          kind: "income",
          categoryId: null,
        }),
        transaction("tx-gmail-transfer", {
          origin: "gmail",
          kind: "transfer",
          categoryId: null,
        }),
        transaction("tx-scheduled-income", {
          origin: "scheduled",
          kind: "income",
          categoryId: null,
        }),
        transaction("tx-scheduled-transfer", {
          origin: "scheduled",
          kind: "transfer",
          categoryId: null,
        }),
      ],
    });
    renderPage();

    await screen.findAllByText("Merchant tx-manual-expense");

    for (const merchant of [
      "Merchant tx-manual-expense",
      "Merchant tx-manual-income",
      "Merchant tx-gmail-expense",
      "Merchant tx-gmail-income",
      "Merchant tx-gmail-transfer",
    ]) {
      const rows = rowsFor(merchant);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        const editButton = within(row).getByRole("button", {
          name: `Edit ${merchant}`,
        });
        const deleteButton = within(row).getByRole("button", {
          name: `Delete ${merchant}`,
        });
        expect(editButton).toBeVisible();
        expect(editButton).toHaveAttribute("data-variant", "ghost");
        expect(editButton).toHaveClass("size-11", "md:size-8");
        expect(editButton.querySelectorAll("svg")).toHaveLength(1);
        expect(editButton.textContent).toBe("");
        expect(deleteButton).toBeVisible();
        expect(deleteButton).toHaveAttribute("data-variant", "ghost");
        expect(deleteButton).toHaveClass("size-11", "md:size-8", "text-negative");
        expect(deleteButton.querySelectorAll("svg")).toHaveLength(1);
        expect(deleteButton.textContent).toBe("");
      }
    }

    for (const merchant of [
      "Merchant tx-manual-transfer",
      "Merchant tx-scheduled-transfer",
    ]) {
      const rows = rowsFor(merchant);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(
          within(row).queryByRole("button", { name: `Edit ${merchant}` }),
        ).toBeNull();
        expect(
          within(row).queryByRole("button", { name: `Delete ${merchant}` }),
        ).toBeNull();
      }
    }
  });

  it("shows Edit but not Delete for scheduled income", async () => {
    installFetch({
      transactions: [
        transaction("tx-scheduled-income", {
          origin: "scheduled",
          kind: "income",
          categoryId: null,
        }),
      ],
    });
    renderPage();

    await screen.findAllByText("Merchant tx-scheduled-income");
    for (const row of rowsFor("Merchant tx-scheduled-income")) {
      expect(
        within(row).getByRole("button", {
          name: "Edit Merchant tx-scheduled-income",
        }),
      ).toHaveAttribute("data-variant", "ghost");
      expect(
        within(row).queryByRole("button", {
          name: "Delete Merchant tx-scheduled-income",
        }),
      ).toBeNull();
    }
  });

  it("sends only the changed amount on edit and never sends currency", async () => {
    const { calls } = installFetch({
      transactions: [transaction("tx-1")],
      updateResponse: () =>
        jsonResponse({
          code: 200,
          message: "Updated",
          data: {
            transaction: transaction("tx-1", { amount: 300000 }),
          },
        }),
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Merchant tx-1");
    await user.click(screen.getAllByRole("button", { name: /^Edit / })[0] as HTMLElement);

    expect(
      await screen.findByRole("dialog", { name: "Edit expense" }),
    ).toBeVisible();
    expect(screen.getByText("Update money spent.")).toBeVisible();
    expect(screen.getByLabelText("Expense amount")).toHaveValue("250000");
    expect(screen.getByLabelText("Merchant")).toHaveValue("Merchant tx-1");
    expect(screen.getByLabelText("Date and time")).toHaveValue(
      "2026-12-27T09:30",
    );
    await waitFor(() => {
      expect(
        screen.getByRole("combobox", { name: "Expense category" }),
      ).toHaveTextContent("Food");
    });

    await user.clear(screen.getByLabelText("Expense amount"));
    await user.type(screen.getByLabelText("Expense amount"), "300000");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      (await screen.findAllByText("Transaction updated")).length,
    ).toBeGreaterThan(0);
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Edit expense" }),
      ).not.toBeInTheDocument(),
    );

    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.url).toBe("/transactions/tx-1");
    expect(patch?.body).toEqual({ amount: 300000 });
  });

  it("saves a no-op edit as amount-only and keeps postedAt seconds", async () => {
    const { calls } = installFetch({
      transactions: [
        transaction("tx-1", { postedAt: "2026-12-27T02:30:45Z" }),
      ],
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Merchant tx-1");
    await user.click(
      screen.getAllByRole("button", { name: /^Edit / })[0] as HTMLElement,
    );

    await screen.findByRole("dialog", { name: "Edit expense" });
    expect(screen.getByLabelText("Date and time")).toHaveValue(
      "2026-12-27T09:30",
    );

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      (await screen.findAllByText("Transaction updated")).length,
    ).toBeGreaterThan(0);
    await waitFor(() => {
      const patch = calls.find((call) => call.method === "PATCH");
      expect(patch?.body).toEqual({ amount: 250000 });
    });
  });

  it("keeps an unchanged category when the category list fails", async () => {
    const { calls } = installFetch({
      transactions: [transaction("tx-1")],
      categoriesFail: true,
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Merchant tx-1");
    await user.click(screen.getAllByRole("button", { name: /^Edit / })[0] as HTMLElement);
    await screen.findByRole("dialog", { name: "Edit expense" });

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(calls.some((call) => call.method === "PATCH")).toBe(true),
    );
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({ amount: 250000 });
  });

  it("sends a changed merchant with only the changed fields", async () => {
    const { calls } = installFetch({
      transactions: [transaction("tx-1")],
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Merchant tx-1");
    await user.click(
      screen.getAllByRole("button", { name: /^Edit / })[0] as HTMLElement,
    );
    await screen.findByRole("dialog", { name: "Edit expense" });

    await user.clear(screen.getByLabelText("Merchant"));
    await user.type(screen.getByLabelText("Merchant"), "Renamed merchant");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(calls.some((call) => call.method === "PATCH")).toBe(true),
    );
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({
      amount: 250000,
      merchant: "Renamed merchant",
    });
  });

  it("clears a stale Gmail category when kind changes and categories fail", async () => {
    const { calls } = installFetch({
      transactions: [transaction("tx-gmail", { origin: "gmail" })],
      categoriesFail: true,
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Merchant tx-gmail");
    await user.click(
      screen.getAllByRole("button", { name: /^Edit / })[0] as HTMLElement,
    );
    await screen.findByRole("dialog", { name: "Edit expense" });

    await user.click(screen.getByRole("radio", { name: "Income" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(calls.some((call) => call.method === "PATCH")).toBe(true),
    );
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({
      amount: 250000,
      kind: "income",
      categoryId: null,
    });
  });

  it("deletes only the targeted Gmail row and invalidates finance queries", async () => {
    let rows: Record<string, unknown>[] = [
      transaction("tx-gmail-expense", { origin: "gmail" }),
      transaction("tx-gmail-transfer", {
        origin: "gmail",
        kind: "transfer",
        categoryId: null,
      }),
    ];
    const { calls } = installFetch({
      listPage: (offset) => listResponse(offset, rows),
      deleteResponse: () => {
        rows = rows.filter((row) => row.id !== "tx-gmail-expense");
        return jsonResponse({ code: 200, message: "Deleted", data: null });
      },
    });
    const user = userEvent.setup();
    const { queryClient } = renderPage();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await screen.findAllByText("Merchant tx-gmail-expense");
    await user.click(
      screen.getAllByRole("button", { name: /^Delete / })[0] as HTMLElement,
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Delete transaction",
    });
    expect(
      within(dialog).getByText(
        "Remove Merchant tx-gmail-expense (Rp 250.000) from your transaction list. Later Gmail syncs will not restore this row.",
      ),
    ).toBeVisible();
    expect(
      calls.some((call) => call.method === "DELETE"),
    ).toBe(false);

    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(
      (await screen.findAllByText("Transaction deleted")).length,
    ).toBeGreaterThan(0);
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Delete transaction" }),
      ).not.toBeInTheDocument(),
    );

    expect(
      calls.filter((call) => call.method === "DELETE").map((call) => call.url),
    ).toEqual(["/transactions/tx-gmail-expense"]);
    expect(
      (await screen.findAllByText("Merchant tx-gmail-transfer")).length,
    ).toBeGreaterThan(0);
    await waitFor(() =>
      expect(screen.queryByText("Merchant tx-gmail-expense")).toBeNull(),
    );
    expect(invalidate).toHaveBeenCalledTimes(4);

    const keys = invalidate.mock.calls.map((call) =>
      JSON.stringify(call[0]?.queryKey),
    );
    expect(keys).toEqual(
      expect.arrayContaining([
        JSON.stringify(["transactions"]),
        JSON.stringify(["balances"]),
        JSON.stringify(["cashflow"]),
        JSON.stringify(["reports"]),
      ]),
    );
  });

  it("deletes a manual row after confirmation and invalidates finance queries", async () => {
    const { calls } = installFetch({ transactions: [transaction("tx-1")] });
    const user = userEvent.setup();
    const { queryClient } = renderPage();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await screen.findAllByText("Merchant tx-1");
    await user.click(screen.getAllByRole("button", { name: /^Delete / })[0] as HTMLElement);

    const dialog = await screen.findByRole("dialog", {
      name: "Delete transaction",
    });
    expect(
      calls.some((call) => call.method === "DELETE"),
    ).toBe(false);

    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(
      (await screen.findAllByText("Transaction deleted")).length,
    ).toBeGreaterThan(0);
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Delete transaction" }),
      ).not.toBeInTheDocument(),
    );

    const deletion = calls.find((call) => call.method === "DELETE");
    expect(deletion?.url).toBe("/transactions/tx-1");
    expect(invalidate).toHaveBeenCalledTimes(4);

    const keys = invalidate.mock.calls.map((call) =>
      JSON.stringify(call[0]?.queryKey),
    );
    expect(keys).toEqual(
      expect.arrayContaining([
        JSON.stringify(["transactions"]),
        JSON.stringify(["balances"]),
        JSON.stringify(["cashflow"]),
        JSON.stringify(["reports"]),
      ]),
    );
  });

  it("keeps a Gmail row and shows the delete error inline on failure", async () => {
    const { calls } = installFetch({
      transactions: [transaction("tx-gmail", { origin: "gmail" })],
      deleteResponse: () =>
        jsonResponse(
          { code: 500, message: "Delete failed", data: null },
          500,
        ),
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Merchant tx-gmail");
    await user.click(
      screen.getAllByRole("button", { name: /^Delete / })[0] as HTMLElement,
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Delete transaction",
    });
    expect(
      within(dialog).getByText(
        "Remove Merchant tx-gmail (Rp 250.000) from your transaction list. Later Gmail syncs will not restore this row.",
      ),
    ).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Delete failed",
    );
    expect(
      screen.getByRole("dialog", { name: "Delete transaction" }),
    ).toBeVisible();
    expect(screen.getAllByText("Merchant tx-gmail").length).toBeGreaterThan(0);
    expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
  });

  it("builds deletion copy from the target row only", async () => {
    installFetch({
      transactions: [
        transaction("tx-manual"),
        transaction("tx-gmail", { origin: "gmail" }),
      ],
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Merchant tx-manual");
    await user.click(
      screen.getAllByRole("button", { name: /^Delete / })[0] as HTMLElement,
    );
    let dialog = await screen.findByRole("dialog", {
      name: "Delete transaction",
    });
    expect(
      within(dialog).getByText(
        "Remove Merchant tx-manual (Rp 250.000) from your transaction list.",
      ),
    ).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Delete transaction" }),
      ).not.toBeInTheDocument(),
    );

    await user.click(
      within(rowsFor("Merchant tx-gmail")[0] as HTMLElement).getByRole(
        "button",
        { name: "Delete Merchant tx-gmail" },
      ),
    );
    dialog = await screen.findByRole("dialog", {
      name: "Delete transaction",
    });
    expect(
      within(dialog).getByText(
        "Remove Merchant tx-gmail (Rp 250.000) from your transaction list. Later Gmail syncs will not restore this row.",
      ),
    ).toBeVisible();
  });

  it("shows Gmail transfer defaults and hides the category field", async () => {
    installFetch({
      transactions: [
        transaction("tx-gmail-transfer", {
          origin: "gmail",
          kind: "transfer",
          categoryId: null,
        }),
      ],
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Merchant tx-gmail-transfer");
    await user.click(
      screen.getAllByRole("button", { name: /^Edit / })[0] as HTMLElement,
    );

    expect(
      await screen.findByRole("dialog", { name: "Edit transfer" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        /Update transferred funds\. Later Gmail syncs will not overwrite this row\./,
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Transfer amount")).toHaveValue("250000");
    expect(screen.queryByRole("combobox", { name: /category/i })).toBeNull();
    expect(screen.getByLabelText("Merchant")).toHaveValue(
      "Merchant tx-gmail-transfer",
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeVisible();
  });

  it("renders non-IDR amountFormatted and previews the row currency", async () => {
    const { calls } = installFetch({
      transactions: [
        transaction("tx-eur", {
          origin: "gmail",
          currency: "EUR",
          amount: 12,
          amountFormatted: "€12",
          merchant: "Merchant tx-eur",
        }),
      ],
    });
    const user = userEvent.setup();
    renderPage();

    expect((await screen.findAllByText("−€12")).length).toBeGreaterThan(0);
    await user.click(
      screen.getAllByRole("button", { name: /^Edit / })[0] as HTMLElement,
    );

    await screen.findByRole("dialog", { name: "Edit expense" });
    expect(screen.getByLabelText("Expense amount")).toHaveValue("12");
    expect(screen.getByText("Preview: €12")).toBeVisible();
    expect(screen.queryByText("Whole rupiah only.")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(calls.some((call) => call.method === "PATCH")).toBe(true),
    );
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({ amount: 12 });
  });

  it("preserves a Gmail income merchant across a kind round trip", async () => {
    const { calls } = installFetch({
      transactions: [
        transaction("tx-gmail-income", {
          origin: "gmail",
          kind: "income",
          categoryId: null,
          merchant: "Existing Gmail merchant",
        }),
      ],
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Existing Gmail merchant");
    await user.click(
      screen.getAllByRole("button", { name: /^Edit / })[0] as HTMLElement,
    );
    await screen.findByRole("dialog", { name: "Edit income" });

    await user.click(screen.getByRole("radio", { name: "Expense" }));
    expect(screen.getByLabelText("Merchant")).toHaveValue(
      "Existing Gmail merchant",
    );
    await user.click(screen.getByRole("radio", { name: "Income" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(calls.some((call) => call.method === "PATCH")).toBe(true),
    );
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({ amount: 250000 });
  });

  it("preserves an unavailable Gmail category on save", async () => {
    const { calls } = installFetch({
      transactions: [
        transaction("tx-gmail", {
          origin: "gmail",
          categoryId: "cat-archived",
        }),
      ],
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Merchant tx-gmail");
    await user.click(
      screen.getAllByRole("button", { name: /^Edit / })[0] as HTMLElement,
    );
    await screen.findByRole("dialog", { name: "Edit expense" });

    expect(
      screen.getByRole("combobox", { name: "Expense category" }),
    ).toHaveTextContent("Unavailable category");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(calls.some((call) => call.method === "PATCH")).toBe(true),
    );
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({ amount: 250000 });
  });

  const KIND_TRANSITIONS = [
    {
      from: "income",
      to: "expense",
      categoryId: null,
      expected: { amount: 250000, kind: "expense" },
    },
    {
      from: "income",
      to: "transfer",
      categoryId: null,
      expected: { amount: 250000, kind: "transfer" },
    },
    {
      from: "expense",
      to: "income",
      categoryId: "cat-food",
      expected: { amount: 250000, kind: "income", categoryId: null },
    },
    {
      from: "expense",
      to: "transfer",
      categoryId: "cat-food",
      expected: { amount: 250000, kind: "transfer", categoryId: null },
    },
    {
      from: "transfer",
      to: "income",
      categoryId: null,
      expected: { amount: 250000, kind: "income" },
    },
    {
      from: "transfer",
      to: "expense",
      categoryId: null,
      expected: { amount: 250000, kind: "expense" },
    },
  ] as const;

  it.each(KIND_TRANSITIONS)(
    "patches Gmail $from to $to with only changed fields",
    async ({ from, to, categoryId, expected }) => {
      const { calls } = installFetch({
        transactions: [
          transaction("tx-gmail", {
            origin: "gmail",
            kind: from,
            categoryId,
          }),
        ],
      });
      const user = userEvent.setup();
      renderPage();

      await screen.findAllByText("Merchant tx-gmail");
      await user.click(
        screen.getAllByRole("button", { name: /^Edit / })[0] as HTMLElement,
      );
      await screen.findByRole("dialog", { name: `Edit ${from}` });

      await user.click(
        screen.getByRole("radio", { name: KIND_LABELS[to] }),
      );
      await user.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() =>
        expect(calls.some((call) => call.method === "PATCH")).toBe(true),
      );
      const patch = calls.find((call) => call.method === "PATCH");
      expect(patch?.body).toEqual(expected);
    },
  );

  it("returns focus to Delete after cancel and Escape", async () => {
    const { calls } = installFetch({
      transactions: [transaction("tx-1")],
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText("Merchant tx-1");
    const deleteButton = screen.getAllByRole("button", {
      name: /^Delete /,
    })[0] as HTMLElement;

    await user.click(deleteButton);
    const dialog = await screen.findByRole("dialog", {
      name: "Delete transaction",
    });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Delete transaction" }),
      ).not.toBeInTheDocument(),
    );
    expect(deleteButton).toHaveFocus();

    await user.click(deleteButton);
    await screen.findByRole("dialog", { name: "Delete transaction" });
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Delete transaction" }),
      ).not.toBeInTheDocument(),
    );
    expect(deleteButton).toHaveFocus();
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  });
});
