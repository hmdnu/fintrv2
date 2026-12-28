import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi, type Mock } from "vitest";
import { jsonResponse, stubFetch } from "@/test/fetch";
import { TimezoneCombobox } from "./timezone-combobox";

const FIRST_PAGE = [
  "Asia/Jakarta",
  ...Array.from(
    { length: 49 },
    (_, index) => `Test/Zone${String(index).padStart(2, "0")}`,
  ),
];
const CATALOG = [...FIRST_PAGE, "Asia/Tokyo", "Europe/London"];
const SECOND_ZONE = "Test/Zone00";

type CatalogPage = {
  timezones: string[];
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
};

function paramsFor(url: string): URLSearchParams {
  return new URL(url, "http://localhost").searchParams;
}

function catalogResponse(url: string): Response {
  const params = paramsFor(url);
  const limit = Number(params.get("limit") ?? "50");
  const offset = Number(params.get("offset") ?? "0");
  const search = (params.get("search") ?? "").trim().toLowerCase();
  const filtered = CATALOG.filter((zone) =>
    zone.toLowerCase().includes(search),
  );
  const timezones = filtered.slice(offset, offset + limit);
  const data: CatalogPage = {
    timezones,
    limit,
    offset,
    total: filtered.length,
    hasMore: offset + timezones.length < filtered.length,
  };
  return jsonResponse({ code: 200, message: "Timezones", data });
}

function errorResponse(message: string): Response {
  return jsonResponse({ code: 500, message, data: null }, 500);
}

function notFoundResponse(): Response {
  return jsonResponse({ code: 404, message: "Not found", data: null }, 404);
}

function timezoneUrls(fetchMock: Mock): string[] {
  return fetchMock.mock.calls
    .map(([input]) => String(input))
    .filter((url) => url.startsWith("/timezones"));
}

function timezoneParamsAt(fetchMock: Mock, index: number): URLSearchParams {
  const url = timezoneUrls(fetchMock)[index];
  if (!url) throw new Error(`Missing timezone request at index ${index}`);
  return paramsFor(url);
}

function ControlledCombobox({
  onValueChange,
}: {
  onValueChange: (value: string) => void;
}) {
  const [value, setValue] = useState("Asia/Jakarta");
  return (
    <>
      <label htmlFor="settings-timezone">Timezone</label>
      <TimezoneCombobox
        id="settings-timezone"
        value={value}
        onValueChange={(next) => {
          setValue(next);
          onValueChange(next);
        }}
      />
    </>
  );
}

function renderCombobox() {
  const onValueChange = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ControlledCombobox onValueChange={onValueChange} />
    </QueryClientProvider>,
  );
  return { onValueChange };
}

function scrollToBottom(list: HTMLElement) {
  Object.defineProperties(list, {
    scrollTop: { configurable: true, writable: true, value: 176 },
    clientHeight: { configurable: true, value: 100 },
    scrollHeight: { configurable: true, value: 200 },
  });
  fireEvent.scroll(list);
}

async function waitForFirstPage() {
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(50));
}

