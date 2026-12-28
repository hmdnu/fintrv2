import { queryOptions } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import type { paths } from "@/lib/api-types";

type AuthMeResponse =
  paths["/auth/me"]["get"]["responses"][200]["content"]["application/json"];

export type PublicUser = AuthMeResponse["data"]["user"];

export const authKeys = {
  me: ["auth", "me"],
  callback: ["auth", "callback"],
} as const;

export async function fetchCurrentUser(): Promise<PublicUser> {
  return (
    await apiFetch<{ user: PublicUser }>("/auth/me", {
      skipAuthRedirect: true,
    })
  ).user;
}

export function currentUserQueryOptions() {
  return queryOptions({
    queryKey: authKeys.me,
    queryFn: fetchCurrentUser,
    retry: false,
  });
}

export async function startGoogleOAuth(): Promise<string> {
  return (
    await apiFetch<{ authorizationUrl: string }>("/auth/google", {
      skipAuthRedirect: true,
    })
  ).authorizationUrl;
}

export async function logout(): Promise<void> {
  await apiFetch<unknown>("/auth/logout", { method: "POST" });
}
