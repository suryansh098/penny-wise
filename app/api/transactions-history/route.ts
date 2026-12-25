import { decimalText } from "@/lib/money";
import { GetFormatterForCurrency } from "@/lib/helpers";
import prisma from "@/lib/prisma";
import { OverviewQuerySchema } from "@/schema/overview";
import { currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { z } from "zod";

const batchIdSchema = z.string().uuid();

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) {
    redirect("/sign-in");
  }

  const { searchParams } = new URL(request.url);
  const batchId = searchParams.get("batch");
  if (batchId !== null) {
    if (!batchIdSchema.safeParse(batchId).success) {
      return Response.json({ error: "Invalid import batch." }, { status: 400 });
    }
    const batch = await prisma.importBatch.findUnique({
      where: { id: batchId, userId: user.id },
      select: { id: true },
    });
    if (!batch) return Response.json({ error: "Import batch not found." }, { status: 404 });
    return Response.json(await getTransactionsHistory(user.id, { importBatchId: batch.id }));
  }
  const range = OverviewQuerySchema.safeParse({
    from: searchParams.get("from"),
    to: searchParams.get("to"),
  });
  if (!range.success) {
    return Response.json({ error: "Invalid date range." }, { status: 400 });
  }

  const transactions = await getTransactionsHistory(user.id, { date: range.data });

  return Response.json(transactions);
}

export type GetTransactionHistoryResponseType = Awaited<
  ReturnType<typeof getTransactionsHistory>
>;

async function getTransactionsHistory(userId: string, scope: { date: { gte: Date; lt: Date } } | { importBatchId: string }) {
  const userSettings = await prisma.userSettings.findUnique({
    where: {
      userId,
    },
  });

  if (!userSettings) {
    throw new Error("User settings not found");
  }

  const formatter = GetFormatterForCurrency(userSettings.currency);

  const transactions = await prisma.transaction.findMany({
    where: {
      userId,
      ...scope,
    },
    orderBy: {
      date: "desc",
    },
    select: {
      id: true,
      category: true,
      categoryIcon: true,
      description: true,
      type: true,
      amount: true,
      date: true,
    },
  });

  return transactions.map(({ amount, date, ...transaction }) => ({
    ...transaction,
    amount: amount.toNumber(),
    date: date.toISOString().slice(0, 10),
    formattedAmount: formatter.format(decimalText(amount)),
  }));
}
