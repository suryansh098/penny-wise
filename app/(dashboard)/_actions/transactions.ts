"use server";

import prisma from "@/lib/prisma";
import { transactionSchema, type CreateTransactionSchemaType } from "@/schema/transaction";
import { currentUser } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";

export async function CreateTransaction(form: CreateTransactionSchemaType, currency: string) {
  const parsed = transactionSchema(currency).safeParse(form);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const user = await currentUser();
  if (!user) redirect("/sign-in");

  const userId = user.id;
  const { amount, category, description, type } = parsed.data;
  const date = new Date(parsed.data.date);
  const day = date.getUTCDate();
  const month = date.getUTCMonth();
  const year = date.getUTCFullYear();

  return prisma.$transaction(async (tx) => {
    // Serialize the first transaction with any concurrent currency change.
    const [settings] = await tx.$queryRaw<{ currency: string; currencyLocked: boolean }[]>`
      SELECT "currency", "currencyLocked" FROM "UserSettings" WHERE "userId" = ${userId} FOR UPDATE
    `;
    if (!settings) return { error: "Finish setting up your currency first." };
    if (settings.currency !== currency) {
      return { error: "Your currency changed. Refresh the dashboard and try again." };
    }

    const categoryRow = await tx.category.findUnique({
      where: { name_userId_type: { name: category, userId, type } },
    });
    if (!categoryRow) return { error: "Choose an existing category for this transaction type." };

    const period = { userId, year, month };
    const totals = { income: type === "income" ? amount : 0, expense: type === "expense" ? amount : 0 };
    await tx.transaction.create({
      data: {
        userId, amount, date, type, description: description ?? "",
        category: categoryRow.name, categoryIcon: categoryRow.icon,
      },
    });
    await tx.monthHistory.upsert({
      where: { day_month_year_userId: { ...period, day } },
      create: { ...period, day, ...totals },
      update: { [type]: { increment: amount } },
    });
    await tx.yearHistory.upsert({
      where: { month_year_userId: period },
      create: { ...period, ...totals },
      update: { [type]: { increment: amount } },
    });
    if (!settings.currencyLocked) {
      await tx.userSettings.update({ where: { userId }, data: { currencyLocked: true } });
    }
    return { success: true };
  });
}

export async function DeleteTransaction(id: string) {
  const user = await currentUser();
  if (!user) redirect("/sign-in");

  if (typeof id !== "string" || !id) return { error: "Transaction not found." };

  const userId = user.id;
  return prisma.$transaction(async (tx) => {
    const transaction = await tx.transaction.delete({ where: { id, userId } }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return null;
      throw error;
    });
    if (!transaction) return { error: "Transaction not found." };

    const { date, amount, type } = transaction;
    if (type !== "expense" && type !== "income") throw new Error("Invalid stored transaction type");

    const period = { userId, year: date.getUTCFullYear(), month: date.getUTCMonth() };
    await tx.monthHistory.update({
      where: { day_month_year_userId: { ...period, day: date.getUTCDate() } },
      data: { [type]: { decrement: amount } },
    });
    await tx.yearHistory.update({
      where: { month_year_userId: period },
      data: { [type]: { decrement: amount } },
    });
    return { success: true };
  });
}
