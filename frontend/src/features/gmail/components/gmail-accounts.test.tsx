import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { formatDate, formatTime } from "@/lib/format";
import type { GmailAccount } from "../api";
import { GmailAccounts } from "./gmail-accounts";

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: toastSuccess } }));

beforeEach(() => {
  toastSuccess.mockClear();
});

const TIMEZONE = "Asia/Jakarta";

const ACCOUNTS: GmailAccount[] = [
  {
    id: "gmail-ok",
    gmailAddress: "primary@gmail.com",
    status: "ok",
    lastAttemptAt: "2026-12-20T03:04:00Z",
    lastSuccessfulSyncAt: "2026-12-20T03:05:00Z",
    activeImportedTransactionCount: 12,
    failedMessageCount: 1,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-20T03:05:00Z",
  },
  {
    id: "gmail-syncing",
    gmailAddress: "sync@gmail.com",
    status: "syncing",
    lastAttemptAt: "2026-12-21T03:04:00Z",
    lastSuccessfulSyncAt: null,
    activeImportedTransactionCount: 0,
    failedMessageCount: 0,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-21T03:04:00Z",
  },
  {
    id: "gmail-error",
    gmailAddress: "error@gmail.com",
    status: "error",
    lastAttemptAt: null,
    lastSuccessfulSyncAt: null,
    activeImportedTransactionCount: 3,
    failedMessageCount: 2,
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

function accountsResponse(): Response {
  return jsonResponse({
    code: 200,
    message: "OK",
    data: { accounts: ACCOUNTS },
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

function renderCard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <GmailAccounts timezone={TIMEZONE} />
    </QueryClientProvider>,
  );
  return queryClient;
}

function invalidatedKeys(spy: Mock) {
  return spy.mock.calls.map((call) =>
    JSON.stringify(call[0]?.queryKey),
  );
}

describe("GmailAccounts", () => {
  it("renders credential status, timestamps in the user timezone, and null copy", async () => {
    stubFetch(() => accountsResponse());
    renderCard();

    expect(await screen.findByText("primary@gmail.com")).toBeVisible();
    expect(screen.getByTestId("gmail-status-gmail-ok")).toHaveTextContent(
      "Credential saved",
    );
    expect(screen.getByTestId("gmail-status-gmail-syncing")).toHaveTextContent(
      "Syncing",
    );
    expect(screen.getByTestId("gmail-status-gmail-error")).toHaveTextContent(
      "Needs attention",
    );

    const attempt = `Last attempt: ${formatDate(
      "2026-12-20T03:04:00Z",
      TIMEZONE,
    )} ${formatTime("2026-12-20T03:04:00Z", TIMEZONE)}`;
    const success = `Last successful sync: ${formatDate(
      "2026-12-20T03:05:00Z",
      TIMEZONE,
    )} ${formatTime("2026-12-20T03:05:00Z", TIMEZONE)}`;
    expect(screen.getByText(attempt)).toBeVisible();
    expect(screen.getByText(success)).toBeVisible();
    expect(
      screen.getAllByText("Last successful sync: No successful sync yet"),
    ).toHaveLength(2);
    expect(
      screen.getByText("Last attempt: No sync attempts yet"),
    ).toBeVisible();
    expect(
      screen.getByText(/A saved credential does not prove a sync/),
    ).toBeVisible();
    expect(
      screen.getByText("Checks Gmail automatically every minute"),
    ).toBeVisible();
    expect(screen.getByTestId("gmail-counts-gmail-ok")).toHaveTextContent(
      "For this address 12 active imported · 1 failed messages (all time)",
    );
    expect(
      screen.getByTestId("gmail-counts-gmail-syncing"),
    ).toHaveTextContent(
      "For this address 0 active imported · 0 failed messages (all time)",
    );
  });

  it("keeps header copy full width and puts actions in a content row", async () => {
    stubFetch(() => accountsResponse());
    renderCard();
    await screen.findByText("primary@gmail.com");

    const header = screen
      .getByText(/A saved credential does not prove a sync/)
      .closest('[data-slot="card-header"]');
    expect(header).not.toBeNull();
    expect(
      document.querySelector('[data-slot="card-action"]'),
    ).toBeNull();
    expect(
      (header as HTMLElement).querySelector("button"),
    ).toBeNull();

    const toolbar = screen.getByRole("button", { name: "Check status" })
      .parentElement;
    expect(toolbar).toHaveClass("flex", "flex-wrap", "gap-2", "md:justify-end");
    expect(
      toolbar?.querySelector("button")?.className,
    ).toContain("h-11");
  });

  it("refreshes the status by invalidating every affected query", async () => {
    const fetchMock = stubFetch(() => accountsResponse());
    const user = userEvent.setup();
    const queryClient = renderCard();
    await screen.findByText("primary@gmail.com");
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await user.click(screen.getByRole("button", { name: "Check status" }));

    await waitFor(() =>
      expect(invalidatedKeys(invalidate)).toEqual(
        expect.arrayContaining(
          ["gmail", "transactions", "balances", "cashflow", "reports"].map(
            (prefix) => JSON.stringify([prefix]),
          ),
        ),
      ),
    );
    expect(
      fetchMock.mock.calls.every(
        ([, init]) =>
          ((init as RequestInit | undefined)?.method ?? "GET") === "GET",
      ),
    ).toBe(true);
  });

  it("disconnects only after confirmation", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/gmail/accounts/gmail-ok") {
        return jsonResponse({ code: 200, message: "Disconnected", data: null });
      }
      return accountsResponse();
    });
    const user = userEvent.setup();
    const queryClient = renderCard();
    await screen.findByText("primary@gmail.com");
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await user.click(
      screen.getByRole("button", { name: "Disconnect primary@gmail.com" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Disconnect Gmail account" }),
    ).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/gmail/accounts/gmail-ok",
      expect.anything(),
    );

    await user.click(
      screen.getByRole("button", { name: /^Disconnect$/ }),
    );

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Gmail account disconnected"),
    );
    const deleteCall = fetchMock.mock.calls.find(
      ([input]) => input === "/gmail/accounts/gmail-ok",
    );
    expect((deleteCall?.[1] as RequestInit | undefined)?.method).toBe(
      "DELETE",
    );
    expect(invalidatedKeys(invalidate)).toEqual(
      expect.arrayContaining(
        ["gmail", "transactions", "balances", "cashflow", "reports"].map(
          (prefix) => JSON.stringify([prefix]),
        ),
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Disconnect Gmail account" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("opens reconnect with the account email prefilled", async () => {
    stubFetch(() => accountsResponse());
    const user = userEvent.setup();
    renderCard();
    await screen.findByText("primary@gmail.com");

    await user.click(
      screen.getByRole("button", { name: "Reconnect primary@gmail.com" }),
    );

    expect(
      await screen.findByRole("dialog", { name: "Reconnect Gmail account" }),
    ).toBeVisible();
    expect(screen.getByLabelText("Gmail address")).toHaveValue(
      "primary@gmail.com",
    );
    expect(screen.getByLabelText("App password")).toHaveValue("");
  });

  it("shows the connect action on an empty list", async () => {
    stubFetch(() =>
      jsonResponse({ code: 200, message: "OK", data: { accounts: [] } }),
    );
    renderCard();

    expect(await screen.findByText("No Gmail accounts yet")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Connect Gmail account" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Connect Gmail to import transactions automatically.",
      ),
    ).toBeVisible();
  });
});
