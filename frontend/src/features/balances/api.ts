import { queryOptions } from "@tanstack/react-query";
import type { paths } from "@/lib/api-types";
import { apiFetch } from "@/lib/api-client";

type BalancesData =
  paths["/balances"]["get"]["responses"][200]["content"]["application/json"]["data"];
export type Balance = BalancesData["balances"][number];

type StarterBalanceData =
  paths["/balances/starter"]["put"]["responses"][200]["content"]["application/json"]["data"];
export type StarterBalance = StarterBalanceData["balance"];

export const balancesKeys = {
  list: ["balances"] as const,
};

export async function fetchBalances(): Promise<readonly Balance[]> {
  const data = await apiFetch<{ balances: Balance[] }>("/balances");
  return data.balances;
}

export function balancesQueryOptions() {
  return queryOptions({
    queryKey: balancesKeys.list,
    queryFn: fetchBalances,
  });
}

export async function setStarterBalance(
  starterBalance: number,
): Promise<StarterBalance> {
  const data = await apiFetch<{ balance: StarterBalance }>("/balances/starter", {
    method: "PUT",
    body: JSON.stringify({ currency: "IDR", starterBalance }),
  });
  return data.balance;
}
