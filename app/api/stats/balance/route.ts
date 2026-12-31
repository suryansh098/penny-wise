import type { StoredDateRange } from "@/lib/dates";
import { balanceText, decimalText } from "@/lib/money";
import { Prisma } from "@prisma/client";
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

  const stats = await getBalanceStats(user.id, range.data);

  return Response.json(stats);
}

export type GetBalanceStatsReturnType = Awaited<
  ReturnType<typeof getBalanceStats>
>;

async function getBalanceStats(userId: string, date: StoredDateRange) {
  const totals = await prisma.transaction.groupBy({
    by: ["type"],
    where: {
      userId,
      date,
    },
    _sum: {
      amount: true,
    },
  });

  const income = totals.find((total) => total.type === "income")?._sum.amount ?? new Prisma.Decimal(0);
  const expense = totals.find((total) => total.type === "expense")?._sum.amount ?? new Prisma.Decimal(0);
  return {
    income: decimalText(income),
    expense: decimalText(expense),
    balance: balanceText(income, expense),
  };
}
