import type { paths } from "@/lib/api-types";
import { apiFetch } from "@/lib/api-client";
import type { PublicUser } from "@/features/auth/api";

type UpdateTimezoneBody =
  paths["/auth/me"]["patch"]["requestBody"]["content"]["application/json"];

export async function updateTimezone(timezone: string): Promise<PublicUser> {
  const body: UpdateTimezoneBody = { timezone };
  const data = await apiFetch<{ user: PublicUser }>("/auth/me", {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  return data.user;
}

export const TIMEZONE_PAGE_SIZE = 50;

export type FetchTimezonesParams = {
  readonly include: string;
  readonly search: string;
  readonly offset: number;
  readonly limit: number;
};

export type TimezonePage =
  paths["/timezones"]["get"]["responses"]["200"]["content"]["application/json"]["data"];

export const timezonesKeys = {
  page: (include: string, search: string) =>
    ["timezones", "list", include, search] as const,
};

export async function fetchTimezones(
  params: FetchTimezonesParams,
): Promise<TimezonePage> {
  const search = new URLSearchParams();
  search.set("limit", String(params.limit));
  search.set("offset", String(params.offset));
  const normalizedSearch = params.search.trim();
  if (normalizedSearch) search.set("search", normalizedSearch);
  search.set("include", params.include);
  return apiFetch<TimezonePage>(`/timezones?${search.toString()}`);
}
