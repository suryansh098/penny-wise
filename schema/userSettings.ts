import { Currencies } from "@/lib/currencies";
import { z } from "zod";

export const UpdateUserCurrencySchema = z.object({
  currency: z.string().refine((value) => Currencies.some((currency) => currency.value === value), "Choose a supported currency."),
});