describe("TimezoneCombobox", () => {
  it("loads one bounded page, appends on scroll, and resets on reopen", async () => {
    const fetchMock = stubFetch((url) =>
      url.startsWith("/timezones") ? catalogResponse(url) : notFoundResponse(),
    );
    renderCombobox();
    const user = userEvent.setup();
    const trigger = screen.getByRole("button", { name: "Timezone" });

    expect(timezoneUrls(fetchMock)).toHaveLength(0);
    await user.click(trigger);
    const search = await screen.findByRole("combobox", {
      name: "Search timezones",
    });
    expect(search).toHaveFocus();
    await waitForFirstPage();

    expect(timezoneUrls(fetchMock)).toHaveLength(1);
    expect(timezoneParamsAt(fetchMock, 0).get("limit")).toBe("50");
    expect(timezoneParamsAt(fetchMock, 0).get("offset")).toBe("0");
    expect(timezoneParamsAt(fetchMock, 0).get("include")).toBe(
      "Asia/Jakarta",
    );
    expect(timezoneParamsAt(fetchMock, 0).get("search")).toBeNull();

    const list = screen.getByRole("listbox", { name: "Timezone options" });
    scrollToBottom(list);
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(52));
    expect(timezoneUrls(fetchMock)).toHaveLength(2);
    expect(timezoneParamsAt(fetchMock, 1).get("offset")).toBe("50");

    fireEvent.scroll(list);
    expect(timezoneUrls(fetchMock)).toHaveLength(2);

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Choose timezone" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(trigger).toHaveFocus());

    await user.click(trigger);
    await screen.findByRole("combobox", { name: "Search timezones" });
    await waitForFirstPage();
    expect(timezoneUrls(fetchMock)).toHaveLength(3);
    expect(timezoneParamsAt(fetchMock, 2).get("offset")).toBe("0");
  });

  it("debounces search, hides stale options, and selects a result", async () => {
    const { promise: searchResponse, resolve: resolveSearch } =
      Promise.withResolvers<Response>();
    let searchUrl = "";
    const fetchMock = stubFetch((url) => {
      if (!url.startsWith("/timezones")) return notFoundResponse();
      if (paramsFor(url).get("search") === "Tokyo") {
        searchUrl = url;
        return searchResponse;
      }
      return catalogResponse(url);
    });
    const { onValueChange } = renderCombobox();
    const user = userEvent.setup();
    const trigger = screen.getByRole("button", { name: "Timezone" });

    await user.click(trigger);
    const search = await screen.findByRole("combobox", {
      name: "Search timezones",
    });
    await waitForFirstPage();
    await user.type(search, "Tokyo");

    expect(
      screen.queryByRole("option", { name: "Asia/Jakarta" }),
    ).not.toBeInTheDocument();
    await waitFor(
      () => expect(timezoneUrls(fetchMock)).toHaveLength(2),
      { timeout: 2000 },
    );
    expect(timezoneParamsAt(fetchMock, 1).get("search")).toBe("Tokyo");
    expect(timezoneParamsAt(fetchMock, 1).get("offset")).toBe("0");
    expect(
      screen.queryByRole("option", { name: "Asia/Jakarta" }),
    ).not.toBeInTheDocument();

    resolveSearch(catalogResponse(searchUrl));
    const option = await screen.findByRole("option", { name: "Asia/Tokyo" });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await user.click(option);

    expect(onValueChange).toHaveBeenCalledWith("Asia/Tokyo");
    expect(trigger).toHaveTextContent("Asia/Tokyo");
    await waitFor(() => expect(trigger).toHaveFocus());

    await user.click(trigger);
    const reopenedSearch = await screen.findByRole("combobox", {
      name: "Search timezones",
    });
    expect(reopenedSearch).toHaveValue("");
    await waitFor(() => expect(timezoneUrls(fetchMock)).toHaveLength(3));
    expect(timezoneParamsAt(fetchMock, 2).get("search")).toBeNull();
    expect(timezoneParamsAt(fetchMock, 2).get("offset")).toBe("0");
    expect(timezoneParamsAt(fetchMock, 2).get("include")).toBe("Asia/Tokyo");
  });

  it("supports keyboard selection and Escape focus return", async () => {
    stubFetch((url) =>
      url.startsWith("/timezones") ? catalogResponse(url) : notFoundResponse(),
    );
    const { onValueChange } = renderCombobox();
    const user = userEvent.setup();
    const trigger = screen.getByRole("button", { name: "Timezone" });

    await user.click(trigger);
    const search = await screen.findByRole("combobox", {
      name: "Search timezones",
    });
    await waitForFirstPage();
    expect(search).toHaveFocus();
    expect(
      screen.getByRole("option", { name: "Asia/Jakarta" }),
    ).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowDown}");
    expect(
      screen.getByRole("option", { name: SECOND_ZONE }),
    ).toHaveAttribute("aria-selected", "false");
    await user.keyboard("{Enter}");

    expect(onValueChange).toHaveBeenCalledWith(SECOND_ZONE);
    expect(trigger).toHaveTextContent(SECOND_ZONE);
    await waitFor(() => expect(trigger).toHaveFocus());

    await user.click(trigger);
    const reopenedSearch = await screen.findByRole("combobox", {
      name: "Search timezones",
    });
    await waitForFirstPage();
    expect(reopenedSearch).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Choose timezone" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("shows an initial error and retries without losing the value", async () => {
    let fail = true;
    const fetchMock = stubFetch((url) => {
      if (!url.startsWith("/timezones")) return notFoundResponse();
      return fail ? errorResponse("Catalog unavailable") : catalogResponse(url);
    });
    renderCombobox();
    const user = userEvent.setup();
    const trigger = screen.getByRole("button", { name: "Timezone" });

    await user.click(trigger);
    expect(
      await screen.findByRole("combobox", { name: "Search timezones" }),
    ).toBeEnabled();
    expect(await screen.findByText("Unable to load timezones")).toBeVisible();
    expect(
      screen.getByRole("listbox", { name: "Timezone options" }),
    ).toBeInTheDocument();
    expect(trigger).toHaveTextContent("Asia/Jakarta");

    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitForFirstPage();
    expect(screen.queryByText("Unable to load timezones")).not.toBeInTheDocument();
    expect(timezoneUrls(fetchMock)).toHaveLength(2);
  });

  it("keeps loaded options after a next-page error and retries", async () => {
    let failNext = true;
    stubFetch((url) => {
      if (!url.startsWith("/timezones")) return notFoundResponse();
      if (failNext && paramsFor(url).get("offset") !== "0") {
        return errorResponse("Next page unavailable");
      }
      return catalogResponse(url);
    });
    renderCombobox();
    const user = userEvent.setup();
    const trigger = screen.getByRole("button", { name: "Timezone" });

    await user.click(trigger);
    await screen.findByRole("combobox", { name: "Search timezones" });
    await waitForFirstPage();
    scrollToBottom(screen.getByRole("listbox", { name: "Timezone options" }));

    expect(
      await screen.findByText("Unable to load more timezones"),
    ).toBeVisible();
    expect(screen.getAllByRole("option")).toHaveLength(50);

    failNext = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(52));
    expect(
      screen.queryByText("Unable to load more timezones"),
    ).not.toBeInTheDocument();
  });

  it("caps the search input and outgoing query at 100 characters", async () => {
    const fetchMock = stubFetch((url) =>
      url.startsWith("/timezones") ? catalogResponse(url) : notFoundResponse(),
    );
    renderCombobox();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Timezone" }));
    const search = await screen.findByRole("combobox", {
      name: "Search timezones",
    });
    await waitForFirstPage();
    expect(search).toHaveAttribute("maxlength", "100");

    fireEvent.change(search, { target: { value: "x".repeat(101) } });
    await waitFor(
      () =>
        expect(
          timezoneParamsAt(
            fetchMock,
            timezoneUrls(fetchMock).length - 1,
          ).get("search")?.length,
        ).toBe(100),
      { timeout: 2000 },
    );
    expect(await screen.findByText("No matching timezones")).toBeVisible();
    expect(screen.queryByText("Unable to load timezones")).not.toBeInTheDocument();
  });
});
