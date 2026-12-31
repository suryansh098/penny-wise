import { z } from "zod";
import { OverviewQuerySchema } from "./overview";

export function expenseScope(params: URLSearchParams) {
  const ids = params.getAll("categoryId");
  const unresolved = params.getAll("uncategorized");
  if (!ids.length && !unresolved.length) return undefined;
  if (ids.length + unresolved.length !== 1 || params.has("batch")
    || params.getAll("from").length !== 1 || params.getAll("to").length !== 1) return null;
  if (unresolved.length) return unresolved[0] === "1" ? { categoryId: null } : null;
  const category = z.string().uuid().safeParse(ids[0]);
  return category.success ? { categoryId: category.data } : null;
}

export function transactionRange(params: URLSearchParams) {
  return OverviewQuerySchema.safeParse({ from: params.get("from"), to: params.get("to") });
}
