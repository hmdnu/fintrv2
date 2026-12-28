import { z } from "zod";
import { timezoneSchema } from "../../libs/timezone.lib";

export const listTimezonesQuerySchema = z.object({
  search: z.string().trim().max(100).default(""),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(50),
  include: timezoneSchema.optional(),
});

export type ListTimezonesQuery = z.infer<typeof listTimezonesQuerySchema>;
