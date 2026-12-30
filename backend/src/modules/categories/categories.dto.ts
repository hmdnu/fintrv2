import { z } from "zod";

export const categoryKindSchema = z.enum(["income", "expense"]);
const categoryNameSchema = z.string().trim().min(1).max(128);
export const categoryParamsSchema = z.object({ id: z.string().min(1) });
export const merchantRuleParamsSchema = z.object({
  id: z.string().min(1),
  ruleId: z.string().min(1),
});

const merchantSchema = z.string().trim().min(1).max(500);

export const createCategorySchema = z.object({
  name: categoryNameSchema,
  kind: categoryKindSchema,
});

export const updateCategorySchema = z
  .object({
    name: categoryNameSchema.optional(),
    kind: categoryKindSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });

export const createMerchantRuleSchema = z.object({
  merchant: merchantSchema,
});

export const updateMerchantRuleSchema = z
  .object({
    merchant: merchantSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });

export const listCategoriesQuerySchema = z.object({
  search: z.string().trim().max(100).default(""),
});

export type ListCategoriesQuery = z.infer<typeof listCategoriesQuerySchema>;

export type CategoryKind = z.infer<typeof categoryKindSchema>;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type CreateMerchantRuleInput = z.infer<
  typeof createMerchantRuleSchema
>;
export type UpdateMerchantRuleInput = z.infer<
  typeof updateMerchantRuleSchema
>;
