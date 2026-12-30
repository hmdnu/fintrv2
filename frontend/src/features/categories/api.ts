import { queryOptions } from "@tanstack/react-query";
import type { paths } from "@/lib/api-types";
import { apiFetch } from "@/lib/api-client";

type CategoriesData =
  paths["/categories"]["get"]["responses"][200]["content"]["application/json"]["data"];

type CreateCategoryBody = NonNullable<
  paths["/categories"]["post"]["requestBody"]
>["content"]["application/json"];

type UpdateCategoryBody = NonNullable<
  paths["/categories/{id}"]["patch"]["requestBody"]
>["content"]["application/json"];

type MerchantRulesData =
  paths["/categories/{id}/merchant-rules"]["get"]["responses"][200]["content"]["application/json"]["data"];

type CreateMerchantRuleBody = NonNullable<
  paths["/categories/{id}/merchant-rules"]["post"]["requestBody"]
>["content"]["application/json"];

type UpdateMerchantRuleBody = NonNullable<
  paths["/categories/{id}/merchant-rules/{ruleId}"]["patch"]["requestBody"]
>["content"]["application/json"];

export type Category = CategoriesData["categories"][number];

export type CreateCategoryInput = CreateCategoryBody;

export type UpdateCategoryInput = UpdateCategoryBody;

export type MerchantRule = MerchantRulesData["merchantRules"][number];

export type CreateMerchantRuleInput = CreateMerchantRuleBody;

export type UpdateMerchantRuleInput = UpdateMerchantRuleBody;

export const categoriesKeys = {
  list: (search = "") => ["categories", "list", search.trim()] as const,
};

export const merchantRulesKeys = {
  list: (categoryId: string) =>
    ["merchant-rules", "list", categoryId] as const,
};

export async function fetchCategories(
  search = "",
): Promise<readonly Category[]> {
  const normalizedSearch = search.trim();
  const query = new URLSearchParams();
  if (normalizedSearch) query.set("search", normalizedSearch);
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  const data = await apiFetch<{ categories: Category[] }>(
    `/categories${suffix}`,
  );
  return data.categories;
}

export async function createCategory(
  input: CreateCategoryInput,
): Promise<Category> {
  const { category } = await apiFetch<{ category: Category }>("/categories", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return category;
}

export async function updateCategory(
  id: string,
  input: UpdateCategoryInput,
): Promise<Category> {
  const { category } = await apiFetch<{ category: Category }>(
    `/categories/${id}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return category;
}

export async function deleteCategory(id: string): Promise<void> {
  await apiFetch<null>(`/categories/${id}`, { method: "DELETE" });
}

export function categoriesQueryOptions(search = "") {
  const normalizedSearch = search.trim();
  return queryOptions({
    queryKey: categoriesKeys.list(normalizedSearch),
    queryFn: () => fetchCategories(normalizedSearch),
  });
}

export async function fetchMerchantRules(
  categoryId: string,
): Promise<readonly MerchantRule[]> {
  const data = await apiFetch<{ merchantRules: MerchantRule[] }>(
    `/categories/${categoryId}/merchant-rules`,
  );
  return data.merchantRules;
}

export async function createMerchantRule(
  categoryId: string,
  input: CreateMerchantRuleInput,
): Promise<MerchantRule> {
  const { merchantRule } = await apiFetch<{ merchantRule: MerchantRule }>(
    `/categories/${categoryId}/merchant-rules`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return merchantRule;
}

export async function updateMerchantRule(
  categoryId: string,
  ruleId: string,
  input: UpdateMerchantRuleInput,
): Promise<MerchantRule> {
  const { merchantRule } = await apiFetch<{ merchantRule: MerchantRule }>(
    `/categories/${categoryId}/merchant-rules/${ruleId}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return merchantRule;
}

export async function deleteMerchantRule(
  categoryId: string,
  ruleId: string,
): Promise<void> {
  await apiFetch<null>(
    `/categories/${categoryId}/merchant-rules/${ruleId}`,
    { method: "DELETE" },
  );
}

export function merchantRulesQueryOptions(
  categoryId: string,
  enabled: boolean,
) {
  return queryOptions({
    queryKey: merchantRulesKeys.list(categoryId),
    queryFn: () => fetchMerchantRules(categoryId),
    enabled,
  });
}
