import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { AppToaster } from "@/components/shared/app-toaster";
import { ThemeProvider } from "@/components/shared/theme-provider";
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

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <CategoriesPage />
        <AppToaster />
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return queryClient;
}

function categoryRow(name: string): HTMLElement {
  const row = screen.getByRole("cell", { name }).closest("tr");
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

describe("CategoriesPage", () => {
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
        name: "Add rules for Food",
      }),
    ).toBeVisible();
    expect(within(salaryCells[2]).getByText("N/A")).toBeVisible();
    expect(
      salary.queryByRole("button", { name: "Add rules for Salary" }),
    ).toBeNull();

    const editButton = within(foodCells[3]).getByRole("button", {
      name: "Edit Food",
    });
    const deleteButton = within(foodCells[3]).getByRole("button", {
      name: "Delete Food",
    });
    expect(editButton).toBeVisible();
    expect(editButton).toHaveAttribute("title", "Edit Food");
    expect(editButton.querySelector("svg")).not.toBeNull();
    expect(deleteButton).toBeVisible();
    expect(deleteButton).toHaveAttribute("title", "Delete Food");
    expect(deleteButton.querySelector("svg")).not.toBeNull();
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

    failing = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByRole("table", { name: "Categories" }),
    ).toBeVisible();
    expect(screen.getByRole("cell", { name: "Food" })).toBeVisible();
  });

  it("opens the create form from the single empty state", async () => {
    stubFetch(() =>
      jsonResponse({
        code: 200,
        message: "OK",
        data: { categories: [] },
      }),
    );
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
    const queryClient = renderPage();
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
});
