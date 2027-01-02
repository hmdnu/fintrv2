import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { mockMatchMedia } from "@/test/match-media";
import type { EditableTransaction } from "../api";
import { TransactionForm } from "./transaction-form";

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: toastSuccess } }));

beforeEach(() => {
  toastSuccess.mockClear();
});

const categories = [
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

const EDIT_TRANSACTION: EditableTransaction = {
  id: "tx-1",
  categoryId: "cat-food",
  kind: "expense",
  amount: 250000,
  amountFormatted: "Rp 250.000",
  currency: "IDR",
  merchant: "Warung",
  postedAt: "2026-12-27T02:30:00Z",
  origin: "manual",
  createdAt: "2026-12-27T02:30:00Z",
  updatedAt: "2026-12-27T02:30:00Z",
};

const GMAIL_TRANSACTION: EditableTransaction = {
  ...EDIT_TRANSACTION,
  id: "gmail-tx-1",
  categoryId: null,
  kind: "transfer",
  amountFormatted: "SGD 250.000",
  currency: "SGD",
  merchant: "Wallet top up",
  postedAt: "2026-12-27T02:30:45Z",
  origin: "gmail",
};

const SCHEDULED_TRANSACTION: EditableTransaction = {
  ...EDIT_TRANSACTION,
  id: "scheduled-tx-1",
  categoryId: "cat-salary",
  kind: "income",
  merchant: null,
  origin: "scheduled",
};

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
    data: { categories },
  });
}

function updatedResponse(
  transaction: EditableTransaction = EDIT_TRANSACTION,
): Response {
  return jsonResponse({
    code: 200,
    message: "Updated",
    data: {
      transaction: {
        ...transaction,
        amount: 300000,
        updatedAt: "2026-12-27T03:00:00Z",
      },
    },
  });
}

function createdResponse(kind: "income" | "expense" = "expense"): Response {
  return jsonResponse(
    {
      code: 201,
      message: "Created",
      data: {
        transaction: {
          id: "tx-1",
          categoryId: null,
          kind,
          amount: 250000,
          amountFormatted: "Rp 250.000",
          currency: "IDR",
          merchant: null,
          postedAt: "2026-12-27T02:30:00Z",
          origin: "manual",
          createdAt: "2026-12-27T02:30:00Z",
          updatedAt: "2026-12-27T02:30:00Z",
        },
      },
    },
    201,
  );
}

type FetchHandler = (
  url: string,
  init: RequestInit,
) => Response | Promise<Response>;

