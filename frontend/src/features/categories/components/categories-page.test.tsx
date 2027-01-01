import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { validateCategoriesSearch } from "@/app/filter-search";
import { AppToaster } from "@/components/shared/app-toaster";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { mockMatchMedia } from "@/test/match-media";
import type { MerchantRule } from "../api";
import CategoriesPage from "./categories-page";

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: vi.fn() },
  Toaster: () => null,
}));

beforeEach(() => {
  toastSuccess.mockClear();
});

const CATEGORIES = [
  {
    id: "cat-food",
    name: "Food",
    kind: "expense",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  },
  {
    id: "cat-salary",
    name: "Salary",
    kind: "income",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function categoriesResponse(): Response {
  return jsonResponse({
    code: 200,
    message: "OK",
    data: { categories: CATEGORIES },
  });
}

function salaryOnlyResponse(): Response {
  return jsonResponse({
    code: 200,
    message: "OK",
    data: { categories: [CATEGORIES[1]] },
  });
}

function emptyResponse(): Response {
  return jsonResponse({
    code: 200,
    message: "OK",
    data: { categories: [] },
  });
}

function searchOf(url: string): string | null {
  return new URL(url, "http://localhost").searchParams.get("search");
}

function merchantRule(id: string, merchant: string): MerchantRule {
  return {
    id,
    categoryId: "cat-food",
    merchant,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  };
}

type FetchHandler = (
  url: string,
  init: RequestInit,
) => Response | Promise<Response>;

function stubFetch(
  handler: FetchHandler,
  rulesByCategory: Record<string, MerchantRule[]> = {},
): Mock {
  const fetchMock = vi.fn(
    (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const requestInit = init ?? {};
      const match = /^\/categories\/([^/]+)\/merchant-rules$/.exec(url);
      const categoryId = match?.[1];
      if (categoryId && (requestInit.method ?? "GET") === "GET") {
        return Promise.resolve(
          jsonResponse({
            code: 200,
            message: "Merchant rules",
            data: { merchantRules: rulesByCategory[categoryId] ?? [] },
          }),
        );
      }
      return Promise.resolve(handler(url, requestInit));
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function makeRouter(initialEntry: string) {
  const rootRoute = createRootRoute({ component: Outlet });
  const authenticatedRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "authenticated",
    component: Outlet,
  });
  const categoriesRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: "/categories",
    validateSearch: validateCategoriesSearch,
    component: CategoriesPage,
  });
  return createRouter({
    routeTree: rootRoute.addChildren([
      authenticatedRoute.addChildren([categoriesRoute]),
    ]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
}

function renderPage(initialEntry = "/categories") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const router = makeRouter(initialEntry);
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

function categoryRow(name: string): HTMLElement {
  const row = screen.getByRole("cell", { name }).closest("tr");
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

function requestedUrls(fetchMock: Mock): string[] {
  return fetchMock.mock.calls.map(([input]) => String(input));
}

function listRequests(fetchMock: Mock): string[] {
  return requestedUrls(fetchMock).filter(
    (url) => !url.includes("/merchant-rules"),
  );
}

describe("CategoriesPage", () => {
  beforeEach(() => {
    mockMatchMedia(true);
  });

  it("renders rule pills and keeps Add rules in Actions", async () => {
    stubFetch(() => categoriesResponse(), {
      "cat-food": [
        merchantRule("rule-naspad", "Naspad Suhat"),
        merchantRule("rule-warung", "Warung A"),
      ],
    });
    renderPage();

    const table = await screen.findByRole("table", { name: "Categories" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Category", "Kind", "Rules", "Actions"]);
    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(
      screen.queryByRole("heading", { name: "Income", level: 2 }),
    ).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "Expense", level: 2 }),
    ).toBeNull();

    const food = within(categoryRow("Food"));
    const salary = within(categoryRow("Salary"));
    const foodCells = food.getAllByRole("cell");
    const salaryCells = salary.getAllByRole("cell");
    expect(food.getByText("Expense")).toBeVisible();
    expect(salary.getByText("Income")).toBeVisible();
    expect(
      await within(foodCells[2]).findByText("Naspad Suhat"),
    ).toBeVisible();
    expect(within(foodCells[2]).getByText("Warung A")).toBeVisible();
    expect(within(foodCells[2]).queryByRole("button")).toBeNull();
    expect(
      within(foodCells[3]).getByRole("button", {
        name: "Manage rules (2) for Food",
      }),
    ).toBeVisible();
    expect(within(salaryCells[2]).getByText("N/A")).toBeVisible();
    expect(
      salary.queryByRole("button", { name: "Manage rules for Salary" }),
    ).toBeNull();

    const editButton = within(foodCells[3]).getByRole("button", {
      name: "Edit Food",
    });
    const deleteButton = within(foodCells[3]).getByRole("button", {
      name: "Delete Food",
    });
    expect(editButton).toBeVisible();
    expect(editButton).toHaveAttribute("data-variant", "ghost");
    expect(editButton).toHaveAttribute("title", "Edit Food");
    expect(editButton.querySelector("svg")).not.toBeNull();
    expect(deleteButton).toBeVisible();
    expect(deleteButton).toHaveAttribute("data-variant", "ghost");
    expect(deleteButton).toHaveClass("text-negative");
    expect(deleteButton).toHaveAttribute("title", "Delete Food");
    expect(deleteButton.querySelector("svg")).not.toBeNull();
  });

  it("does not collapse exactly three rules", async () => {
    stubFetch(() => categoriesResponse(), {
      "cat-food": Array.from({ length: 3 }, (_, index) =>
        merchantRule(`rule-${index + 1}`, `Merchant ${index + 1}`),
      ),
    });
    renderPage();

    await screen.findByRole("table", { name: "Categories" });
    const food = within(categoryRow("Food"));
    expect(await food.findByText("Merchant 1")).toBeVisible();
    const rulesCell = food.getAllByRole("cell")[2];
    expect(within(rulesCell).getByText("Merchant 3")).toBeVisible();
    expect(within(rulesCell).queryByRole("button")).toBeNull();
  });

  it("collapses rules above three and toggles the hidden rules", async () => {
    stubFetch(() => categoriesResponse(), {
      "cat-food": Array.from({ length: 4 }, (_, index) =>
        merchantRule(`rule-${index + 1}`, `Merchant ${index + 1}`),
      ),
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("table", { name: "Categories" });
    const food = within(categoryRow("Food"));
    expect(await food.findByText("Merchant 1")).toBeVisible();
    const rulesCell = food.getAllByRole("cell")[2];
    expect(within(rulesCell).getByText("Merchant 3")).toBeVisible();
    expect(within(rulesCell).queryByText("Merchant 4")).toBeNull();

    const expand = within(rulesCell).getByRole("button", {
      name: "Show 1 more rules for Food",
    });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(expand).toHaveTextContent("+1 more");
    await user.click(expand);

    expect(within(rulesCell).getByText("Merchant 4")).toBeVisible();
    const collapse = within(rulesCell).getByRole("button", {
      name: "Collapse rules for Food",
    });
    expect(collapse).toHaveAttribute("aria-expanded", "true");
    expect(collapse).toHaveTextContent("Show less");
    await user.click(collapse);

    expect(within(rulesCell).queryByText("Merchant 4")).toBeNull();
    expect(
      within(rulesCell).getByRole("button", {
        name: "Show 1 more rules for Food",
      }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("retries a failed list", async () => {
    let failing = true;
    stubFetch(() => {
      if (failing) {
        return jsonResponse({ code: 500, message: "Broken", data: null }, 500);
      }
      return categoriesResponse();
    });
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("Unable to load categories")).toBeVisible();
    expect(screen.queryByText("Updating results…")).toBeNull();

    failing = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByRole("table", { name: "Categories" }),
    ).toBeVisible();
    expect(screen.getByRole("cell", { name: "Food" })).toBeVisible();
  });

  it("opens the create form from the single empty state", async () => {
    stubFetch(() => emptyResponse());
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("No categories yet")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Add first category" }),
    );

    expect(
      await screen.findByRole("dialog", { name: "Add category" }),
    ).toBeVisible();
    expect(screen.getByRole("radio", { name: "Expense" })).toBeChecked();
    expect(screen.getByLabelText("Merchant rules")).toBeVisible();
  });

  it("opens merchant rules from Add rules in Actions", async () => {
    stubFetch(() => categoriesResponse());
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("No rules")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Add rules for Food" }),
    );

    expect(
      await screen.findByRole("dialog", { name: "Merchant rules" }),
    ).toBeVisible();
    expect(await screen.findByText("No merchant rules yet")).toBeVisible();
  });

  it("deletes after confirmation and invalidates dependents", async () => {
    const fetchMock = stubFetch((url, init) => {
      if (url === "/categories/cat-food") {
        expect(init.method).toBe("DELETE");
        return jsonResponse({ code: 200, message: "Deleted", data: null });
      }
      return categoriesResponse();
    });
    const user = userEvent.setup();
    const { queryClient } = renderPage();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await user.click(
      await screen.findByRole("button", { name: "Delete Food" }),
    );

    expect(
      await screen.findByRole("dialog", { name: "Delete category" }),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Category deleted"),
    );
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          input === "/categories/cat-food" &&
          (init as RequestInit | undefined)?.method === "DELETE",
      ),
    ).toBe(true);
    expect(
      invalidate.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey)),
    ).toEqual(
      expect.arrayContaining([
        JSON.stringify(["categories"]),
        JSON.stringify(["transactions"]),
        JSON.stringify(["reports"]),
        JSON.stringify(["income-schedules"]),
      ]),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Delete category" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("keeps the delete dialog open when a category is in use", async () => {
    stubFetch((url) => {
      if (url === "/categories/cat-food") {
        return jsonResponse(
          {
            code: 400,
            message: "Category is used by transactions",
            data: { reason: "category_in_use", issues: [] },
          },
          400,
        );
      }
      return categoriesResponse();
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: "Delete Food" }),
    );
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(
      await screen.findByText("Category is used by transactions"),
    ).toBeVisible();
    expect(
      screen.getByRole("dialog", { name: "Delete category" }),
    ).toBeVisible();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("starts from the search in the URL and requests it once", async () => {
    const fetchMock = stubFetch((url) =>
      searchOf(url) === "Salary" ? salaryOnlyResponse() : categoriesResponse(),
    );
    renderPage("/categories?search=Salary");

    expect(await screen.findByRole("cell", { name: "Salary" })).toBeVisible();
    expect(screen.getByLabelText("Filter categories")).toHaveValue("Salary");
    expect(screen.queryByText("Updating results…")).toBeNull();
    expect(listRequests(fetchMock)).toEqual(["/categories?search=Salary"]);
  });

  it("normalizes a long search param before requesting", async () => {
    const longSearch = "a".repeat(120);
    const fetchMock = stubFetch(() => emptyResponse());
    renderPage(`/categories?search=${longSearch}`);

    expect(
      await screen.findByText("No categories match", undefined, {
        timeout: 2000,
      }),
    ).toBeVisible();
    const input = screen.getByLabelText("Filter categories");
    expect(input).toHaveValue("a".repeat(100));
    expect(listRequests(fetchMock)).toEqual([
      `/categories?search=${"a".repeat(100)}`,
    ]);
  });

  it("treats an empty search param as no search", async () => {
    const fetchMock = stubFetch(() => categoriesResponse());
    renderPage("/categories?search=");

    expect(await screen.findByRole("table", { name: "Categories" })).toBeVisible();
    expect(screen.getByLabelText("Filter categories")).toHaveValue("");
    expect(listRequests(fetchMock)).toEqual(["/categories"]);
  });

  it("debounces trimmed search writes to the URL", async () => {
    const fetchMock = stubFetch((url) =>
      searchOf(url) === "Salary" ? salaryOnlyResponse() : categoriesResponse(),
    );
    const user = userEvent.setup();
    const { router } = renderPage();

    await screen.findByRole("table", { name: "Categories" });
    await user.type(screen.getByLabelText("Filter categories"), "  Salary  ");

    expect(listRequests(fetchMock)).toEqual(["/categories"]);
    expect(router.state.location.href).toBe("/categories");

    await waitFor(
      () => {
        expect(listRequests(fetchMock)).toContain("/categories?search=Salary");
      },
      { timeout: 2000 },
    );
    await waitFor(() => {
      expect(router.state.location.href).toBe("/categories?search=Salary");
    });
    expect(screen.getByLabelText("Filter categories")).toHaveValue(
      "  Salary  ",
    );
    expect(screen.queryByRole("cell", { name: "Food" })).toBeNull();
    expect(screen.getByRole("cell", { name: "Salary" })).toBeVisible();
  });

  it("keeps previous rows mounted while search is pending", async () => {
    const fetchMock = stubFetch((url) =>
      searchOf(url) === "zzz" ? emptyResponse() : categoriesResponse(),
    );
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("table", { name: "Categories" });
    await user.type(screen.getByLabelText("Filter categories"), "zzz");

    expect(screen.getByRole("table", { name: "Categories" })).toBeVisible();
    expect(screen.getByText("Updating results…")).toBeVisible();
    expect(screen.getByRole("cell", { name: "Food" })).toBeVisible();
    expect(screen.queryByText("No categories match")).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(listRequests(fetchMock)).toEqual(["/categories"]);

    expect(
      await screen.findByText("No categories match", undefined, {
        timeout: 2000,
      }),
    ).toBeVisible();
    expect(screen.queryByRole("table", { name: "Categories" })).toBeNull();
    expect(listRequests(fetchMock)).toContain("/categories?search=zzz");
  });

  it("restores the draft from the URL on back and forward", async () => {
    stubFetch((url) =>
      searchOf(url) === "Food" ? categoriesResponse() : salaryOnlyResponse(),
    );
    const user = userEvent.setup();
    const { router } = renderPage("/categories?search=Salary");

    await screen.findByRole("table", { name: "Categories" });
    const input = screen.getByLabelText("Filter categories");
    expect(input).toHaveValue("Salary");
    expect(screen.queryByRole("cell", { name: "Food" })).toBeNull();

    await user.clear(input);
    await user.type(input, "Food");
    await waitFor(
      () => {
        expect(router.state.location.href).toBe("/categories?search=Food");
      },
      { timeout: 2000 },
    );
    expect(input).toHaveValue("Food");

    await act(async () => {
      router.history.back();
    });
    await waitFor(() => {
      expect(router.state.location.href).toBe("/categories?search=Salary");
    });
    await waitFor(() => {
      expect(input).toHaveValue("Salary");
    });
    expect(await screen.findByRole("cell", { name: "Salary" })).toBeVisible();

    await act(async () => {
      router.history.forward();
    });
    await waitFor(() => {
      expect(router.state.location.href).toBe("/categories?search=Food");
    });
    await waitFor(() => {
      expect(input).toHaveValue("Food");
    });
    expect(screen.getByRole("cell", { name: "Food" })).toBeVisible();
  });

  it("keeps rows on a failed refetch and retries inline", async () => {
    let failing = false;
    stubFetch((url) => {
      if (failing && searchOf(url) === "Food") {
        return jsonResponse({ code: 500, message: "Broken", data: null }, 500);
      }
      return categoriesResponse();
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("table", { name: "Categories" });
    failing = true;
    await user.type(screen.getByLabelText("Filter categories"), "Food");

    expect(
      await screen.findByText("Unable to update categories", undefined, {
        timeout: 2000,
      }),
    ).toBeVisible();
    expect(screen.getByRole("cell", { name: "Salary" })).toBeVisible();
    expect(screen.queryByText("Unable to load categories")).toBeNull();

    failing = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.queryByText("Unable to update categories")).toBeNull();
    });
    expect(screen.getByRole("cell", { name: "Food" })).toBeVisible();
  });

  it.each<[string, string, string]>([
    ["ampersand", "a&b", "/categories?search=a%26b"],
    ["hash", "a#b", "/categories?search=a%23b"],
    ["percent", "a%b", "/categories?search=a%25b"],
    ["plus", "a+b", "/categories?search=a%2Bb"],
  ])("encodes %s in the search query", async (_label, term, url) => {
    const fetchMock = stubFetch(() => categoriesResponse());
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("table", { name: "Categories" });
    await user.type(screen.getByLabelText("Filter categories"), term);

    await waitFor(
      () => {
        expect(listRequests(fetchMock)).toContain(url);
      },
      { timeout: 2000 },
    );
  });

  it("omits blank search from the request", async () => {
    const fetchMock = stubFetch(() => categoriesResponse());
    const user = userEvent.setup();
    const { router } = renderPage();

    await screen.findByRole("table", { name: "Categories" });
    const input = screen.getByLabelText("Filter categories");
    await user.type(input, "Food");
    await waitFor(
      () => {
        expect(listRequests(fetchMock)).toContain("/categories?search=Food");
      },
      { timeout: 2000 },
    );

    await user.clear(input);
    await user.type(input, "   ");
    await waitFor(() => {
      expect(router.state.location.href).toBe("/categories");
    });
    await waitFor(() => {
      expect(screen.queryByText("Updating results…")).toBeNull();
    });

    expect(
      listRequests(fetchMock).filter((url) =>
        url.startsWith("/categories?search="),
      ),
    ).toEqual(["/categories?search=Food"]);
  });

  it("shows the no-match state and clears the search", async () => {
    const fetchMock = stubFetch((url) =>
      searchOf(url) === "zzz" ? emptyResponse() : categoriesResponse(),
    );
    const user = userEvent.setup();
    const { router } = renderPage();

    await screen.findByRole("table", { name: "Categories" });
    const input = screen.getByLabelText("Filter categories");
    await user.type(input, "zzz");

    expect(
      await screen.findByText("No categories match", undefined, {
        timeout: 2000,
      }),
    ).toBeVisible();
    expect(
      screen.getByText("Try a different name or merchant rule."),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Clear search" }));

    expect(input).toHaveValue("");
    await waitFor(() => {
      expect(router.state.location.href).toBe("/categories");
    });
    await waitFor(() => {
      expect(listRequests(fetchMock).filter((url) => url === "/categories"))
        .toHaveLength(2);
    });
    expect(await screen.findByRole("cell", { name: "Food" })).toBeVisible();
    expect(screen.queryByText("No categories match")).toBeNull();
    expect(
      listRequests(fetchMock).filter((url) =>
        url.startsWith("/categories?search="),
      ),
    ).toEqual(["/categories?search=zzz"]);
  });
});

describe("CategoriesPage mobile", () => {
  beforeEach(() => {
    mockMatchMedia(false);
  });

  it("renders one card per category with rule counts and visible actions", async () => {
    stubFetch(() => categoriesResponse(), {
      "cat-food": [
        merchantRule("rule-naspad", "Naspad Suhat"),
        merchantRule("rule-warung", "Warung A"),
      ],
    });
    renderPage();

    const list = await screen.findByRole("list", { name: "Categories" });
    expect(screen.queryByRole("table")).toBeNull();
    expect(document.querySelector(".overflow-x-auto")).toBeNull();
    expect(document.querySelector("[class*='min-w-[768px]']")).toBeNull();

    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);

    const food = within(items[0]);
    expect(food.getByText("Food")).toBeVisible();
    expect(food.getByText("Expense")).toBeVisible();
    expect(await food.findByText("2 rules")).toBeVisible();
    expect(food.queryByText("Naspad Suhat")).toBeNull();
    expect(
      food.getByRole("button", { name: "Manage rules (2) for Food" }),
    ).toBeVisible();
    const editButton = food.getByRole("button", { name: "Edit Food" });
    expect(editButton).toBeVisible();
    expect(editButton).toHaveAttribute("data-variant", "ghost");
    expect(editButton).toHaveClass("size-11");
    const deleteButton = food.getByRole("button", { name: "Delete Food" });
    expect(deleteButton).toBeVisible();
    expect(deleteButton).toHaveClass("text-negative");

    const salary = within(items[1]);
    expect(salary.getByText("Salary")).toBeVisible();
    expect(salary.getByText("Income")).toBeVisible();
    expect(salary.getByText("N/A")).toBeVisible();
    expect(
      salary.queryByRole("button", { name: /Manage rules/ }),
    ).toBeNull();
    expect(salary.getByRole("button", { name: "Edit Salary" })).toBeVisible();
    expect(
      salary.getByRole("button", { name: "Delete Salary" }),
    ).toBeVisible();
  });

  it("labels a category without rules as Add rules", async () => {
    stubFetch(() => categoriesResponse());
    const user = userEvent.setup();
    renderPage();

    const list = await screen.findByRole("list", { name: "Categories" });
    const food = within(within(list).getAllByRole("listitem")[0]);
    expect(await food.findByText("No rules")).toBeVisible();
    await user.click(
      food.getByRole("button", { name: "Add rules for Food" }),
    );

    expect(
      await screen.findByRole("dialog", { name: "Merchant rules" }),
    ).toBeVisible();
  });
});
