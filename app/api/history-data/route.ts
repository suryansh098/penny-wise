import { MAX_YEAR, MIN_YEAR } from "@/lib/dates";
import { balanceText, decimalText } from "@/lib/money";
import prisma from "@/lib/prisma";
import { currentUser } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { getDaysInMonth } from "date-fns";
import { redirect } from "next/navigation";
import { z } from "zod";

const periodSchema = z.object({
  timeframe: z.enum(["month", "year"]),
  month: z.string().regex(/^(?:[0-9]|1[01])$/).transform(Number),
  year: z.string().regex(/^\d{4}$/).transform(Number).pipe(z.number().min(MIN_YEAR).max(MAX_YEAR)),
});

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) redirect("/sign-in");

  const { searchParams } = new URL(request.url);
  const timeframeParam = searchParams.get("timeframe");
  const period = periodSchema.safeParse({
    timeframe: timeframeParam,
    year: searchParams.get("year"),
    month: searchParams.get("month") ?? (timeframeParam === "year" ? "0" : null),
  });
  if (!period.success) {
    return Response.json({ error: "Invalid history period." }, { status: 400 });
  }

  const { timeframe, year, month } = period.data;
  const data = timeframe === "year"
    ? await getYearHistoryData(user.id, year)
    : await getMonthHistoryData(user.id, year, month);
  return Response.json(data);
}

const amountFields = { income: true, expense: true } as const;
const nonZero = [{ income: { not: 0 } }, { expense: { not: 0 } }];
const zero = new Prisma.Decimal(0);

function amounts(row?: { income: Prisma.Decimal; expense: Prisma.Decimal }) {
  const income = row?.income ?? zero;
  const expense = row?.expense ?? zero;
  return {
    income: decimalText(income),
    expense: decimalText(expense),
    balance: balanceText(income, expense),
  };
}

async function getYearHistoryData(userId: string, year: number) {
  const records = await prisma.yearHistory.findMany({
    where: { userId, year, OR: nonZero },
    select: { month: true, ...amountFields },
  });
  if (!records.length) return [];
  return Array.from({ length: 12 }, (_, month) => ({
    year, month, day: undefined,
    ...amounts(records.find((row) => row.month === month)),
  }));
}

async function getMonthHistoryData(userId: string, year: number, month: number) {
  const records = await prisma.monthHistory.findMany({
    where: { userId, year, month, OR: nonZero },
    select: { day: true, ...amountFields },
  });
  if (!records.length) return [];
  return Array.from({ length: getDaysInMonth(new Date(year, month)) }, (_, index) => ({
    year, month, day: index + 1,
    ...amounts(records.find((row) => row.day === index + 1)),
  }));
}

export type GetHistoryDataResponseType = Awaited<ReturnType<typeof getMonthHistoryData> | ReturnType<typeof getYearHistoryData>>;