function stubFetch(handler: FetchHandler) {
  const fetchMock = vi.fn(
    (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      return Promise.resolve(handler(url, init ?? {}));
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function stubSuccess(): Mock {
  return stubFetch((url) => {
    if (url === "/categories") return categoriesResponse();
    if (url === "/transactions") return createdResponse();
    return jsonResponse({ code: 404, message: "Not found", data: null }, 404);
  });
}

function Harness({
  transaction = null,
}: {
  transaction?: EditableTransaction | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open form
      </button>
      <TransactionForm
        open={open}
        onOpenChange={setOpen}
        timezone="Asia/Jakarta"
        transaction={transaction}
      />
    </>
  );
}

function renderForm(transaction: EditableTransaction | null = null) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <Harness transaction={transaction} />
    </QueryClientProvider>,
  );
  return queryClient;
}

async function openForm(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Open form" }));
  await screen.findByRole("dialog");
}

function createRequestBody(fetchMock: Mock) {
  const call = fetchMock.mock.calls.find(([input]) => input === "/transactions");
  return JSON.parse(String(call?.[1]?.body)) as Record<string, unknown>;
}

describe("TransactionForm presentation", () => {
  it("renders a full-screen sheet below the desktop breakpoint", async () => {
    stubSuccess();
    const user = userEvent.setup();
    renderForm();

    await openForm(user);

    expect(document.querySelector('[data-slot="sheet-content"]')).not.toBeNull();
    expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();
  });

  it("renders a 520px dialog at the desktop breakpoint", async () => {
    mockMatchMedia(true);
    stubSuccess();
    const user = userEvent.setup();
    renderForm();

    await openForm(user);

    const content = document.querySelector('[data-slot="dialog-content"]');
    expect(content).not.toBeNull();
    expect(content).toHaveClass("max-w-[520px]");
    expect(content).toHaveClass("sm:max-w-[520px]");
    expect(document.querySelector('[data-slot="sheet-content"]')).toBeNull();
  });
});

describe("TransactionForm categories", () => {
  it("filters categories and labels by kind and preserves merchant across round trips", async () => {
    stubSuccess();
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    expect(screen.getByRole("dialog", { name: "Add expense" })).toBeVisible();
    expect(screen.getByText("Record money spent.")).toBeVisible();
    expect(screen.getByText("Only expense categories are shown.")).toBeVisible();
    expect(screen.getByLabelText("Expense amount")).toBeVisible();
    expect(screen.getByLabelText("Merchant")).toBeVisible();
    expect(screen.getByRole("button", { name: "Save expense" })).toBeVisible();

    await user.type(screen.getByLabelText("Merchant"), "Warung");
    await user.click(screen.getByRole("combobox", { name: "Expense category" }));
    expect(await screen.findByRole("option", { name: "Food" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Salary" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "Food" }));

    await user.click(screen.getByRole("radio", { name: "Income" }));

    expect(await screen.findByRole("dialog", { name: "Add income" })).toBeVisible();
    expect(screen.getByText("Record money received.")).toBeVisible();
    expect(screen.getByText("Only income categories are shown.")).toBeVisible();
    expect(screen.getByLabelText("Income amount")).toBeVisible();
    expect(screen.queryByLabelText("Merchant")).toBeNull();
    expect(screen.getByRole("button", { name: "Save income" })).toBeVisible();
    await waitFor(() => {
      expect(
        screen.getByRole("combobox", { name: "Income category" }),
      ).toHaveTextContent("Uncategorized");
    });

    await user.click(screen.getByRole("combobox", { name: "Income category" }));
    expect(await screen.findByRole("option", { name: "Salary" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Food" })).toBeNull();
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("radio", { name: "Expense" }));
    expect(await screen.findByRole("dialog", { name: "Add expense" })).toBeVisible();
    expect(screen.getByLabelText("Merchant")).toHaveValue("Warung");
    await user.click(screen.getByRole("combobox", { name: "Expense category" }));
    expect(await screen.findByRole("option", { name: "Food" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Salary" })).toBeNull();
  });

  it("maps the Uncategorized sentinel to a null category", async () => {
    const fetchMock = stubSuccess();
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.click(screen.getByRole("combobox", { name: "Expense category" }));
    await user.click(await screen.findByRole("option", { name: "Uncategorized" }));
    await user.type(screen.getByLabelText("Expense amount"), "250000");
    await user.click(screen.getByRole("button", { name: "Save expense" }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
    const body = createRequestBody(fetchMock);
    expect(body).toMatchObject({
      kind: "expense",
      amount: 250000,
      currency: "IDR",
      categoryId: null,
      merchant: null,
    });
    expect(body.postedAt).toMatch(/Z$/);
    expect(body).not.toHaveProperty("origin");
  });

  it("searches categories by kind and selects one with the keyboard", async () => {
    const fetchMock = stubSuccess();
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.click(
      screen.getByRole("combobox", { name: "Expense category" }),
    );
    const search = await screen.findByRole("combobox", {
      name: "Search categories",
    });
    expect(search).toHaveFocus();

    await user.type(search, "sal");
    expect(screen.getByText("No matching categories")).toBeVisible();
    expect(screen.queryByRole("option", { name: "Salary" })).toBeNull();

    await user.clear(search);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(
      screen.getByRole("combobox", { name: "Expense category" }),
    ).toHaveTextContent("Food");

    await user.type(screen.getByLabelText("Expense amount"), "250000");
    await user.click(screen.getByRole("button", { name: "Save expense" }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
    expect(createRequestBody(fetchMock)).toMatchObject({
      kind: "expense",
      categoryId: "cat-food",
    });
  });

  it("submits a null merchant when income hides the field", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      return createdResponse("income");
    });
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Merchant"), "Hidden shop");
    await user.click(screen.getByRole("radio", { name: "Income" }));
    await user.type(screen.getByLabelText("Income amount"), "250000");
    await user.click(screen.getByRole("button", { name: "Save income" }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
    expect(createRequestBody(fetchMock)).toMatchObject({
      kind: "income",
      amount: 250000,
      merchant: null,
    });
  });

  it("keeps Uncategorized available and offers Retry when categories fail", async () => {
    let failCategories = true;
    stubFetch((url) => {
      if (url === "/categories" && failCategories) {
        return jsonResponse(
          { code: 500, message: "Server error", data: null },
          500,
        );
      }
      if (url === "/categories") return categoriesResponse();
      return createdResponse();
    });
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    expect(await screen.findByText("Unable to load categories.")).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Expense category" })).toHaveTextContent(
      "Uncategorized",
    );

    failCategories = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.queryByText("Unable to load categories.")).toBeNull();
    });
  });
});

describe("TransactionForm validation and submission", () => {
  it("keeps only digits in the amount input", async () => {
    stubSuccess();
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Expense amount"), "12a3");
    expect(screen.getByLabelText("Expense amount")).toHaveValue("123");
  });

  it("shows inline errors for an invalid amount and date", async () => {
    const fetchMock = stubSuccess();
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Expense amount"), "0");
    await user.clear(screen.getByLabelText("Date and time"));
    await user.click(screen.getByRole("button", { name: "Save expense" }));

    expect(
      await screen.findByText("Enter a positive whole IDR amount"),
    ).toBeVisible();
    expect(screen.getByText("Choose a valid date and time")).toBeVisible();
    expect(
      fetchMock.mock.calls.some(([input]) => input === "/transactions"),
    ).toBe(false);
  });

  it("disables Save while the create request is pending", async () => {
    const createGate = Promise.withResolvers<Response>();
    stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      return createGate.promise;
    });
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Expense amount"), "250000");
    await user.click(screen.getByRole("button", { name: "Save expense" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save expense" })).toBeDisabled();
    });

    await act(async () => {
      createGate.resolve(createdResponse());
    });
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
  });

  it("resets the form on Cancel", async () => {
    stubSuccess();
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Expense amount"), "250000");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    await openForm(user);
    expect(screen.getByLabelText("Expense amount")).toHaveValue("");
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    stubSuccess();
    const user = userEvent.setup();
    renderForm();

    const trigger = screen.getByRole("button", { name: "Open form" });
    await user.click(trigger);
    await screen.findByRole("dialog");

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("associates server kind errors with the segmented control", async () => {
    stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      return jsonResponse(
        {
          code: 400,
          message: "Invalid kind",
          data: {
            issues: [
              {
                code: "custom",
                path: ["kind"],
                message: "Choose a valid kind",
              },
            ],
          },
        },
        400,
      );
    });
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Expense amount"), "250000");
    await user.click(screen.getByRole("button", { name: "Save expense" }));

    expect(await screen.findByText("Choose a valid kind")).toBeVisible();
    const group = screen.getByRole("group", { name: "Kind" });
    expect(group).toHaveAttribute("aria-invalid", "true");
    expect(group).toHaveAttribute(
      "aria-describedby",
      "transaction-kind-error",
    );
  });

  it("preserves input after a failed submission", async () => {
    stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      return jsonResponse(
        {
          code: 400,
          message: "Invalid category",
          data: {
            reason: "invalid_category",
            issues: [
              {
                code: "custom",
                path: ["amount"],
                message: "Amount is not allowed",
              },
            ],
          },
        },
        400,
      );
    });
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Expense amount"), "250000");
    await user.type(screen.getByLabelText("Merchant"), "Warung");
    await user.click(screen.getByRole("button", { name: "Save expense" }));

    expect(await screen.findByText("Amount is not allowed")).toBeVisible();
    expect(screen.getByText("Invalid category")).toBeVisible();
    expect(screen.getByLabelText("Expense amount")).toHaveValue("250000");
    expect(screen.getByLabelText("Merchant")).toHaveValue("Warung");
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});

function patchRequestBody(fetchMock: Mock, id = "tx-1") {
  const call = fetchMock.mock.calls.find(
    ([input]) => input === `/transactions/${id}`,
  );
  expect(call?.[1]?.method).toBe("PATCH");
  return JSON.parse(String(call?.[1]?.body)) as Record<string, unknown>;
}

describe("TransactionForm editing", () => {
  it("prefills an expense and uses the edit copy", async () => {
    stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      return jsonResponse(
        { code: 404, message: "Not found", data: null },
        404,
      );
    });
    const user = userEvent.setup();
    renderForm(EDIT_TRANSACTION);
    await openForm(user);

    expect(
      screen.getByRole("dialog", { name: "Edit expense" }),
    ).toBeVisible();
    expect(screen.getByText("Update money spent.")).toBeVisible();
    expect(screen.getByLabelText("Expense amount")).toHaveValue("250000");
    expect(screen.getByLabelText("Merchant")).toHaveValue("Warung");
    expect(screen.getByLabelText("Date and time")).toHaveValue(
      "2026-12-27T09:30",
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeVisible();
    await waitFor(() => {
      expect(
        screen.getByRole("combobox", { name: "Expense category" }),
      ).toHaveTextContent("Food");
    });

    await user.click(screen.getByRole("radio", { name: "Income" }));

    expect(
      await screen.findByRole("dialog", { name: "Edit income" }),
    ).toBeVisible();
    expect(screen.getByText("Update money received.")).toBeVisible();
    expect(screen.queryByLabelText("Merchant")).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Save income" }),
    ).not.toBeInTheDocument();
  });

  it("patches the transaction, toasts, invalidates, and resets", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      if (url === "/transactions/tx-1") return updatedResponse();
      return jsonResponse(
        { code: 404, message: "Not found", data: null },
        404,
      );
    });
    const user = userEvent.setup();
    const queryClient = renderForm(EDIT_TRANSACTION);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await openForm(user);

    await user.clear(screen.getByLabelText("Expense amount"));
    await user.type(screen.getByLabelText("Expense amount"), "300000");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Transaction updated"));
    const body = patchRequestBody(fetchMock);
    expect(body).toEqual({ amount: 300000 });
    expect(invalidate).toHaveBeenCalledTimes(4);
    expect(
      invalidate.mock.calls.map((call) =>
        JSON.stringify(call[0]?.queryKey),
      ),
    ).toEqual(
      expect.arrayContaining([
        JSON.stringify(["transactions"]),
        JSON.stringify(["balances"]),
        JSON.stringify(["cashflow"]),
        JSON.stringify(["reports"]),
      ]),
    );

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await openForm(user);
    expect(screen.getByLabelText("Expense amount")).toHaveValue("250000");
  });

  it("omits the unchanged category when categories fail to load", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/categories") {
        return jsonResponse(
          { code: 500, message: "Request failed", data: null },
          500,
        );
      }
      if (url === "/transactions/tx-1") return updatedResponse();
      return jsonResponse(
        { code: 404, message: "Not found", data: null },
        404,
      );
    });
    const user = userEvent.setup();
    renderForm(EDIT_TRANSACTION);
    await openForm(user);

    expect(await screen.findByText("Unable to load categories.")).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: "Expense category" }),
    ).toHaveTextContent("Unavailable category");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
    expect(patchRequestBody(fetchMock)).toEqual({ amount: 250000 });
  });

  it("resets edit values on Cancel", async () => {
    stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      return jsonResponse(
        { code: 404, message: "Not found", data: null },
        404,
      );
    });
    const user = userEvent.setup();
    renderForm(EDIT_TRANSACTION);
    await openForm(user);

    await user.clear(screen.getByLabelText("Expense amount"));
    await user.type(screen.getByLabelText("Expense amount"), "999");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    await openForm(user);
    expect(screen.getByLabelText("Expense amount")).toHaveValue("250000");
  });

  it("edits a Gmail transfer without rewriting unchanged fields", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      if (url === "/transactions/gmail-tx-1") {
        return updatedResponse(GMAIL_TRANSACTION);
      }
      return jsonResponse(
        { code: 404, message: "Not found", data: null },
        404,
      );
    });
    const user = userEvent.setup();
    renderForm(GMAIL_TRANSACTION);
    await openForm(user);

    expect(
      screen.getByRole("dialog", { name: "Edit transfer" }),
    ).toBeVisible();
    expect(
      screen.getByText(/Update transferred funds\./),
    ).toHaveTextContent("Later Gmail syncs will not overwrite this row.");
    expect(screen.getByLabelText("Transfer amount")).toHaveValue("250000");
    expect(
      screen.getByText("Transfer rows default to Uncategorized."),
    ).toBeVisible();
    expect(screen.queryByRole("combobox", { name: /category/i })).toBeNull();
    expect(screen.getByRole("radio", { name: "Transfer" })).toBeChecked();
    expect(
      screen.getByText("SGD — Currency is fixed for this transaction."),
    ).toBeVisible();

    await user.clear(screen.getByLabelText("Transfer amount"));
    await user.type(screen.getByLabelText("Transfer amount"), "300000");
    expect(screen.getByText("Preview: $300.000")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Transaction updated"),
    );
    expect(patchRequestBody(fetchMock, "gmail-tx-1")).toEqual({
      amount: 300000,
    });
  });

  it("clears a legacy transfer category on save", async () => {
    const legacyTransfer: EditableTransaction = {
      ...GMAIL_TRANSACTION,
      categoryId: "cat-legacy",
    };
    const fetchMock = stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      if (url === "/transactions/gmail-tx-1") {
        return updatedResponse(legacyTransfer);
      }
      return jsonResponse(
        { code: 404, message: "Not found", data: null },
        404,
      );
    });
    const user = userEvent.setup();
    renderForm(legacyTransfer);
    await openForm(user);

    expect(screen.queryByRole("combobox", { name: /category/i })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Transaction updated"),
    );
    expect(patchRequestBody(fetchMock, "gmail-tx-1")).toEqual({
      amount: 250000,
      categoryId: null,
    });
  });

  it("preserves merchant through Gmail kind round trips", async () => {
    const gmailExpense: EditableTransaction = {
      ...GMAIL_TRANSACTION,
      kind: "expense",
      categoryId: "cat-food",
      amountFormatted: "Rp 250.000",
      currency: "IDR",
    };
    const fetchMock = stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      if (url === "/transactions/gmail-tx-1") {
        return updatedResponse(gmailExpense);
      }
      return jsonResponse(
        { code: 404, message: "Not found", data: null },
        404,
      );
    });
    const user = userEvent.setup();
    renderForm(gmailExpense);
    await openForm(user);

    await user.click(screen.getByRole("radio", { name: "Income" }));
    expect(screen.queryByLabelText("Merchant")).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Expense" }));
    expect(screen.getByLabelText("Merchant")).toHaveValue("Wallet top up");
    await user.click(screen.getByRole("radio", { name: "Transfer" }));
    expect(
      screen.getByText("Transfer rows default to Uncategorized."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Transaction updated"),
    );
    expect(patchRequestBody(fetchMock, "gmail-tx-1")).toEqual({
      amount: 250000,
      kind: "transfer",
      categoryId: null,
    });
  });

  it("changes a Gmail transfer to expense with a category", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      if (url === "/transactions/gmail-tx-1") {
        return updatedResponse(GMAIL_TRANSACTION);
      }
      return jsonResponse(
        { code: 404, message: "Not found", data: null },
        404,
      );
    });
    const user = userEvent.setup();
    renderForm(GMAIL_TRANSACTION);
    await openForm(user);

    await user.click(screen.getByRole("radio", { name: "Expense" }));
    await user.click(
      screen.getByRole("combobox", { name: "Expense category" }),
    );
    await user.click(await screen.findByRole("option", { name: "Food" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Transaction updated"),
    );
    expect(patchRequestBody(fetchMock, "gmail-tx-1")).toEqual({
      amount: 250000,
      kind: "expense",
      categoryId: "cat-food",
    });
  });

  it("clears an unverified category on kind switch without clearing merchant", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/categories") {
        return jsonResponse(
          { code: 500, message: "Request failed", data: null },
          500,
        );
      }
      if (url === "/transactions/tx-1") return updatedResponse();
      return jsonResponse(
        { code: 404, message: "Not found", data: null },
        404,
      );
    });
    const user = userEvent.setup();
    renderForm(EDIT_TRANSACTION);
    await openForm(user);

    await user.click(screen.getByRole("radio", { name: "Income" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Transaction updated"),
    );
    expect(patchRequestBody(fetchMock)).toEqual({
      amount: 250000,
      kind: "income",
      categoryId: null,
    });
  });

  it("edits a scheduled income occurrence without allowing kind changes", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      if (url === "/transactions/scheduled-tx-1") {
        return updatedResponse(SCHEDULED_TRANSACTION);
      }
      return jsonResponse(
        { code: 404, message: "Not found", data: null },
        404,
      );
    });
    const user = userEvent.setup();
    renderForm(SCHEDULED_TRANSACTION);
    await openForm(user);

    expect(
      screen.getByRole("dialog", { name: "Edit income" }),
    ).toBeVisible();
    expect(
      screen.getByText(/Update money received\./),
    ).toHaveTextContent(
      "This edits only this posted occurrence. Future occurrences and the schedule stay unchanged.",
    );
    expect(screen.getByRole("radio", { name: "Income" })).toBeChecked();
    expect(screen.queryByRole("radio", { name: "Expense" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Transfer" })).toBeNull();
    expect(screen.getByLabelText("Income amount")).toHaveValue("250000");

    await user.clear(screen.getByLabelText("Income amount"));
    await user.type(screen.getByLabelText("Income amount"), "300000");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Transaction updated"),
    );
    expect(patchRequestBody(fetchMock, "scheduled-tx-1")).toEqual({
      amount: 300000,
    });
  });

  it.each([{ desktop: true }, { desktop: false }])(
    "blocks dismissal while PATCH is pending (desktop=$desktop)",
    async ({ desktop }) => {
      mockMatchMedia(desktop);
      const gate = Promise.withResolvers<Response>();
      const fetchMock = stubFetch((url) => {
        if (url === "/categories") return categoriesResponse();
        if (url === "/transactions/tx-1") return gate.promise;
        return jsonResponse(
          { code: 404, message: "Not found", data: null },
          404,
        );
      });
      const user = userEvent.setup();
      renderForm(EDIT_TRANSACTION);
      await openForm(user);

      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(
          fetchMock.mock.calls.some((call) => call[1]?.method === "PATCH"),
        ).toBe(true),
      );
      const dialog = screen.getByRole("dialog", { name: "Edit expense" });
      expect(
        screen.getByRole("button", { name: "Save" }),
      ).toBeDisabled();
      expect(screen.queryByRole("button", { name: "Close" })).toBeNull();

      await user.keyboard("{Escape}");
      expect(dialog).toBeVisible();
      fireEvent.pointerDown(document.body);
      fireEvent.click(document.body);
      expect(dialog).toBeVisible();

      await act(async () => {
        gate.resolve(updatedResponse());
        await gate.promise;
      });
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(toastSuccess).toHaveBeenCalledWith("Transaction updated");
      expect(
        fetchMock.mock.calls.filter((call) => call[1]?.method === "PATCH"),
      ).toHaveLength(1);
    },
  );
});
