import { queryOptions } from "@tanstack/react-query";
import type { paths } from "@/lib/api-types";
import { apiFetch } from "@/lib/api-client";

type GmailAccountsData =
  paths["/gmail/accounts"]["get"]["responses"][200]["content"]["application/json"]["data"];

type ConnectGmailBody =
  paths["/gmail/accounts/connect"]["post"]["requestBody"]["content"]["application/json"];

type ReconnectGmailBody =
  paths["/gmail/accounts/{id}/reconnect"]["post"]["requestBody"]["content"]["application/json"];

export type GmailAccount = GmailAccountsData["accounts"][number];

export type ConnectGmailInput = ConnectGmailBody;

export type ReconnectGmailInput = ReconnectGmailBody;

export const gmailKeys = {
  list: ["gmail"] as const,
};

export async function fetchGmailAccounts(): Promise<readonly GmailAccount[]> {
  const data = await apiFetch<{ accounts: GmailAccount[] }>("/gmail/accounts");
  return data.accounts;
}

export async function connectGmailAccount(
  input: ConnectGmailInput,
): Promise<GmailAccount> {
  const { account } = await apiFetch<{ account: GmailAccount }>(
    "/gmail/accounts/connect",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return account;
}

export async function reconnectGmailAccount(
  id: string,
  input: ReconnectGmailInput,
): Promise<GmailAccount> {
  const { account } = await apiFetch<{ account: GmailAccount }>(
    `/gmail/accounts/${id}/reconnect`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return account;
}

export async function disconnectGmailAccount(id: string): Promise<void> {
  await apiFetch<null>(`/gmail/accounts/${id}`, { method: "DELETE" });
}

export function gmailAccountsQueryOptions() {
  return queryOptions({
    queryKey: gmailKeys.list,
    queryFn: fetchGmailAccounts,
  });
}
