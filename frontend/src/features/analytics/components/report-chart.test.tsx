import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Report } from "../api";
import ReportChart from "./report-chart";

const TREND_REPORT: Report = {
  currency: "IDR",
  groupBy: "month",
  from: "2026-12-01",
  to: "2026-12-31",
  total: 2_150_000,
  totalFormatted: "Rp 2.150.000",
  points: [
    {
      key: "2026-12-01",
      label: "Dec 1",
      amount: 2_000_000,
      amountFormatted: "Rp 2.000.000",
    },
    {
      key: "2026-12-05",
      label: "Dec 5",
      amount: 150_000,
      amountFormatted: "Rp 150.000",
    },
  ],
};

const CATEGORY_REPORT: Report = {
  currency: "IDR",
  groupBy: "category",
  from: "2026-12-01",
  to: "2026-12-31",
  total: 150_000,
  totalFormatted: "Rp 150.000",
  points: [
    {
      key: "cat-food",
      label: "Food",
      amount: 150_000,
      amountFormatted: "Rp 150.000",
    },
  ],
};

describe("ReportChart", () => {
  it("switches a trend chart to an equivalent accessible table", async () => {
    const user = userEvent.setup();
    render(
      <ReportChart
        title="Income trend by month"
        kind="income"
        variant="trend"
        report={TREND_REPORT}
      />,
    );

    expect(
      screen.getByRole("heading", {
        name: "Income trend by month",
        level: 2,
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("img", { name: "Income trend by month chart" }),
    ).toBeVisible();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Table" }));

    const table = screen.getByRole("table", {
      name: /Income trend by month/,
    });
    expect(table).toBeVisible();
    expect(
      screen.queryByRole("img", { name: "Income trend by month chart" }),
    ).not.toBeInTheDocument();

    const rows = within(table);
    expect(rows.getByRole("rowheader", { name: "Dec 1" })).toBeVisible();
    expect(rows.getByRole("rowheader", { name: "Dec 5" })).toBeVisible();
    expect(rows.getAllByText(/Rp\s*2\.000\.000/).length).toBeGreaterThan(0);
    expect(rows.getByRole("rowheader", { name: "Total" })).toBeVisible();
    expect(rows.getByText(/Rp\s*2\.150\.000/)).toBeVisible();

    await user.click(screen.getByRole("radio", { name: "Chart" }));

    expect(
      screen.getByRole("img", { name: "Income trend by month chart" }),
    ).toBeVisible();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("gives the category breakdown the same chart and table equivalence", async () => {
    const user = userEvent.setup();
    render(
      <ReportChart
        title="Spending by category"
        kind="spending"
        variant="category"
        report={CATEGORY_REPORT}
      />,
    );

    expect(
      screen.getByRole("img", { name: "Spending by category chart" }),
    ).toBeVisible();

    await user.click(screen.getByRole("radio", { name: "Table" }));

    const table = screen.getByRole("table", { name: /Spending by category/ });
    const rows = within(table);
    expect(rows.getByRole("rowheader", { name: "Food" })).toBeVisible();
    expect(rows.getAllByText(/Rp\s*150\.000/)).toHaveLength(2);
    expect(rows.getByRole("rowheader", { name: "Total" })).toBeVisible();
  });

  it("treats a zero total with nonempty buckets as empty", () => {
    render(
      <ReportChart
        title="Spending trend by month"
        kind="spending"
        variant="trend"
        report={{
          ...TREND_REPORT,
          total: 0,
          points: [
            {
              key: "2026-12-01",
              label: "Dec 1",
              amount: 0,
              amountFormatted: "Rp 0",
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("No activity in this range.")).toBeVisible();
    expect(
      screen.queryByRole("img", { name: "Spending trend by month chart" }),
    ).not.toBeInTheDocument();
  });

  it("shows an empty message instead of an empty chart", () => {
    render(
      <ReportChart
        title="Spending trend by month"
        kind="spending"
        variant="trend"
        report={{ ...TREND_REPORT, points: [], total: 0 }}
      />,
    );

    expect(
      screen.getByText("No activity in this range."),
    ).toBeVisible();
    expect(
      screen.queryByRole("img", { name: "Spending trend by month chart" }),
    ).not.toBeInTheDocument();
  });
});
