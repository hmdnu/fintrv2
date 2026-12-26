import { z } from "zod";

const currencySchema = z.string().regex(/^[A-Z]{3}$/);

export const setStarterBalanceSchema = z.object({
  currency: currencySchema,
  starterBalance: z.int(),
});

export type SetStarterBalanceInput = z.infer<
  typeof setStarterBalanceSchema
>;
