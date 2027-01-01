import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { GmailAccount } from "../api";
import { GmailForm } from "./gmail-form";

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: toastSuccess } }));

beforeEach(() => {
  toastSuccess.mockClear();
});

const ACCOUNT: GmailAccount = {
  id: "gmail-1",
  gmailAddress: "dev@gmail.com",
  status: "ok",
  lastAttemptAt: null,
  lastSuccessfulSyncAt: null,
  activeImportedTransactionCount: 0,
  failedMessageCount: 0,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function accountResponse(status = 201): Response {
  return jsonResponse(
    {
      code: status,
      message: status === 201 ? "Connected" : "Reconnected",
      data: { account: ACCOUNT },
    },
    status,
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

function Harness({ account = null }: { account?: GmailAccount | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open form
      </button>
      <GmailForm
        open={open}
        onOpenChange={setOpen}
        account={account}
      />
    </>
  );
}

function renderForm(account: GmailAccount | null = null) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <Harness account={account} />
    </QueryClientProvider>,
  );
  return queryClient;
}

async function openForm(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Open form" }));
  await screen.findByRole("dialog");
}

function requestBody(fetchMock: Mock, path: string) {
  const call = fetchMock.mock.calls.find(([input]) => input === path);
  const init = call?.[1] as RequestInit | undefined;
  return JSON.parse(String(init?.body));
}

describe("GmailForm", () => {
  it("lowercases the email, submits the password, and clears it after success", async () => {
    const fetchMock = stubFetch(() => accountResponse(201));
    const user = userEvent.setup();
    const queryClient = renderForm();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await openForm(user);

    await user.type(
      screen.getByLabelText("Gmail address"),
      "  Dev@Example.COM ",
    );
    await user.type(screen.getByLabelText("App password"), "abcd efgh");
    await user.click(screen.getByRole("button", { name: "Connect account" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Gmail account connected"),
    );
    expect(requestBody(fetchMock, "/gmail/accounts/connect")).toEqual({
      email: "dev@example.com",
      appPassword: "abcd efgh",
    });
    expect(
      invalidate.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey)),
    ).toEqual(
      expect.arrayContaining(
        ["gmail", "transactions", "balances", "cashflow", "reports"].map(
          (prefix) => JSON.stringify([prefix]),
        ),
      ),
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Connect Gmail account" }),
      ).not.toBeInTheDocument(),
    );

    await openForm(user);
    expect(screen.getByLabelText("App password")).toHaveValue("");
  });

  it("keeps a wrong app password inline, clears it, and does not log out", async () => {
    stubFetch(() =>
      jsonResponse(
        {
          code: 401,
          message: "Gmail IMAP authentication failed",
          data: { reason: "gmail_authentication_failed" },
        },
        401,
      ),
    );
    const listener = vi.fn();
    const controller = new AbortController();
    window.addEventListener("kas:unauthorized", listener, {
      signal: controller.signal,
    });
    const user = userEvent.setup();
    renderForm();

    try {
      await openForm(user);
      await user.type(screen.getByLabelText("Gmail address"), "dev@gmail.com");
      await user.type(screen.getByLabelText("App password"), "wrong-pass");
      await user.click(
        screen.getByRole("button", { name: "Connect account" }),
      );

      expect(
        await screen.findByText("Gmail IMAP authentication failed"),
      ).toBeVisible();
      expect(screen.getByLabelText("Gmail address")).toHaveValue(
        "dev@gmail.com",
      );
      expect(screen.getByLabelText("App password")).toHaveValue("");
      expect(
        screen.getByRole("dialog", { name: "Connect Gmail account" }),
      ).toBeVisible();
      expect(listener).not.toHaveBeenCalled();
      expect(toastSuccess).not.toHaveBeenCalled();
    } finally {
      controller.abort();
    }
  });

  it("reports a session 401 and requests the global logout", async () => {
    stubFetch(() =>
      jsonResponse(
        { code: 401, message: "Unauthorized", data: null },
        401,
      ),
    );
    const listener = vi.fn();
    const controller = new AbortController();
    window.addEventListener("kas:unauthorized", listener, {
      signal: controller.signal,
    });
    const user = userEvent.setup();
    renderForm();

    try {
      await openForm(user);
      await user.type(screen.getByLabelText("Gmail address"), "dev@gmail.com");
      await user.type(screen.getByLabelText("App password"), "abcd efgh");
      await user.click(
        screen.getByRole("button", { name: "Connect account" }),
      );

      expect(await screen.findByText("Unauthorized")).toBeVisible();
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      controller.abort();
    }
  });

  it("defaults the reconnect email and posts to the reconnect path", async () => {
    const fetchMock = stubFetch(() => accountResponse(200));
    const user = userEvent.setup();
    renderForm(ACCOUNT);

    await openForm(user);
    expect(
      screen.getByRole("dialog", { name: "Reconnect Gmail account" }),
    ).toBeVisible();
    expect(screen.getByLabelText("Gmail address")).toHaveValue(
      "dev@gmail.com",
    );
    expect(screen.getByLabelText("App password")).toHaveValue("");

    await user.type(screen.getByLabelText("App password"), "kp-2");
    await user.click(
      screen.getByRole("button", { name: "Reconnect account" }),
    );

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Gmail account reconnected"),
    );
    expect(
      requestBody(fetchMock, "/gmail/accounts/gmail-1/reconnect"),
    ).toEqual({ email: "dev@gmail.com", appPassword: "kp-2" });
  });

  it("blocks empty credentials before any request", async () => {
    const fetchMock = stubFetch(() => accountResponse(201));
    const user = userEvent.setup();
    renderForm();

    await openForm(user);
    await user.click(screen.getByRole("button", { name: "Connect account" }));

    expect(await screen.findByText("Enter the Gmail address")).toBeVisible();
    expect(screen.getByText("Enter the Google app password")).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
