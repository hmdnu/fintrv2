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
import type { Category, MerchantRule } from "../api";
import { CategoryForm } from "./category-form";

const { toastSuccess, toastError } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

beforeEach(() => {
  toastSuccess.mockClear();
  toastError.mockClear();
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

function merchantRule(
  overrides: Partial<MerchantRule> = {},
): MerchantRule {
  return {
    id: "rule-1",
    categoryId: "cat-food",
    merchant: "Naspad Suhat",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

function merchantRulesResponse(
  rules: readonly MerchantRule[],
): Response {
  return jsonResponse({
    code: 200,
    message: "Merchant rules",
    data: { merchantRules: rules },
  });
}

function merchantRuleResponse(
  rule: MerchantRule,
  status = 200,
): Response {
  return jsonResponse(
    {
      code: status,
      message: status === 201 ? "Created" : "Updated",
      data: { merchantRule: rule },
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

type ManageRules = (category: Category) => void;

function Harness({
  category = null,
  onManageRules,
}: {
  category?: Category | null;
  onManageRules: ManageRules;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open form
      </button>
      <CategoryForm
        open={open}
        onOpenChange={setOpen}
        onManageRules={onManageRules}
        category={category}
      />
    </>
  );
}

function renderForm(
  category: Category | null = null,
  onManageRules: ManageRules = vi.fn(),
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <Harness category={category} onManageRules={onManageRules} />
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

  it("hides and skips merchant rules for income", async () => {
    const fetchMock = stubFetch(() =>
      categoryResponse({ kind: "income" }, 201),
    );
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Name"), "Salary");
    fireEvent.change(screen.getByLabelText("Merchant rules"), {
      target: { value: "Hidden Shop" },
    });
    await user.click(screen.getByRole("radio", { name: "Income" }));

    expect(screen.queryByLabelText("Merchant rules")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save category" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Category created"),
    );
    expect(requestBody(fetchMock, "/categories", "POST")).toEqual({
      name: "Salary",
      kind: "income",
    });
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          String(input).includes("/merchant-rules") &&
          (init as RequestInit | undefined)?.method === "POST",
      ),
    ).toBe(false);

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await openForm(user);
    expect(screen.getByLabelText("Merchant rules")).toHaveValue("");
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

describe("CategoryForm merchant rules", () => {
  it("creates trimmed, deduplicated rules after the category", async () => {
    const ruleRequests: { merchant: string }[] = [];
    const fetchMock = stubFetch((url, init) => {
      if (url === "/categories" && init.method === "POST") {
        return categoryResponse({ id: "cat-new", name: "Groceries" });
      }
      if (
        url === "/categories/cat-new/merchant-rules" &&
        init.method === "POST"
      ) {
        const body = JSON.parse(String(init.body)) as { merchant: string };
        ruleRequests.push(body);
        return jsonResponse(
          {
            code: 201,
            message: "Merchant rule created",
            data: {
              merchantRule: {
                id: `rule-${ruleRequests.length}`,
                categoryId: "cat-new",
                merchant: body.merchant,
                createdAt: "2026-12-01T00:00:00Z",
                updatedAt: "2026-12-01T00:00:00Z",
              },
            },
          },
          201,
        );
      }
      return jsonResponse({ code: 500, message: "Unexpected request", data: null }, 500);
    });
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Name"), "Groceries");
    fireEvent.change(screen.getByLabelText("Merchant rules"), {
      target: {
        value: "Naspad Suhat\n  Warung A  \n\nnaspad   suhat",
      },
    });
    await user.click(screen.getByRole("button", { name: "Save category" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Category created"),
    );
    expect(requestBody(fetchMock, "/categories", "POST")).toEqual({
      name: "Groceries",
      kind: "expense",
    });
    expect(ruleRequests).toEqual([
      { merchant: "Naspad Suhat" },
      { merchant: "Warung A" },
    ]);

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await openForm(user);
    expect(screen.getByLabelText("Merchant rules")).toHaveValue("");
  });

  it("rejects an overlong merchant before creating the category", async () => {
    const fetchMock = stubFetch(() => categoryResponse());
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Name"), "Food");
    fireEvent.change(screen.getByLabelText("Merchant rules"), {
      target: { value: `Naspad Suhat\n${"x".repeat(501)}` },
    });
    await user.click(screen.getByRole("button", { name: "Save category" }));

    expect(
      await screen.findByText(
        "Merchant on line 2 must be 500 characters or fewer",
      ),
    ).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("opens rule management when a rule fails after category creation", async () => {
    const onManageRules = vi.fn();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/categories" && init.method === "POST") {
        return categoryResponse({ id: "cat-new" });
      }
      if (
        url === "/categories/cat-new/merchant-rules" &&
        init.method === "POST"
      ) {
        const body = JSON.parse(String(init.body)) as { merchant: string };
        if (body.merchant === "Warung A") {
          return jsonResponse(
            {
              code: 409,
              message: "Merchant rule already exists",
              data: { reason: "merchant_rule_taken", issues: [] },
            },
            409,
          );
        }
        return jsonResponse(
          {
            code: 201,
            message: "Merchant rule created",
            data: {
              merchantRule: {
                id: "rule-1",
                categoryId: "cat-new",
                merchant: body.merchant,
                createdAt: "2026-12-01T00:00:00Z",
                updatedAt: "2026-12-01T00:00:00Z",
              },
            },
          },
          201,
        );
      }
      return jsonResponse({ code: 500, message: "Unexpected request", data: null }, 500);
    });
    const user = userEvent.setup();
    renderForm(null, onManageRules);
    await openForm(user);

    await user.type(screen.getByLabelText("Name"), "Food");
    fireEvent.change(screen.getByLabelText("Merchant rules"), {
      target: { value: "Naspad Suhat\nWarung A" },
    });
    await user.click(screen.getByRole("button", { name: "Save category" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Category created. Review merchant rules to finish setup.",
      ),
    );
    expect(onManageRules).toHaveBeenCalledWith(
      expect.objectContaining({ id: "cat-new", name: "Food" }),
    );
    expect(
      fetchMock.mock.calls.filter(
        ([input]) => input === "/categories/cat-new/merchant-rules",
      ),
    ).toHaveLength(2);
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});

describe("CategoryForm editing", () => {
  it("prefills, patches, and resets on every open", async () => {
    const fetchMock = stubFetch((url, init) => {
      if (
        url === "/categories/cat-food/merchant-rules" &&
        (init.method === undefined || init.method === "GET")
      ) {
        return merchantRulesResponse([]);
      }
      return categoryResponse({}, 200);
    });
    const user = userEvent.setup();
    renderForm(EDIT_CATEGORY);
    await openForm(user);

    expect(screen.getByRole("dialog", { name: "Edit category" })).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Food");
    expect(screen.getByRole("radio", { name: "Expense" })).toBeChecked();
    await waitFor(() =>
      expect(screen.getByLabelText("Merchant rules")).toHaveValue(""),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
    );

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

  it("hides rules and preserves them for income categories", async () => {
    const incomeCategory: Category = {
      ...EDIT_CATEGORY,
      kind: "income",
    };
    const existingRules = [
      merchantRule({ id: "rule-income", merchant: "Legacy Shop" }),
    ];
    const fetchMock = stubFetch((url, init) => {
      const method = init.method ?? "GET";
      if (url === "/categories/cat-food/merchant-rules" && method === "GET") {
        return merchantRulesResponse(existingRules);
      }
      if (url === "/categories/cat-food" && method === "PATCH") {
        return categoryResponse(incomeCategory, 200);
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });
    const user = userEvent.setup();
    renderForm(incomeCategory);
    await openForm(user);

    expect(screen.queryByLabelText("Merchant rules")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Category updated"),
    );
    expect(requestBody(fetchMock, "/categories/cat-food", "PATCH")).toEqual({
      name: "Food",
      kind: "income",
    });
    const ruleMutations = fetchMock.mock.calls.filter(([input, init]) => {
      const method = (init as RequestInit | undefined)?.method ?? "GET";
      return String(input).includes("/merchant-rules") && method !== "GET";
    });
    expect(ruleMutations).toHaveLength(0);
  });

  it("loads rules and applies additions and removals", async () => {
    let currentRules = [
      merchantRule({ id: "rule-keep", merchant: "Keep Shop" }),
      merchantRule({ id: "rule-remove", merchant: "Remove Me" }),
    ];
    const mutations: string[] = [];
    const fetchMock = stubFetch((url, init) => {
      const method = init.method ?? "GET";
      if (url === "/categories/cat-food/merchant-rules" && method === "GET") {
        return merchantRulesResponse(currentRules);
      }
      if (url === "/categories/cat-food" && method === "PATCH") {
        return categoryResponse({}, 200);
      }
      if (url === "/categories/cat-food/merchant-rules" && method === "POST") {
        const body = JSON.parse(String(init.body)) as { merchant: string };
        const created = merchantRule({
          id: "rule-added",
          merchant: body.merchant,
        });
        currentRules = [...currentRules, created];
        mutations.push(`POST ${url} ${JSON.stringify(body)}`);
        return merchantRuleResponse(created, 201);
      }
      if (
        url === "/categories/cat-food/merchant-rules/rule-remove" &&
        method === "DELETE"
      ) {
        currentRules = currentRules.filter((rule) => rule.id !== "rule-remove");
        mutations.push(`DELETE ${url}`);
        return jsonResponse({ code: 200, message: "Deleted", data: null });
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });
    const user = userEvent.setup();
    renderForm(EDIT_CATEGORY);
    await openForm(user);

    await waitFor(() =>
      expect(screen.getByLabelText("Merchant rules")).toHaveValue(
        "Keep Shop\nRemove Me",
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
    );
    fireEvent.change(screen.getByLabelText("Merchant rules"), {
      target: { value: "Keep Shop\nAdded Shop" },
    });
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Category updated"),
    );
    expect(mutations).toHaveLength(2);
    expect(mutations).toEqual(
      expect.arrayContaining([
        'POST /categories/cat-food/merchant-rules {"merchant":"Added Shop"}',
        "DELETE /categories/cat-food/merchant-rules/rule-remove",
      ]),
    );
    expect(requestBody(fetchMock, "/categories/cat-food", "PATCH")).toEqual({
      name: "Food",
      kind: "expense",
    });
  });

  it("updates display spelling and replaces renamed merchants", async () => {
    let currentRules = [
      merchantRule({ id: "rule-case", merchant: "Case Shop" }),
      merchantRule({ id: "rule-old", merchant: "Old Name" }),
    ];
    const mutations: string[] = [];
    stubFetch((url, init) => {
      const method = init.method ?? "GET";
      if (url === "/categories/cat-food/merchant-rules" && method === "GET") {
        return merchantRulesResponse(currentRules);
      }
      if (url === "/categories/cat-food" && method === "PATCH") {
        return categoryResponse({}, 200);
      }
      if (
        url === "/categories/cat-food/merchant-rules/rule-case" &&
        method === "PATCH"
      ) {
        const body = JSON.parse(String(init.body)) as { merchant: string };
        currentRules = currentRules.map((rule) =>
          rule.id === "rule-case" ? { ...rule, merchant: body.merchant } : rule,
        );
        mutations.push(`PATCH ${url} ${JSON.stringify(body)}`);
        return merchantRuleResponse(
          currentRules.find((rule) => rule.id === "rule-case")!,
        );
      }
      if (
        url === "/categories/cat-food/merchant-rules/rule-old" &&
        method === "DELETE"
      ) {
        currentRules = currentRules.filter((rule) => rule.id !== "rule-old");
        mutations.push(`DELETE ${url}`);
        return jsonResponse({ code: 200, message: "Deleted", data: null });
      }
      if (url === "/categories/cat-food/merchant-rules" && method === "POST") {
        const body = JSON.parse(String(init.body)) as { merchant: string };
        const created = merchantRule({ id: "rule-new", merchant: body.merchant });
        currentRules = [...currentRules, created];
        mutations.push(`POST ${url} ${JSON.stringify(body)}`);
        return merchantRuleResponse(created, 201);
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });
    const user = userEvent.setup();
    renderForm(EDIT_CATEGORY);
    await openForm(user);

    await waitFor(() =>
      expect(screen.getByLabelText("Merchant rules")).toHaveValue(
        "Case Shop\nOld Name",
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
    );
    fireEvent.change(screen.getByLabelText("Merchant rules"), {
      target: { value: "case   shop\nNew Name" },
    });
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Category updated"),
    );
    expect(mutations).toHaveLength(3);
    expect(mutations).toEqual(
      expect.arrayContaining([
        'PATCH /categories/cat-food/merchant-rules/rule-case {"merchant":"case   shop"}',
        "DELETE /categories/cat-food/merchant-rules/rule-old",
        'POST /categories/cat-food/merchant-rules {"merchant":"New Name"}',
      ]),
    );
  });

  it("opens rule management after a partial edit failure", async () => {
    let currentRules = [
      merchantRule({ id: "rule-keep", merchant: "Keep Shop" }),
      merchantRule({ id: "rule-remove", merchant: "Remove Me" }),
    ];
    const onManageRules = vi.fn();
    stubFetch((url, init) => {
      const method = init.method ?? "GET";
      if (url === "/categories/cat-food/merchant-rules" && method === "GET") {
        return merchantRulesResponse(currentRules);
      }
      if (url === "/categories/cat-food" && method === "PATCH") {
        return categoryResponse({}, 200);
      }
      if (url === "/categories/cat-food/merchant-rules" && method === "POST") {
        return jsonResponse(
          {
            code: 409,
            message: "Merchant rule already exists",
            data: { reason: "merchant_rule_taken", issues: [] },
          },
          409,
        );
      }
      if (
        url === "/categories/cat-food/merchant-rules/rule-remove" &&
        method === "DELETE"
      ) {
        currentRules = currentRules.filter((rule) => rule.id !== "rule-remove");
        return jsonResponse({ code: 200, message: "Deleted", data: null });
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });
    const user = userEvent.setup();
    renderForm(EDIT_CATEGORY, onManageRules);
    await openForm(user);

    await waitFor(() =>
      expect(screen.getByLabelText("Merchant rules")).toHaveValue(
        "Keep Shop\nRemove Me",
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
    );
    fireEvent.change(screen.getByLabelText("Merchant rules"), {
      target: { value: "Keep Shop\nAdded Shop" },
    });
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Category updated. Review merchant rules to finish setup.",
      ),
    );
    expect(onManageRules).toHaveBeenCalledWith(
      expect.objectContaining({ id: "cat-food" }),
    );
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("blocks saving until rule loading succeeds and supports Retry", async () => {
    let attempts = 0;
    stubFetch((url, init) => {
      const method = init.method ?? "GET";
      if (url === "/categories/cat-food/merchant-rules" && method === "GET") {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(
            { code: 500, message: "Unavailable", data: null },
            500,
          );
        }
        return merchantRulesResponse([
          merchantRule({ id: "rule-food", merchant: "Naspad Suhat" }),
        ]);
      }
      return categoryResponse({}, 200);
    });
    const user = userEvent.setup();
    renderForm(EDIT_CATEGORY);
    await openForm(user);

    expect(
      await screen.findByText("Unable to load merchant rules."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByLabelText("Merchant rules")).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Merchant rules")).toHaveValue(
        "Naspad Suhat",
      ),
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(attempts).toBe(2);
  });

  it("maps category_in_use to the kind field and keeps the input", async () => {
    stubFetch((url, init) => {
      if (
        url === "/categories/cat-food/merchant-rules" &&
        (init.method === undefined || init.method === "GET")
      ) {
        return merchantRulesResponse([]);
      }
      return conflictResponse(
        "category_in_use",
        "Category is used by transactions",
        ["kind"],
      );
    });
    const user = userEvent.setup();
    renderForm(EDIT_CATEGORY);
    await openForm(user);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
    );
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
