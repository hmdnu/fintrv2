export const TREND_CHART_TYPE_OPTIONS = [
  { value: "line", label: "Line chart" },
  { value: "bar", label: "Bar chart" },
] as const;

export const CATEGORY_CHART_TYPE_OPTIONS = [
  { value: "bar", label: "Bar chart" },
  { value: "pie", label: "Pie chart" },
  { value: "donut", label: "Donut chart" },
] as const;

export type TrendChartType = "line" | "bar";
export type CategoryChartType = "bar" | "pie" | "donut";
export type ChartType = TrendChartType | CategoryChartType;

export type ChartTypeOption = {
  readonly value: ChartType;
  readonly label: string;
};
