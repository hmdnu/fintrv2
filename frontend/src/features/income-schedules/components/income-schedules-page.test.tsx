import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppToaster } from "@/components/shared/app-toaster";
import { ThemeProvider } from "@/components/shared/theme-provider";
import type { IncomeSchedule } from "../api";
import IncomeSchedulesPage from "./income-schedules-page";

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: vi.fn() },
  Toaster: () => null,
}));

const MISSED_TOOLTIP =
  "Due occurrences older than five minutes without a transaction, since the last schedule update. Today's due payout can still post on the next cron run; earlier-day history is report-only with no catch-up.";

beforeEach(() => {
  toastSuccess.mockClear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-27T12:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

const USER = {
  id: "user-1",
  email: "user@example.com",
  timezone: "Asia/Jakarta",
};

const CATEGORIES = [
  {
    id: "cat-salary",
    name: "Salary",
    kind: "income",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  },
];

const SCHEDULES: readonly IncomeSchedule[] = [
  {
    id: "sched-1",
    categoryId: "cat-salary",
    amount: 8000000,
    amountFormatted: "Rp 8.000.000",
    currency: "IDR",
    description: "Monthly salary",
    dayOfMonth: 25,
    timeOfDay: "08:00",
    nextPostingAt: "2026-12-25T01:00:00.000Z",
    missedOccurrenceCount: 0,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  },
  {
    id: "sched-2",
    categoryId: null,
    amount: 1500000,
    amountFormatted: "Rp 1.500.000",
    currency: "IDR",
    description: "Side project",
    dayOfMonth: 1,
    timeOfDay: "09:00",
    nextPostingAt: null,
    missedOccurrenceCount: 2,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  },
];

const FUTURE_SCHEDULE: IncomeSchedule = {
  id: "sched-3",
  categoryId: "cat-salary",
  amount: 4000000,
  amountFormatted: "Rp 4.000.000",
  currency: "IDR",
  description: "Quarterly bonus",
  dayOfMonth: 25,
  timeOfDay: "08:00",
  nextPostingAt: "2027-01-25T01:00:00.000Z",
  missedOccurrenceCount: 0,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
};

const NOW_SCHEDULE: IncomeSchedule = {
  ...FUTURE_SCHEDULE,
  id: "sched-4",
  description: "Due right now",
  nextPostingAt: "2026-12-27T12:00:00.000Z",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type FetchHandler = (
  url: string,
  init: RequestInit,
) => Response | Promise<Response>;

function stubFetch(handler: FetchHandler) {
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
      calls.push({
        url,
        method,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return handler(url, init ?? {});
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

function installFetch(options: {
  schedules?: readonly IncomeSchedule[];
  categoriesFail?: boolean;
  listFailOnce?: boolean;
  deleteResponse?: () => Response;
} = {}) {
  let listRequests = 0;
  let deleted = false;
  return stubFetch((url, init) => {
    const method = init.method ?? "GET";

    if (url === "/auth/me") {
      return jsonResponse({ code: 200, message: "OK", data: { user: USER } });
    }

    if (url === "/categories") {
      if (options.categoriesFail) {
        return jsonResponse(
          { code: 500, message: "Broken", data: null },
          500,
        );
      }
      return jsonResponse({
        code: 200,
        message: "OK",
        data: { categories: CATEGORIES },
      });
    }

    if (url.startsWith("/income-schedules")) {
      if (method === "DELETE") {
        if (options.deleteResponse) return options.deleteResponse();
        deleted = true;
        return jsonResponse({ code: 200, message: "Deleted", data: null });
      }

      listRequests += 1;
      if (options.listFailOnce && listRequests === 1) {
        return jsonResponse({ code: 500, message: "Broken", data: null }, 500);
      }

      const schedules = options.schedules ?? SCHEDULES;
      return jsonResponse({
        code: 200,
        message: "OK",
        data: {
          schedules: deleted
            ? schedules.filter((schedule) => schedule.id !== "sched-1")
            : schedules,
        },
      });
    }

    return jsonResponse({ code: 404, message: "Not found", data: null }, 404);
  });
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <IncomeSchedulesPage />
        <AppToaster />
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return queryClient;
}

describe("IncomeSchedulesPage", () => {
  it("renders description, category, signed amount, and configured day and time", async () => {
    installFetch();
    renderPage();

    expect(await screen.findByText("Monthly salary")).toBeVisible();
    expect(screen.getByText("Side project")).toBeVisible();
    expect(screen.getByText(/Salary · Day 25 at 08:00/)).toBeVisible();
    expect(screen.getByText(/Uncategorized · Day 1 at 09:00/)).toBeVisible();
    expect(
      screen.getByText((content) => content === "+Rp 8.000.000"),
    ).toBeVisible();
    expect(
      screen.getByText((content) => content === "+Rp 1.500.000"),
    ).toBeVisible();
    const editButton = screen.getByRole("button", {
      name: "Edit Monthly salary",
    });
    const deleteButton = screen.getByRole("button", {
      name: "Delete Monthly salary",
    });
    expect(editButton).toBeVisible();
    expect(editButton).toHaveAttribute("title", "Edit Monthly salary");
    expect(editButton.querySelector("svg")).not.toBeNull();
    expect(deleteButton).toBeVisible();
    expect(deleteButton).toHaveAttribute("title", "Delete Monthly salary");
    expect(deleteButton.querySelector("svg")).not.toBeNull();
  });

  it("renders ghost edit and negative delete row actions", async () => {
    installFetch();
    renderPage();
    await screen.findByText("Monthly salary");

    const editButton = screen.getByRole("button", {
      name: "Edit Monthly salary",
    });
    const deleteButton = screen.getByRole("button", {
      name: "Delete Monthly salary",
    });
    expect(editButton).toHaveAttribute("data-variant", "ghost");
    expect(editButton).toHaveClass("size-11", "md:size-8");
    expect(editButton).not.toHaveClass("bg-primary");
    expect(deleteButton).toHaveAttribute("data-variant", "ghost");
    expect(deleteButton).toHaveClass("text-negative", "size-11", "md:size-8");
  });

  it("renders Due now for a past or current-day payout", async () => {
    installFetch({ schedules: [SCHEDULES[0]!, NOW_SCHEDULE] });
    renderPage();

    expect(await screen.findByText("Monthly salary")).toBeVisible();
    expect(screen.getAllByText("Due now")).toHaveLength(2);
    expect(screen.queryByText(/^Next: /)).not.toBeInTheDocument();
  });

  it("renders a future payout with the user's timezone", async () => {
    installFetch({ schedules: [FUTURE_SCHEDULE] });
    renderPage();

    expect(await screen.findByText("Quarterly bonus")).toBeVisible();
    expect(screen.getByText("Next: 25 Jan 2027, 08:00")).toBeVisible();
    expect(screen.queryByText("Due now")).not.toBeInTheDocument();
  });

  it("renders Next payout unavailable when the next payout is null", async () => {
    installFetch({ schedules: [SCHEDULES[1]!] });
    renderPage();

    expect(await screen.findByText("Side project")).toBeVisible();
    expect(screen.getByText("Next payout unavailable")).toBeVisible();
  });

  it("renders a destructive missed badge with the grace-period tooltip", async () => {
    installFetch({ schedules: [SCHEDULES[0]!, SCHEDULES[1]!] });
    renderPage();

    await screen.findByText("Monthly salary");
    const badge = screen.getByText("2 missed since last update");
    expect(badge).toBeVisible();
    expect(badge).toHaveAttribute("data-variant", "destructive");
    expect(badge).toHaveAttribute("title", MISSED_TOOLTIP);
    expect(screen.getAllByText(/missed since last update/)).toHaveLength(1);
  });

  it("falls back to Uncategorized without blanking the list when categories fail", async () => {
    installFetch({ categoriesFail: true });
    renderPage();

    expect(await screen.findByText("Monthly salary")).toBeVisible();
    expect(screen.getByText("Side project")).toBeVisible();
    expect(screen.getAllByText(/Uncategorized ·/).length).toBe(2);
  });

  it("offers an Add schedule action when the list is empty", async () => {
    installFetch({ schedules: [] });
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("No schedules yet")).toBeVisible();
    const addButtons = screen.getAllByRole("button", {
      name: "Add schedule",
    });
    expect(addButtons).toHaveLength(2);
    const emptyAction = addButtons.at(1);
    expect(emptyAction).toBeDefined();
    if (emptyAction) await user.click(emptyAction);

    expect(
      await screen.findByRole("dialog", { name: "Add schedule" }),
    ).toBeVisible();
  });

  it("retries a failed list inline", async () => {
    installFetch({ listFailOnce: true });
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("Unable to load schedules")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Monthly salary")).toBeVisible();
  });

  it("deletes after confirmation, toasts, and invalidates the schedule list", async () => {
    const { calls } = installFetch();
    const user = userEvent.setup();
    const queryClient = renderPage();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await screen.findByText("Monthly salary");

    await user.click(
      screen.getByRole("button", { name: "Delete Monthly salary" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Delete schedule",
    });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Schedule deleted"),
    );
    expect(
      calls.find(
        (call) =>
          call.url === "/income-schedules/sched-1" && call.method === "DELETE",
      ),
    ).toBeDefined();
    expect(
      invalidate.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey)),
    ).toEqual(expect.arrayContaining([JSON.stringify(["income-schedules"])]));
    await waitFor(() =>
      expect(screen.queryByText("Monthly salary")).not.toBeInTheDocument(),
    );
  });

  it("keeps the dialog open with the delete error on failure", async () => {
    installFetch({
      deleteResponse: () =>
        jsonResponse(
          { code: 400, message: "Unable to delete now", data: null },
          400,
        ),
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Monthly salary");

    await user.click(
      screen.getByRole("button", { name: "Delete Monthly salary" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Delete schedule",
    });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await screen.findByText("Unable to delete now")).toBeVisible();
    expect(screen.getByRole("dialog", { name: "Delete schedule" })).toBeVisible();
    expect(screen.getByText("Monthly salary")).toBeVisible();
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
