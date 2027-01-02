import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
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

const ONE_POINT_REPORT: Report = {
  currency: "IDR",
  groupBy: "month",
  from: "2026-12-01",
  to: "2026-12-31",
  total: 2_000_000,
  totalFormatted: "Rp 2.000.000",
  points: [
    {
      key: "2026-12-01",
      label: "Dec 1",
      amount: 2_000_000,
      amountFormatted: "Rp 2.000.000",
    },
  ],
};

function mockChartSize(): void {
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(640);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(240);
}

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
    mockChartSize();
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
    const chart = screen.getByRole("img", {
      name: "Income trend by month chart",
    });
    expect(chart).toBeVisible();
    expect(chart.querySelector(".recharts-legend-wrapper")).toBeNull();
    expect(screen.queryByText("Income")).not.toBeInTheDocument();
    const axisLabels = Array.from(chart.querySelectorAll("text")).map(
      (node) => node.textContent ?? "",
    );
    expect(axisLabels.some((label) => /^Rp\s*\d/.test(label))).toBe(true);
    expect(within(chart).getByText("Dec 1")).toBeVisible();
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

  it("summarizes a single-point trend without a line chart", async () => {
    const user = userEvent.setup();
    render(
      <ReportChart
        title="Income trend by month"
        kind="income"
        variant="trend"
        report={ONE_POINT_REPORT}
      />,
    );

    expect(screen.getByText("Dec 1")).toBeVisible();
    expect(screen.getByText("Rp 2.000.000")).toHaveClass("text-income");
    expect(
      screen.queryByRole("img", { name: "Income trend by month chart" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Income")).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Table" }));

    const table = screen.getByRole("table", {
      name: /Income trend by month/,
    });
    expect(within(table).getByRole("rowheader", { name: "Dec 1" })).toBeVisible();
    expect(
      screen.queryByRole("img", { name: "Income trend by month chart" }),
    ).not.toBeInTheDocument();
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

  it("switches trend charts between line and bar without changing the data", async () => {
    mockChartSize();
    const user = userEvent.setup();
    render(
      <ReportChart
        title="Income trend by month"
        kind="income"
        variant="trend"
        report={TREND_REPORT}
      />,
    );

    const trigger = screen.getByRole("combobox", {
      name: "Income trend by month chart type",
    });
    expect(trigger).toHaveTextContent("Line chart");
    expect(
      screen.getByRole("img", { name: "Income trend by month chart" }),
    ).toHaveAttribute("data-chart-type", "line");

    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Bar chart" }));

    const barChart = screen.getByRole("img", {
      name: "Income trend by month chart",
    });
    expect(barChart).toHaveAttribute("data-chart-type", "bar");
    expect(barChart.querySelector(".recharts-bar")).not.toBeNull();
    expect(within(barChart).getByText("Dec 1")).toBeVisible();
    expect(within(barChart).getByText("Dec 5")).toBeVisible();

    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Line chart" }));
    expect(
      screen.getByRole("img", { name: "Income trend by month chart" }),
    ).toHaveAttribute("data-chart-type", "line");
  });

  it("renders a single-point trend when bar chart is selected", async () => {
    mockChartSize();
    const user = userEvent.setup();
    render(
      <ReportChart
        title="Income trend by month"
        kind="income"
        variant="trend"
        report={ONE_POINT_REPORT}
      />,
    );

    expect(
      screen.queryByRole("img", { name: "Income trend by month chart" }),
    ).not.toBeInTheDocument();
    const trigger = screen.getByRole("combobox", {
      name: "Income trend by month chart type",
    });
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Bar chart" }));

    expect(
      screen.getByRole("img", { name: "Income trend by month chart" }),
    ).toHaveAttribute("data-chart-type", "bar");
  });

  it("switches category charts to pie and donut with a text legend", async () => {
    mockChartSize();
    const user = userEvent.setup();
    render(
      <ReportChart
        title="Spending by category"
        kind="spending"
        variant="category"
        report={{
          ...CATEGORY_REPORT,
          points: [
            {
              key: "cat-food",
              label: "Food",
              amount: 100_000,
              amountFormatted: "Rp 100.000",
            },
            {
              key: "cat-transport",
              label: "Transport",
              amount: 50_000,
              amountFormatted: "Rp 50.000",
            },
          ],
        }}
      />,
    );

    const trigger = screen.getByRole("combobox", {
      name: "Spending by category chart type",
    });
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Pie chart" }));

    const pieChart = screen.getByRole("img", {
      name: "Spending by category chart",
    });
    expect(pieChart).toHaveAttribute("data-chart-type", "pie");
    expect(pieChart.querySelector(".recharts-pie")).not.toBeNull();
    const pieGeometry = Array.from(
      pieChart.querySelectorAll(".recharts-pie-sector path"),
      (path) => path.getAttribute("d"),
    );
    expect(pieGeometry.length).toBeGreaterThan(0);
    const legend = screen.getByRole("list", {
      name: "Spending by category legend",
    });
    expect(within(legend).getByText("Food")).toBeVisible();
    expect(within(legend).getByText("Transport")).toBeVisible();
    expect(within(legend).getByText("Rp 100.000")).toBeVisible();
    expect(within(legend).getByText("Rp 50.000")).toBeVisible();

    await user.click(trigger);
    await user.click(
      await screen.findByRole("option", { name: "Donut chart" }),
    );
    const donutChart = screen.getByRole("img", {
      name: "Spending by category chart",
    });
    expect(donutChart).toHaveAttribute("data-chart-type", "donut");
    const donutGeometry = Array.from(
      donutChart.querySelectorAll(".recharts-pie-sector path"),
      (path) => path.getAttribute("d"),
    );
    expect(donutGeometry.length).toBe(pieGeometry.length);
    expect(donutGeometry).not.toEqual(pieGeometry);

    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Bar chart" }));
    expect(
      screen.getByRole("img", { name: "Spending by category chart" }),
    ).toHaveAttribute("data-chart-type", "bar");
    expect(
      screen.queryByRole("list", { name: "Spending by category legend" }),
    ).not.toBeInTheDocument();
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
