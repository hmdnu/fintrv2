import { z } from "zod";
import type { Category, CreateCategoryInput } from "./api";

export const categoryFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter a category name")
    .max(128, "Name must be 128 characters or fewer"),
  kind: z.enum(["income", "expense"]),
});

export type CategoryFormValues = z.infer<typeof categoryFormSchema>;

export function getCategoryFormDefaults(
  category?: Category | null,
): CategoryFormValues {
  if (category) {
    return { name: category.name, kind: category.kind };
  }

  return { name: "", kind: "expense" };
}

export function toCategoryInput(
  values: CategoryFormValues,
): CreateCategoryInput {
  const parsed = categoryFormSchema.parse(values);
  return { name: parsed.name, kind: parsed.kind };
}
