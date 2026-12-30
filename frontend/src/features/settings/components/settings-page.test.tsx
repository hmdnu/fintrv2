import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { AppToaster } from "@/components/shared/app-toaster";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { jsonResponse, stubFetch, type FetchHandler } from "@/test/fetch";
import SettingsPage from "./settings-page";

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: vi.fn() },
  Toaster: () => null,
}));

beforeEach(() => {
  toastSuccess.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const USER = {
  id: "user-1",
  email: "dev@example.com",
  timezone: "Asia/Jakarta",
};

const IDR_BALANCE = {
  currency: "IDR",
  starterBalance: 150000,
  starterBalanceFormatted: "Rp 150.000",
  currentBalance: 175000,
  currentBalanceFormatted: "Rp 175.000",
};

function userResponse(user = USER): Response {
  return jsonResponse({ code: 200, message: "OK", data: { user } });
}

function stubSuccess(
  overrides: Partial<Record<"patchUser" | "putStarter", FetchHandler>> = {},
): Mock {
  return stubFetch((url, init) => {
    if (url === "/auth/me" && init.method === "PATCH") {
      if (overrides.patchUser) return overrides.patchUser(url, init);
      return userResponse();
    }
    if (url === "/auth/me") return userResponse();
    if (url.startsWith("/timezones")) {
      const params = new URL(url, "http://localhost").searchParams;
      const limit = Number(params.get("limit") ?? "50");
      const offset = Number(params.get("offset") ?? "0");
      const search = (params.get("search") ?? "").trim().toLowerCase();
      const filtered = ["Asia/Jakarta", "Asia/Tokyo"].filter((zone) =>
        zone.toLowerCase().includes(search),
      );
      const timezones = filtered.slice(offset, offset + limit);
      return jsonResponse({
        code: 200,
        message: "Timezones",
        data: {
          timezones,
          limit,
          offset,
          total: filtered.length,
          hasMore: offset + timezones.length < filtered.length,
        },
      });
    }
    if (url === "/balances/starter" && init.method === "PUT") {
      if (overrides.putStarter) return overrides.putStarter(url, init);
      return jsonResponse({
        code: 200,
        message: "OK",
        data: {
          balance: {
            currency: "IDR",
            starterBalance: -2500,
            starterBalanceFormatted: "-Rp 2.500",
          },
        },
      });
    }
    if (url === "/balances") {
      return jsonResponse({
        code: 200,
        message: "OK",
        data: { balances: [IDR_BALANCE] },
      });
    }
    if (url === "/gmail/accounts") {
      return jsonResponse({
        code: 200,
        message: "OK",
        data: { accounts: [] },
      });
    }
    return jsonResponse({ code: 404, message: "Not found", data: null }, 404);
  });
}

function renderPage(appVersion = "0.1.0") {
  vi.stubEnv("APP_VERSION", appVersion);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <SettingsPage />
        <AppToaster />
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return queryClient;
}

function card(title: string): HTMLElement {
  const heading = screen.getByRole("heading", { name: title, level: 2 });
  const element = heading.closest<HTMLElement>('[data-slot="card"]');
  expect(element).not.toBeNull();
  return element as HTMLElement;
}

function requestBody(fetchMock: Mock, path: string, method: string) {
  const call = fetchMock.mock.calls.find(
    ([input, init]) =>
      input === path &&
      (init as RequestInit | undefined)?.method === method,
  );
  const init = call?.[1] as RequestInit | undefined;
  return JSON.parse(String(init?.body));
}

function invalidatedKeys(spy: Mock) {
  return spy.mock.calls.map((call) =>
    JSON.stringify(call[0]?.queryKey),
  );
}

describe("SettingsPage", () => {
  it("shows the build-time app version", async () => {
    stubSuccess();
    renderPage("1.2.3");

    expect(await screen.findByTestId("app-version")).toHaveTextContent(
      "Version 1.2.3",
    );
  });

  it("shows the four cards in order with a read-only profile email", async () => {
    stubFetch((url) => {
      if (url === "/auth/me") return userResponse();
      if (url === "/balances") {
        return jsonResponse({
          code: 200,
          message: "OK",
          data: { balances: [IDR_BALANCE] },
        });
      }
      return jsonResponse({ code: 200, message: "OK", data: { accounts: [] } });
    });
    renderPage();

    expect(await screen.findByLabelText("Email")).toHaveValue("dev@example.com");
    expect(screen.getByLabelText("Email")).toHaveAttribute("readonly");

    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual([
      "Profile",
      "Timezone",
      "Starter balance",
      "Gmail accounts",
    ]);
    expect(
      within(card("Timezone")).getByRole("button", { name: "Timezone" }),
    ).toHaveTextContent("Asia/Jakarta");
  });

  it("selects a timezone returned by the backend", async () => {
    stubSuccess();
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("Email");
    const trigger = within(card("Timezone")).getByRole("button", {
      name: "Timezone",
    });

    await user.click(trigger);
    const search = await screen.findByRole("combobox", {
      name: "Search timezones",
    });
    await user.type(search, "Tokyo");
    const option = await screen.findByRole("option", { name: "Asia/Tokyo" });
    await user.click(option);

    expect(trigger).toHaveTextContent("Asia/Tokyo");
    expect(
      screen.queryByRole("dialog", { name: "Choose timezone" }),
    ).not.toBeInTheDocument();
  });

  it("saves the timezone, stores the user, and invalidates period queries", async () => {
    const fetchMock = stubSuccess();
    const user = userEvent.setup();
    const queryClient = renderPage();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await screen.findByLabelText("Email");
    await user.click(screen.getByRole("button", { name: "Save timezone" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Timezone updated"),
    );
    expect(requestBody(fetchMock, "/auth/me", "PATCH")).toEqual({
      timezone: "Asia/Jakarta",
    });
    expect(invalidatedKeys(invalidate)).toEqual(
      expect.arrayContaining([
        JSON.stringify(["auth", "me"]),
        JSON.stringify(["transactions"]),
        JSON.stringify(["balances"]),
        JSON.stringify(["cashflow"]),
        JSON.stringify(["reports"]),
        JSON.stringify(["income-schedules"]),
        JSON.stringify(["gmail"]),
      ]),
    );
  });

  it("shows a timezone save failure inline", async () => {
    stubSuccess({
      patchUser: () =>
        jsonResponse(
          { code: 500, message: "Unable to save timezone", data: null },
          500,
        ),
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findByLabelText("Email");
    await user.click(screen.getByRole("button", { name: "Save timezone" }));

    expect(
      await screen.findByText("Unable to save timezone"),
    ).toBeVisible();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("loads the IDR starter balance and PUTs a negative integer", async () => {
    const fetchMock = stubSuccess();
    const user = userEvent.setup();
    const queryClient = renderPage();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    const input = await screen.findByLabelText("Starter balance (IDR)");
    await waitFor(() => expect(input).toHaveValue("150000"));

    await user.clear(input);
    await user.type(input, "-2500");
    await user.click(
      screen.getByRole("button", { name: "Save starter balance" }),
    );

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Starter balance updated"),
    );
    expect(requestBody(fetchMock, "/balances/starter", "PUT")).toEqual({
      currency: "IDR",
      starterBalance: -2500,
    });
    expect(invalidatedKeys(invalidate)).toEqual(
      expect.arrayContaining([JSON.stringify(["balances"])]),
    );
  });

  it("defaults the starter balance to zero when no IDR balance exists", async () => {
    stubFetch((url) => {
      if (url === "/auth/me") return userResponse();
      if (url === "/balances") {
        return jsonResponse({
          code: 200,
          message: "OK",
          data: { balances: [] },
        });
      }
      return jsonResponse({ code: 200, message: "OK", data: { accounts: [] } });
    });
    renderPage();

    const input = await screen.findByLabelText("Starter balance (IDR)");
    await waitFor(() => expect(input).toHaveValue("0"));
  });

  it("preserves the starter input and shows the failure inline", async () => {
    stubSuccess({
      putStarter: () =>
        jsonResponse(
          { code: 400, message: "Invalid starter balance", data: null },
          400,
        ),
    });
    const user = userEvent.setup();
    renderPage();

    const input = await screen.findByLabelText("Starter balance (IDR)");
    await waitFor(() => expect(input).toHaveValue("150000"));

    await user.clear(input);
    await user.type(input, "-2500");
    await user.click(
      screen.getByRole("button", { name: "Save starter balance" }),
    );

    expect(
      await screen.findByText("Invalid starter balance"),
    ).toBeVisible();
    expect(input).toHaveValue("-2500");
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
