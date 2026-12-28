import { queryOptions } from "@tanstack/react-query";
import type { paths } from "@/lib/api-types";
import { apiFetch } from "@/lib/api-client";

type IncomeSchedulesData =
  paths["/income-schedules"]["get"]["responses"][200]["content"]["application/json"]["data"];

type CreateIncomeScheduleBody = NonNullable<
  paths["/income-schedules"]["post"]["requestBody"]
>["content"]["application/json"];

type UpdateIncomeScheduleBody = NonNullable<
  paths["/income-schedules/{id}"]["patch"]["requestBody"]
>["content"]["application/json"];

export type IncomeSchedule = IncomeSchedulesData["schedules"][number];

export type CreateIncomeScheduleInput = CreateIncomeScheduleBody;

export type UpdateIncomeScheduleInput = UpdateIncomeScheduleBody;

export const incomeSchedulesKeys = {
  list: ["income-schedules", "list"] as const,
};

export async function fetchIncomeSchedules(): Promise<
  readonly IncomeSchedule[]
> {
  const data = await apiFetch<{ schedules: IncomeSchedule[] }>(
    "/income-schedules",
  );
  return data.schedules;
}

export async function createIncomeSchedule(
  input: CreateIncomeScheduleInput,
): Promise<IncomeSchedule> {
  const { schedule } = await apiFetch<{ schedule: IncomeSchedule }>(
    "/income-schedules",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return schedule;
}

export async function updateIncomeSchedule(
  id: string,
  input: UpdateIncomeScheduleInput,
): Promise<IncomeSchedule> {
  const { schedule } = await apiFetch<{ schedule: IncomeSchedule }>(
    `/income-schedules/${id}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return schedule;
}

export async function deleteIncomeSchedule(id: string): Promise<void> {
  await apiFetch<null>(`/income-schedules/${id}`, { method: "DELETE" });
}

export function incomeSchedulesQueryOptions() {
  return queryOptions({
    queryKey: incomeSchedulesKeys.list,
    queryFn: fetchIncomeSchedules,
  });
}
