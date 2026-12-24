import { decimalText } from "@/lib/money";
import { GetFormatterForCurrency } from "@/lib/helpers";
import prisma from "@/lib/prisma";
import { OverviewQuerySchema } from "@/schema/overview";
import { currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) {
    redirect("/sign-in");
  }

  const { searchParams } = new URL(request.url);
  const range = OverviewQuerySchema.safeParse({
    from: searchParams.get("from"),
    to: searchParams.get("to"),
  });
  if (!range.success) {
    return Response.json({ error: "Invalid date range." }, { status: 400 });
  }

  const transactions = await getTransactionsHistory(user.id, range.data);

  return Response.json(transactions);
}

export type GetTransactionHistoryResponseType = Awaited<
  ReturnType<typeof getTransactionsHistory>
>;

async function getTransactionsHistory(userId: string, date: { gte: Date; lt: Date }) {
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
      date,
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
