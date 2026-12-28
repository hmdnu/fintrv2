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

export type Category = CategoriesData["categories"][number];

export type CreateCategoryInput = CreateCategoryBody;

export type UpdateCategoryInput = UpdateCategoryBody;

export const categoriesKeys = {
  list: ["categories", "list"] as const,
};

export async function fetchCategories(): Promise<readonly Category[]> {
  const data = await apiFetch<{ categories: Category[] }>("/categories");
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

export function categoriesQueryOptions() {
  return queryOptions({
    queryKey: categoriesKeys.list,
    queryFn: fetchCategories,
  });
}
