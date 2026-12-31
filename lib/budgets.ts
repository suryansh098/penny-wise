import { Prisma } from "@prisma/client";
import { budgetMonthRange, storedDateRange } from "./dates";
import { balanceText, decimalText } from "./money";
import prisma from "./prisma";

export async function getBudgets(userId: string, month: string) {
  const { gte, lt } = budgetMonthRange(month);
  const date = storedDateRange(gte, lt);
  const [settings, categories, limits, expenses, totals] = await prisma.$transaction([
    prisma.userSettings.findUnique({ where: { userId }, select: { currency: true, currencyLocked: true } }),
    prisma.category.findMany({
      where: { userId, type: "expense", OR: [
        { archivedAt: null },
        { budgets: { some: { monthStart: gte } } },
        { transactions: { some: { date } } },
      ] },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, icon: true, archivedAt: true },
    }),
    prisma.monthlyBudget.findMany({
      where: { userId, monthStart: gte },
      select: { categoryId: true, amount: true, revision: true },
    }),
    prisma.$queryRaw<{ categoryId: string | null; spent: Prisma.Decimal; count: bigint }[]>`
      SELECT "categoryId", SUM("amount") AS spent, COUNT(*) AS count
      FROM "Transaction"
      WHERE "userId" = ${userId} AND "type" = 'expense' AND "date" >= (${gte}::timestamptz AT TIME ZONE 'UTC')
        AND "date" < (${gte}::timestamptz AT TIME ZONE 'UTC') + INTERVAL '1 month'
      GROUP BY "categoryId"
    `,
    prisma.transaction.aggregate({
      where: { userId, type: "expense", date }, _sum: { amount: true },
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  if (!settings) return null;

  const spendingByCategory = new Map(expenses.map((group) => [group.categoryId, group]));
  const limitsByCategory = new Map(limits.map((limit) => [limit.categoryId, limit]));
  const unresolved = spendingByCategory.get(null);
  return {
    month, ...settings,
    categories: categories.map(({ archivedAt, ...category }) => {
      const spent = spendingByCategory.get(category.id)?.spent ?? new Prisma.Decimal(0);
      const limit = limitsByCategory.get(category.id);
      return {
        ...category, archived: archivedAt !== null, spent: decimalText(spent),
        limit: limit ? decimalText(limit.amount) : null, revision: limit?.revision ?? null,
        remaining: limit ? balanceText(limit.amount, spent) : null,
      };
    }),
    totalSpent: decimalText(totals._sum.amount),
    unresolved: { spent: decimalText(unresolved?.spent), count: Number(unresolved?.count ?? 0) },
  };
}

export type BudgetSummary = NonNullable<Awaited<ReturnType<typeof getBudgets>>>;
