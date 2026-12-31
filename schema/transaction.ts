import { CalendarDateSchema } from "./overview";
import { z } from "zod";

export const MAX_TRANSACTION_AMOUNT = 999_999_999_999.99;

export function transactionSchema(currency?: string) {
  return z.object({
    amount: z.string({ required_error: "Enter an amount." }).trim()
      .regex(/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/, "Enter an amount with up to two decimal places.")
      .refine((amount) => Number(amount) > 0 && Number(amount) <= MAX_TRANSACTION_AMOUNT,
        "Enter an amount from 0.01 to 999,999,999,999.99.")
      .refine((amount) => currency !== "JPY" || /^\d+$/.test(amount), "Enter a whole yen amount."),
    description: z.string().optional(),
    date: CalendarDateSchema,
    category: z.string({ required_error: "Choose a category." }).min(1, "Choose a category."),
    type: z.enum(["income", "expense"]),
  });
}

export function manualTransactionSchema(currency?: string) {
  return transactionSchema(currency).omit({ category: true }).extend({
    categoryId: z.string({ required_error: "Choose a category." }).uuid("Choose a category."),
  });
}

export type CreateTransactionSchemaType = z.infer<ReturnType<typeof manualTransactionSchema>>;
