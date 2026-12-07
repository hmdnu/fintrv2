import { z } from "zod";

const categoryNameSchema = z.string().trim().min(1).max(128);
const categoryKindSchema = z.enum(["income", "expense"]);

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

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
