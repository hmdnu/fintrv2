import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Category } from "../api";
import { CategoryForm } from "./category-form";

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: toastSuccess } }));

beforeEach(() => {
  toastSuccess.mockClear();
});

const EDIT_CATEGORY: Category = {
  id: "cat-food",
  name: "Food",
  kind: "expense",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function categoryResponse(
  overrides: Partial<Category> = {},
  status = 201,
): Response {
  return jsonResponse(
    {
      code: status,
      message: status === 201 ? "Created" : "Updated",
      data: { category: { ...EDIT_CATEGORY, ...overrides } },
    },
    status,
  );
}

function conflictResponse(
  reason: string,
  message: string,
  path: string[] = [],
): Response {
  return jsonResponse(
    {
      code: 400,
      message,
      data: {
        reason,
        issues: [{ code: "custom", path, message }],
      },
    },
    400,
  );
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

function Harness({ category = null }: { category?: Category | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open form
      </button>
      <CategoryForm open={open} onOpenChange={setOpen} category={category} />
    </>
  );
}

function renderForm(category: Category | null = null) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <Harness category={category} />
    </QueryClientProvider>,
  );
  return queryClient;
}

async function openForm(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Open form" }));
  await screen.findByRole("dialog");
}

function requestBody(fetchMock: Mock, path: string, method: string) {
  const call = fetchMock.mock.calls.find(
    ([input, init]) =>
      input === path && (init as RequestInit | undefined)?.method === method,
  ) as [RequestInfo | URL, RequestInit] | undefined;
  if (!call) throw new Error(`Missing ${method} ${path} request`);
  return JSON.parse(String(call[1].body)) as Record<string, unknown>;
}

describe("CategoryForm validation", () => {
  it("rejects an empty name without sending a request", async () => {
    const fetchMock = stubFetch(() => categoryResponse());
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    expect(screen.getByRole("dialog", { name: "Add category" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Save category" })).toBeVisible();
    expect(screen.getByRole("radio", { name: "Expense" })).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Save category" }));

    expect(await screen.findByText("Enter a category name")).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a name longer than 128 characters", async () => {
    const fetchMock = stubFetch(() => categoryResponse());
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "x".repeat(129) },
    });
    await user.click(screen.getByRole("button", { name: "Save category" }));

    expect(
      await screen.findByText("Name must be 128 characters or fewer"),
    ).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("CategoryForm creation", () => {
  it("posts trimmed input, toasts, invalidates, and resets", async () => {
    const fetchMock = stubFetch(() => categoryResponse());
    const user = userEvent.setup();
    const queryClient = renderForm();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await openForm(user);

    await user.type(screen.getByLabelText("Name"), "  Groceries  ");
    await user.click(screen.getByRole("radio", { name: "Income" }));
    await user.click(screen.getByRole("button", { name: "Save category" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Category created"),
    );
    expect(requestBody(fetchMock, "/categories", "POST")).toEqual({
      name: "Groceries",
      kind: "income",
    });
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
    expect(invalidate).toHaveBeenCalledTimes(4);

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await openForm(user);
    expect(screen.getByLabelText("Name")).toHaveValue("");
    expect(screen.getByRole("radio", { name: "Expense" })).toBeChecked();
  });

  it("keeps the typed name and shows a duplicate-name error", async () => {
    stubFetch(() =>
      conflictResponse(
        "category_name_taken",
        "A category with this name already exists",
        ["name"],
      ),
    );
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Name"), "Food");
    await user.click(screen.getByRole("button", { name: "Save category" }));

    expect(
      await screen.findByText("A category with this name already exists"),
    ).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Food");
    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("shows unknown failures as a general inline error", async () => {
    stubFetch(() =>
      jsonResponse(
        {
          code: 400,
          message: "Something broke",
          data: {
            issues: [{ code: "custom", path: [], message: "Unexpected input" }],
          },
        },
        400,
      ),
    );
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Name"), "Food");
    await user.click(screen.getByRole("button", { name: "Save category" }));

    expect(await screen.findByText("Unexpected input")).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Food");
    expect(screen.getByRole("dialog")).toBeVisible();
  });
});

describe("CategoryForm editing", () => {
  it("prefills, patches, and resets on every open", async () => {
    const fetchMock = stubFetch(() => categoryResponse({}, 200));
    const user = userEvent.setup();
    renderForm(EDIT_CATEGORY);
    await openForm(user);

    expect(screen.getByRole("dialog", { name: "Edit category" })).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Food");
    expect(screen.getByRole("radio", { name: "Expense" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Save" })).toBeVisible();

    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Dining");
    await user.click(screen.getByRole("radio", { name: "Income" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Category updated"),
    );
    expect(requestBody(fetchMock, "/categories/cat-food", "PATCH")).toEqual({
      name: "Dining",
      kind: "income",
    });

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await openForm(user);
    expect(screen.getByLabelText("Name")).toHaveValue("Food");
    expect(screen.getByRole("radio", { name: "Expense" })).toBeChecked();
  });

  it("maps category_in_use to the kind field and keeps the input", async () => {
    stubFetch(() =>
      conflictResponse(
        "category_in_use",
        "Category is used by transactions",
        ["kind"],
      ),
    );
    const user = userEvent.setup();
    renderForm(EDIT_CATEGORY);
    await openForm(user);

    await user.click(screen.getByRole("radio", { name: "Income" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Category is used by transactions"),
    ).toBeVisible();
    const group = screen.getByRole("group", { name: "Kind" });
    expect(group).toHaveAttribute("aria-invalid", "true");
    expect(group).toHaveAttribute("aria-describedby", "category-kind-error");
    expect(screen.getByLabelText("Name")).toHaveValue("Food");
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
