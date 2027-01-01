import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { jsonResponse, stubFetch } from "@/test/fetch";
import type { Category, MerchantRule } from "../api";
import { MerchantRulesDialog } from "./merchant-rules-dialog";

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: toastSuccess } }));

beforeEach(() => {
  toastSuccess.mockClear();
});

const CATEGORY: Category = {
  id: "cat-food",
  name: "Food",
  kind: "expense",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
};

const RULES_PATH = "/categories/cat-food/merchant-rules";

function makeRule(id: string, merchant: string): MerchantRule {
  return {
    id,
    categoryId: CATEGORY.id,
    merchant,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  };
}

function rulesResponse(rules: readonly MerchantRule[]): Response {
  return jsonResponse({
    code: 200,
    message: "Merchant rules",
    data: { merchantRules: rules },
  });
}

function ruleResponse(rule: MerchantRule, status = 201): Response {
  return jsonResponse(
    {
      code: status,
      message: status === 201 ? "Merchant rule created" : "Merchant rule updated",
      data: { merchantRule: rule },
    },
    status,
  );
}

function errorResponse(
  status: number,
  message: string,
  reason?: string,
): Response {
  return jsonResponse(
    {
      code: status,
      message,
      data: { reason: reason ?? null, issues: [] },
    },
    status,
  );
}

type RecordedCall = {
  url: string;
  method: string;
  body: string | null;
};

function recordedCalls(fetchMock: Mock): RecordedCall[] {
  return fetchMock.mock.calls.map(([input, init]) => {
    const request = init as RequestInit | undefined;
    return {
      url: String(input),
      method: request?.method ?? "GET",
      body: typeof request?.body === "string" ? request.body : null,
    };
  });
}

function callsFor(
  fetchMock: Mock,
  url: string,
  method = "GET",
): RecordedCall[] {
  return recordedCalls(fetchMock).filter(
    (call) => call.url === url && call.method === method,
  );
}

function Harness({ category }: { category: Category | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open rules
      </button>
      <MerchantRulesDialog
        open={open}
        onOpenChange={setOpen}
        category={category}
      />
    </>
  );
}

function renderDialog(category: Category | null = CATEGORY) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <Harness category={category} />
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return queryClient;
}

async function openDialog(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Open rules" }));
  return screen.findByRole("dialog", { name: "Merchant rules" });
}

