import type { StoredDateRange } from "@/lib/dates";
import { decimalText } from "@/lib/money";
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

  const stats = await getCategoriesStats(user.id, range.data);

  return Response.json(stats);
}
export type GetCategoriesStatsResponseType = Awaited<
  ReturnType<typeof getCategoriesStats>
>;

async function getCategoriesStats(userId: string, date: StoredDateRange) {
  const stats = await prisma.transaction.groupBy({
    by: ["type", "category", "categoryIcon"],
    where: {
      userId,
      date,
    },
    _sum: {
      amount: true,
    },
    orderBy: {
      _sum: {
        amount: "desc",
      },
    },
  });
  return stats.map(({ _sum, ...category }) => ({
    ...category,
    amount: decimalText(_sum.amount),
  }));
}
