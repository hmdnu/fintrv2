import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { IncomeSchedule } from "../api";
import { IncomeScheduleForm } from "./income-schedule-form";

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: toastSuccess } }));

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

const EDIT_SCHEDULE: IncomeSchedule = {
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
    data: { categories: CATEGORIES },
  });
}

function scheduleResponse(
  schedule: IncomeSchedule = EDIT_SCHEDULE,
  status = 201,
): Response {
  return jsonResponse(
    {
      code: status,
      message: status === 201 ? "Created" : "Updated",
      data: { schedule },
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

function stubSuccess(): Mock {
  return stubFetch((url, init) => {
    if (url === "/categories") return categoriesResponse();
    if (init.method === "PATCH") return scheduleResponse(EDIT_SCHEDULE, 200);
    return scheduleResponse();
  });
}

function writeCalls(fetchMock: Mock) {
  return fetchMock.mock.calls.filter((call) => {
    const init = call[1];
    return (
      typeof init === "object" &&
      init !== null &&
      "method" in init &&
      init.method !== "GET"
    );
  });
}

function requestBody(fetchMock: Mock, path: string, method: string) {
  const call = fetchMock.mock.calls.find(
    ([input, init]) =>
      input === path && (init as RequestInit | undefined)?.method === method,
  ) as [RequestInfo | URL, RequestInit] | undefined;
  if (!call) throw new Error(`Missing ${method} ${path} request`);
  return JSON.parse(String(call[1].body)) as Record<string, unknown>;
}

function Harness({ schedule = null }: { schedule?: IncomeSchedule | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open form
      </button>
      <IncomeScheduleForm
        open={open}
        onOpenChange={setOpen}
        timezone="Asia/Jakarta"
        schedule={schedule}
      />
    </>
  );
}

function renderForm(schedule: IncomeSchedule | null = null) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <Harness schedule={schedule} />
    </QueryClientProvider>,
  );
  return queryClient;
}

async function openForm(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Open form" }));
  await screen.findByRole("dialog");
}

describe("IncomeScheduleForm defaults and copy", () => {
  it("defaults create values, the short-month copy, and the timezone copy", async () => {
    stubSuccess();
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    expect(
      screen.getByRole("dialog", { name: "Add schedule" }),
    ).toBeVisible();
    expect(screen.getByLabelText("Description")).toHaveValue("");
    expect(screen.getByLabelText("Amount")).toHaveValue("");
    expect(screen.getByLabelText("Day of month")).toHaveValue(1);
    expect(screen.getByLabelText("Time")).toHaveValue("09:00");
    expect(
      screen.getByText(
        "If the selected day does not exist, posting occurs on the last day of that month.",
      ),
    ).toBeVisible();
    expect(screen.getByText("Timezone: Asia/Jakarta")).toBeVisible();
    expect(
      screen.queryByText(/next occurrence/i),
    ).not.toBeInTheDocument();
  });
});

describe("IncomeScheduleForm validation", () => {
  it("rejects a day outside 1 to 31 without sending a request", async () => {
    const fetchMock = stubSuccess();
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Description"), "Freelance");
    await user.type(screen.getByLabelText("Amount"), "1000000");
    fireEvent.change(screen.getByLabelText("Day of month"), {
      target: { value: "32" },
    });
    await user.click(screen.getByRole("button", { name: "Save schedule" }));

    expect(
      await screen.findByText("Day must be between 1 and 31"),
    ).toBeVisible();
    expect(screen.getByLabelText("Day of month")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    fireEvent.change(screen.getByLabelText("Day of month"), {
      target: { value: "0" },
    });
    await user.click(screen.getByRole("button", { name: "Save schedule" }));
    expect(
      await screen.findByText("Day must be between 1 and 31"),
    ).toBeVisible();
    expect(writeCalls(fetchMock)).toHaveLength(0);
  });

  it("rejects a missing or malformed time without sending a request", async () => {
    const fetchMock = stubSuccess();
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.type(screen.getByLabelText("Description"), "Freelance");
    await user.type(screen.getByLabelText("Amount"), "1000000");
    fireEvent.change(screen.getByLabelText("Time"), {
      target: { value: "" },
    });
    await user.click(screen.getByRole("button", { name: "Save schedule" }));

    expect(
      await screen.findByText("Choose a valid time (HH:mm)"),
    ).toBeVisible();
    expect(writeCalls(fetchMock)).toHaveLength(0);
  });
});

describe("IncomeScheduleForm categories", () => {
  it("offers only income categories with the none sentinel", async () => {
    stubSuccess();
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    expect(screen.getByText("Only income categories are shown.")).toBeVisible();

    await user.click(screen.getByRole("combobox", { name: "Category" }));
    expect(await screen.findByRole("option", { name: "Salary" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Food" })).toBeNull();
    expect(
      screen.getByRole("option", { name: "Uncategorized" }),
    ).toBeVisible();
  });

  it("searches category names and selects with the keyboard", async () => {
    stubSuccess();
    const user = userEvent.setup();
    renderForm();
    await openForm(user);

    await user.click(screen.getByRole("combobox", { name: "Category" }));
    const search = await screen.findByRole("combobox", {
      name: "Search categories",
    });
    expect(search).toHaveFocus();

    await user.type(search, "foo");
    expect(screen.getByText("No matching categories")).toBeVisible();

    await user.clear(search);
    await user.keyboard("{End}{Enter}");
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveTextContent(
      "Salary",
    );
  });
});

describe("IncomeScheduleForm submission", () => {
  it("posts the create payload with IDR and the local time unshifted", async () => {
    const fetchMock = stubSuccess();
    const user = userEvent.setup();
    const queryClient = renderForm();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await openForm(user);

    await user.type(screen.getByLabelText("Description"), "Freelance");
    await user.type(screen.getByLabelText("Amount"), "250000");
    await user.click(screen.getByRole("combobox", { name: "Category" }));
    await user.click(await screen.findByRole("option", { name: "Salary" }));
    fireEvent.change(screen.getByLabelText("Day of month"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getByLabelText("Time"), {
      target: { value: "09:30" },
    });
    expect(screen.getByText("Preview: Rp 250.000")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save schedule" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Schedule created"),
    );
    expect(requestBody(fetchMock, "/income-schedules", "POST")).toEqual({
      description: "Freelance",
      amount: 250000,
      currency: "IDR",
      categoryId: "cat-salary",
      dayOfMonth: 5,
      timeOfDay: "09:30",
    });
    expect(
      invalidate.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey)),
    ).toEqual(expect.arrayContaining([JSON.stringify(["income-schedules"])]));

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("prefills an edit, patches it, and resets on every open", async () => {
    const fetchMock = stubSuccess();
    const user = userEvent.setup();
    renderForm(EDIT_SCHEDULE);
    await openForm(user);

    expect(
      screen.getByRole("dialog", { name: "Edit schedule" }),
    ).toBeVisible();
    expect(screen.getByLabelText("Description")).toHaveValue("Monthly salary");
    expect(screen.getByLabelText("Amount")).toHaveValue("8000000");
    expect(screen.getByLabelText("Day of month")).toHaveValue(25);
    expect(screen.getByLabelText("Time")).toHaveValue("08:00");
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveTextContent(
      "Salary",
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeVisible();

    await user.clear(screen.getByLabelText("Description"));
    await user.type(screen.getByLabelText("Description"), "Updated salary");
    fireEvent.change(screen.getByLabelText("Day of month"), {
      target: { value: "28" },
    });
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Schedule updated"),
    );
    expect(
      requestBody(fetchMock, "/income-schedules/sched-1", "PATCH"),
    ).toEqual({
      description: "Updated salary",
      amount: 8000000,
      currency: "IDR",
      categoryId: "cat-salary",
      dayOfMonth: 28,
      timeOfDay: "08:00",
    });

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await openForm(user);
    expect(screen.getByLabelText("Description")).toHaveValue("Monthly salary");
    expect(screen.getByLabelText("Day of month")).toHaveValue(25);
  });

  it("retains input and shows an invalid category error", async () => {
    stubFetch((url) => {
      if (url === "/categories") return categoriesResponse();
      return jsonResponse(
        {
          code: 400,
          message: "Choose an income category",
          data: {
            reason: "invalid_category",
            issues: [
              {
                code: "custom",
                path: ["categoryId"],
                message: "Choose an income category",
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

    await user.type(screen.getByLabelText("Description"), "Freelance");
    await user.type(screen.getByLabelText("Amount"), "250000");
    await user.click(screen.getByRole("button", { name: "Save schedule" }));

    expect(
      await screen.findByText("Choose an income category"),
    ).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByLabelText("Description")).toHaveValue("Freelance");
    expect(screen.getByLabelText("Amount")).toHaveValue("250000");
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
