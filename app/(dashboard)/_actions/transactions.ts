"use server";

import prisma from "@/lib/prisma";
import { lockUserSettings, writeTransactions } from "@/lib/transaction-writes";
import { manualTransactionSchema, type CreateTransactionSchemaType } from "@/schema/transaction";
import { currentUser } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";

export async function CreateTransaction(form: CreateTransactionSchemaType, currency: string) {
  const parsed = manualTransactionSchema(currency).safeParse(form);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const user = await currentUser();
  if (!user) redirect("/sign-in");

  const userId = user.id;
  const { amount, categoryId, description, type } = parsed.data;
  const date = new Date(parsed.data.date);
  return prisma.$transaction(async (tx) => {
    const settings = await lockUserSettings(tx, userId);
    if (!settings) return { error: "Finish setting up your currency first." };
    if (settings.currency !== currency) {
      return { error: "Your currency changed. Refresh the dashboard and try again." };
    }

    const categoryRow = await tx.category.findUnique({
      where: { id: categoryId, userId, type, archivedAt: null },
    });
    if (!categoryRow) return { error: "Choose an existing category for this transaction type." };

    await writeTransactions(tx, settings, userId, [{
      amount, date, type, description: description ?? "",
      category: categoryRow.name, categoryIcon: categoryRow.icon, categoryId: categoryRow.id,
    }]);
    return { success: true };
  });
}

export async function DeleteTransaction(id: string) {
  const user = await currentUser();
  if (!user) redirect("/sign-in");

  if (typeof id !== "string" || !id) return { error: "Transaction not found." };

  const userId = user.id;
  return prisma.$transaction(async (tx) => {
    await lockUserSettings(tx, userId);
    const transaction = await tx.transaction.delete({
      where: { id, userId },
      select: { date: true, amount: true, type: true },
    }).catch((error: unknown) => {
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