describe("MerchantRulesDialog querying", () => {
  it("fetches only on open", async () => {
    const fetchMock = stubFetch(() => rulesResponse([]));
    const user = userEvent.setup();
    renderDialog();

    expect(fetchMock).not.toHaveBeenCalled();

    await openDialog(user);

    expect(await screen.findByText("No merchant rules yet")).toBeVisible();
    expect(callsFor(fetchMock, RULES_PATH)).toHaveLength(1);
  });

  it("shows a loading skeleton while rules load", async () => {
    const pending = Promise.withResolvers<Response>();
    stubFetch(() => pending.promise);
    const user = userEvent.setup();
    renderDialog();

    await openDialog(user);

    const loading = await screen.findByLabelText("Loading merchant rules");
    expect(loading).toHaveAttribute("aria-busy", "true");
    expect(loading.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(3);

    await act(async () => {
      pending.resolve(rulesResponse([]));
    });

    expect(await screen.findByText("No merchant rules yet")).toBeVisible();
  });

  it("lists many rules", async () => {
    const rules = Array.from({ length: 24 }, (_, index) => {
      const label = String(index + 1).padStart(2, "0");
      return makeRule(`rule-${label}`, `Merchant ${label}`);
    });
    stubFetch(() => rulesResponse(rules));
    const user = userEvent.setup();
    renderDialog();

    await openDialog(user);

    const list = await screen.findByRole("list", { name: "Merchant rules" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(24);
    expect(within(list).getByText("Merchant 01")).toBeVisible();
    expect(within(list).getByText("Merchant 24")).toBeVisible();
    const editButton = screen.getByRole("button", {
      name: "Edit Merchant 24",
    });
    expect(editButton).toBeVisible();
    expect(editButton).toHaveAttribute("data-variant", "ghost");
    expect(editButton).toHaveAttribute("title", "Edit Merchant 24");
    expect(editButton.querySelector("svg")).not.toBeNull();
    const deleteButton = screen.getByRole("button", {
      name: "Delete Merchant 24",
    });
    expect(deleteButton).toBeVisible();
    expect(deleteButton).toHaveAttribute("data-variant", "ghost");
    expect(deleteButton).toHaveClass("text-negative");
    expect(deleteButton.querySelector("svg")).not.toBeNull();
  });

  it("shows the list error and retries successfully", async () => {
    let failing = true;
    const fetchMock = stubFetch(() =>
      failing
        ? errorResponse(500, "Server exploded")
        : rulesResponse([makeRule("rule-1", "Naspad Suhat")]),
    );
    const user = userEvent.setup();
    renderDialog();

    await openDialog(user);

    expect(
      await screen.findByText("Unable to load merchant rules"),
    ).toBeVisible();

    failing = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Naspad Suhat")).toBeVisible();
    expect(callsFor(fetchMock, RULES_PATH)).toHaveLength(2);
  });

  it("does not request rules when opened without a category", async () => {
    const fetchMock = stubFetch(() => rulesResponse([]));
    const user = userEvent.setup();
    renderDialog(null);

    await openDialog(user);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("MerchantRulesDialog validation", () => {
  it("rejects a blank merchant without posting", async () => {
    const fetchMock = stubFetch(() => rulesResponse([]));
    const user = userEvent.setup();
    renderDialog();

    await openDialog(user);
    await screen.findByText("No merchant rules yet");

    await user.click(screen.getByRole("button", { name: "Add rule" }));

    expect(await screen.findByText("Enter a merchant")).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalledWith(
      RULES_PATH,
      expect.objectContaining({ method: "POST" }),
    );
    expect(callsFor(fetchMock, RULES_PATH, "POST")).toHaveLength(0);
  });
});

describe("MerchantRulesDialog creation", () => {
  it("posts a trimmed merchant, toasts, and resets", async () => {
    const created = makeRule("rule-new", "Naspad Suhat");
    const fetchMock = stubFetch((url, init) => {
      if (url !== RULES_PATH) {
        return errorResponse(500, `Unexpected ${url}`);
      }
      if (init.method === "POST") {
        return ruleResponse(created);
      }
      return rulesResponse([]);
    });
    const user = userEvent.setup();
    renderDialog();

    await openDialog(user);
    await screen.findByText("No merchant rules yet");

    await user.type(screen.getByLabelText("Merchant"), "  Naspad Suhat  ");
    await user.click(screen.getByRole("button", { name: "Add rule" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Merchant rule created"),
    );

    const posts = callsFor(fetchMock, RULES_PATH, "POST");
    expect(posts).toHaveLength(1);
    expect(JSON.parse(String(posts[0].body))).toEqual({
      merchant: "Naspad Suhat",
    });

    await waitFor(() =>
      expect(screen.getByLabelText("Merchant")).toHaveValue(""),
    );
    expect(screen.getByRole("button", { name: "Add rule" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Cancel" }),
    ).not.toBeInTheDocument();
  });
});

describe("MerchantRulesDialog editing", () => {
  it("patches the edited rule and toasts", async () => {
    const existing = makeRule("rule-1", "Warung A");
    const updated = makeRule("rule-1", "Warung A Updated");
    const fetchMock = stubFetch((url, init) => {
      if (url === `${RULES_PATH}/rule-1` && init.method === "PATCH") {
        return ruleResponse(updated, 200);
      }
      if (url === RULES_PATH) {
        return rulesResponse([existing]);
      }
      return errorResponse(500, `Unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderDialog();

    await openDialog(user);
    await user.click(
      await screen.findByRole("button", { name: "Edit Warung A" }),
    );

    const input = screen.getByLabelText("Merchant");
    expect(input).toHaveValue("Warung A");
    expect(screen.getByRole("button", { name: "Save" })).toBeVisible();

    await user.clear(input);
    await user.type(input, "  Warung A Updated  ");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Merchant rule updated"),
    );

    const patches = callsFor(fetchMock, `${RULES_PATH}/rule-1`, "PATCH");
    expect(patches).toHaveLength(1);
    expect(JSON.parse(String(patches[0].body))).toEqual({
      merchant: "Warung A Updated",
    });

    expect(screen.getByRole("button", { name: "Add rule" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
  });
});

describe("MerchantRulesDialog deletion", () => {
  it("cancels delete, then confirms the exact delete request", async () => {
    const existing = makeRule("rule-1", "Warung A");
    let deleted = false;
    const fetchMock = stubFetch((url, init) => {
      if (url === `${RULES_PATH}/rule-1` && init.method === "DELETE") {
        deleted = true;
        return jsonResponse({
          code: 200,
          message: "Merchant rule deleted",
          data: null,
        });
      }
      if (url === RULES_PATH) {
        return rulesResponse(deleted ? [] : [existing]);
      }
      return errorResponse(500, `Unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderDialog();

    await openDialog(user);
    await user.click(
      await screen.findByRole("button", { name: "Delete Warung A" }),
    );

    expect(
      screen.getByRole("button", { name: "Confirm delete" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      screen.queryByRole("button", { name: "Confirm delete" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Warung A")).toBeVisible();
    expect(callsFor(fetchMock, `${RULES_PATH}/rule-1`, "DELETE")).toHaveLength(
      0,
    );

    await user.click(
      screen.getByRole("button", { name: "Delete Warung A" }),
    );
    await user.click(screen.getByRole("button", { name: "Confirm delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Merchant rule deleted"),
    );
    expect(callsFor(fetchMock, `${RULES_PATH}/rule-1`, "DELETE")).toHaveLength(
      1,
    );
    expect(await screen.findByText("No merchant rules yet")).toBeVisible();
  });
});

describe("MerchantRulesDialog duplicate handling", () => {
  it("maps merchant_rule_taken to the field and keeps the dialog open", async () => {
    const fetchMock = stubFetch((url, init) => {
      if (url !== RULES_PATH) {
        return errorResponse(500, `Unexpected ${url}`);
      }
      if (init.method === "POST") {
        return errorResponse(
          409,
          "Merchant rule already exists",
          "merchant_rule_taken",
        );
      }
      return rulesResponse([]);
    });
    const user = userEvent.setup();
    renderDialog();

    await openDialog(user);
    await screen.findByText("No merchant rules yet");

    await user.type(screen.getByLabelText("Merchant"), "Naspad Suhat");
    await user.click(screen.getByRole("button", { name: "Add rule" }));

    expect(
      await screen.findByText("Merchant rule already exists"),
    ).toBeVisible();

    const input = screen.getByLabelText("Merchant");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveValue("Naspad Suhat");
    expect(
      screen.getByRole("dialog", { name: "Merchant rules" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Add rule" })).toBeVisible();
    expect(toastSuccess).not.toHaveBeenCalled();

    const posts = callsFor(fetchMock, RULES_PATH, "POST");
    expect(posts).toHaveLength(1);
    expect(JSON.parse(String(posts[0].body))).toEqual({
      merchant: "Naspad Suhat",
    });
  });
});
