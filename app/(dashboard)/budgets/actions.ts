"use server";

import { randomUUID } from "node:crypto";
import { currentUser } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { canUseBudgets, categoryCutoverReady } from "@/lib/budget-access";
import { budgetMonthRange, shiftBudgetMonth } from "@/lib/dates";
import prisma from "@/lib/prisma";
import { lockUserSettings } from "@/lib/transaction-writes";
import { CopyBudgetSchema, RemoveBudgetSchema, SaveBudgetSchema } from "@/schema/budget";

type Failure = { error: string; code: "auth" | "unavailable" | "not_found" | "invalid" | "conflict" | "retry"; field?: "amount" };
type Success = { revision?: string; inserted?: number; skipped?: number };
type Result = Failure | Success;
type Context = { tx: Prisma.TransactionClient; userId: string; currency: string; currencyLocked: boolean };

const changed = { error: "This limit changed. Check the updated limits and try again.", code: "conflict" } as const;
const missing = { error: "Category not found.", code: "not_found" } as const;

async function writeBudget(operation: string, apply: (context: Context) => Promise<Result>): Promise<Result> {
  const started = performance.now();
  let outcome: Failure["code"] | "ok" = "retry";
  try {
    const user = await currentUser();
    if (!user) {
      outcome = "auth";
      return { error: "Sign in again to change your limits.", code: outcome };
    }
    if (!canUseBudgets(user.id) || !await categoryCutoverReady(prisma)) {
      outcome = "unavailable";
      return { error: "Budgets are unavailable for this account.", code: outcome };
    }

    const result: Result = await prisma.$transaction(async (tx) => {
      const settings = await lockUserSettings(tx, user.id);
      if (!settings) return { error: "Set up your account currency first.", code: "unavailable" } as const;
      return apply({ tx, userId: user.id, ...settings });
    });
    outcome = "code" in result ? result.code : "ok";
    return result;
  } catch {
    return { error: "Could not verify the change. Reload the limits before trying again.", code: "retry" };
  } finally {
    const event = { event: "budget_write", operation, outcome, durationMs: Math.round(performance.now() - started) };
    if (outcome === "retry") console.error(event);
    else console.info(event);
  }
}

export async function saveBudgetLimit(input: unknown): Promise<Result> {
  const parsed = SaveBudgetSchema.safeParse(input);
  if (!parsed.success) {
    const amount = parsed.error.issues.find(({ path }) => path[0] === "amount");
    return { error: amount?.message ?? "Check the month and category.", code: "invalid", field: amount ? "amount" : undefined };
  }

  const { month, categoryId, expectedRevision, amount, currency: expectedCurrency } = parsed.data;
  const { gte: monthStart } = budgetMonthRange(month);
  return writeBudget("save", async ({ tx, userId, currency, currencyLocked }) => {
    if (currency !== expectedCurrency) return { error: "Your currency changed. Check the amount and try again.", code: "conflict" };
    const category = await tx.category.findUnique({ where: { id: categoryId, userId, type: "expense" }, select: { archivedAt: true } });
    if (!category) return missing;
    if (category.archivedAt) return { error: "This category was archived. Choose an active category.", code: "conflict" };

    const key = { userId, monthStart, categoryId };
    const where = { userId_monthStart_categoryId: key };
    const existing = await tx.monthlyBudget.findUnique({ where, select: { amount: true, revision: true } });
    if (existing?.amount.equals(amount)) return { revision: existing.revision };
    if ((existing?.revision ?? null) !== expectedRevision) return changed;

    const revision = randomUUID();
    if (existing) await tx.monthlyBudget.update({ where, data: { amount, revision } });
    else await tx.monthlyBudget.create({ data: { ...key, amount, revision } });
    if (!currencyLocked) await tx.userSettings.update({ where: { userId }, data: { currencyLocked: true } });
    return { revision };
  });
}

export async function removeBudgetLimit(input: unknown): Promise<Result> {
  const parsed = RemoveBudgetSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the month and category.", code: "invalid" };
  const { month, categoryId, expectedRevision } = parsed.data;
  const { gte: monthStart } = budgetMonthRange(month);
  return writeBudget("remove", async ({ tx, userId }) => {
    const category = await tx.category.findUnique({ where: { id: categoryId, userId, type: "expense" }, select: { id: true } });
    if (!category) return missing;
    const where = { userId_monthStart_categoryId: { userId, monthStart, categoryId } };
    const existing = await tx.monthlyBudget.findUnique({ where, select: { revision: true } });
    if (!existing) return {};
    if (existing.revision !== expectedRevision) return changed;
    await tx.monthlyBudget.delete({ where });
    return {};
  });
}

export async function copyBudgetLimits(input: unknown): Promise<Result> {
  const parsed = CopyBudgetSchema.safeParse(input);
  if (!parsed.success) return { error: "Choose valid limits to copy.", code: "invalid" };
  const { month, sources } = parsed.data;
  if (!shiftBudgetMonth(month, 1)) return { error: "Choose a month with a supported next month.", code: "invalid" };
  const { gte: sourceMonth, lt: monthStart } = budgetMonthRange(month);
  return writeBudget("copy", async ({ tx, userId }) => {
    const revisions = new Map(sources.map(({ categoryId, revision }) => [categoryId, revision]));
    const ids = [...revisions.keys()];
    const categories = await tx.category.findMany({
      where: { id: { in: ids }, userId, type: "expense" }, select: { id: true, archivedAt: true },
    });
    if (categories.length !== ids.length) return missing;
    const limits = await tx.monthlyBudget.findMany({
      where: { userId, categoryId: { in: ids }, monthStart: { in: [sourceMonth, monthStart] } },
      select: { categoryId: true, monthStart: true, revision: true, amount: true },
    });
    const destination = new Set(limits.filter((row) => +row.monthStart === +monthStart).map((row) => row.categoryId));
    const source = new Map(limits.filter((row) => +row.monthStart === +sourceMonth).map((row) => [row.categoryId, row]));
    const data: Prisma.MonthlyBudgetCreateManyInput[] = [];
    for (const { id, archivedAt } of categories) {
      if (archivedAt || destination.has(id)) continue;
      const limit = source.get(id);
      if (!limit) continue;
      if (limit.revision !== revisions.get(id)) return changed;
      data.push({ userId, monthStart, categoryId: id, amount: limit.amount });
    }
    const inserted = data.length ? (await tx.monthlyBudget.createMany({ data, skipDuplicates: true })).count : 0;
    return { inserted, skipped: sources.length - inserted };
  });
}
