import { z } from "zod";
import { transactionSchema } from "./transaction";
import { UpdateUserCurrencySchema } from "./userSettings";

export const BudgetMonthSchema = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/, "Choose a valid month.");

const budgetKey = z.object({
  month: BudgetMonthSchema,
  categoryId: z.string().uuid(),
});

export const SaveBudgetSchema = budgetKey.extend({
  currency: UpdateUserCurrencySchema.shape.currency,
  amount: transactionSchema().shape.amount,
  expectedRevision: z.string().uuid().nullable(),
}).superRefine(({ currency, amount }, ctx) => {
  const checked = transactionSchema(currency).shape.amount.safeParse(amount);
  if (!checked.success) ctx.addIssue({ code: "custom", path: ["amount"], message: checked.error.issues[0].message });
});

export const RemoveBudgetSchema = budgetKey.extend({ expectedRevision: z.string().uuid() });

export const CopyBudgetSchema = z.object({
  month: BudgetMonthSchema,
  sources: z.array(budgetKey.pick({ categoryId: true }).extend({ revision: z.string().uuid() })).min(1).max(10_000),
}).refine(({ sources }) => new Set(sources.map(({ categoryId }) => categoryId)).size === sources.length);
