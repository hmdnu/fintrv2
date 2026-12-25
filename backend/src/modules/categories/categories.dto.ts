import { z } from "zod";

export const categoryKindSchema = z.enum(["income", "expense"]);
export const categoryNameSchema = z.string().trim().min(1).max(128);
export const categoryParamsSchema = z.object({ id: z.string().min(1) });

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

export type CategoryKind = z.infer<typeof categoryKindSchema>;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
