import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { AppToaster } from "@/components/shared/app-toaster";
import { ThemeProvider } from "@/components/shared/theme-provider";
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

type FetchHandler = (
  url: string,
  init: RequestInit,
) => Response | Promise<Response>;

function stubFetch(handler: FetchHandler): Mock {
  const fetchMock = vi.fn(
    (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
      Promise.resolve(
        handler(
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url,
          init ?? {},
        ),
      ),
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

function sectionCard(title: string): HTMLElement {
  const heading = screen.getByRole("heading", { name: title, level: 2 });
  const card = heading.closest<HTMLElement>('[data-slot="card"]');
  expect(card).not.toBeNull();
  return card as HTMLElement;
}

describe("CategoriesPage", () => {
  it("groups categories into separate income and expense sections", async () => {
    stubFetch(() => categoriesResponse());
    renderPage();

    expect(
      await screen.findByRole("heading", { name: "Income", level: 2 }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Expense", level: 2 }),
    ).toBeVisible();

    const income = within(sectionCard("Income"));
    const expense = within(sectionCard("Expense"));
    expect(await income.findByText("Salary")).toBeVisible();
    expect(income.queryByText("Food")).toBeNull();
    expect(expense.getByText("Food")).toBeVisible();
    expect(expense.queryByText("Salary")).toBeNull();
    expect(
      expense.getByRole("button", { name: "Edit Food" }),
    ).toBeVisible();
    expect(
      expense.getByRole("button", { name: "Delete Food" }),
    ).toBeVisible();
  });

  it("offers a section-specific empty action and retries a failed list", async () => {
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
      await screen.findByRole("heading", { name: "Income", level: 2 }),
    ).toBeVisible();
  });

  it("opens the create form with the empty section kind", async () => {
    stubFetch(() =>
      jsonResponse({
        code: 200,
        message: "OK",
        data: {
          categories: [CATEGORIES[0]],
        },
      }),
    );
    const user = userEvent.setup();
    renderPage();

    const income = within(sectionCard("Income"));
    expect(
      await income.findByText("No income categories yet"),
    ).toBeVisible();
    await user.click(income.getByRole("button", { name: "Add category" }));

    expect(
      await screen.findByRole("dialog", { name: "Add category" }),
    ).toBeVisible();
    expect(screen.getByRole("radio", { name: "Income" })).toBeChecked();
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
