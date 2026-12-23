"use client";

import { GetBalanceStatsReturnType } from "@/app/api/stats/balance/route";
import SkeletonWrapper from "@/components/SkeletonWrapper";
import { Card } from "@/components/ui/card";
import { DateToUTCDate, GetFormatterForCurrency } from "@/lib/helpers";
import { UserSettings } from "@prisma/client";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { cn } from "@/lib/utils";

interface Props {
  from: Date;
  to: Date;
  userSettings: UserSettings;
}

function StatsCard({ from, to, userSettings }: Props) {
  const statsQuery = useQuery<GetBalanceStatsReturnType>({
    queryKey: ["overview", "stats", from, to],
    queryFn: () =>
      fetch(
        `/api/stats/balance?from=${DateToUTCDate(from)}&to=${DateToUTCDate(to)}`
      ).then((res) => res.json()),
  });

  const formatter = useMemo(() => {
    return GetFormatterForCurrency(userSettings.currency);
  }, [userSettings.currency]);

  const income = statsQuery.data?.income || 0;
  const expense = statsQuery.data?.expense || 0;

  const balance = income - expense;

  return (
    <Card className="overflow-hidden">
      <dl className="grid divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <StatCard title="Balance" amount={formatter.format(balance)} isLoading={statsQuery.isFetching} emphasis />
        <StatCard title="Income" amount={formatter.format(income)} isLoading={statsQuery.isFetching} isIncome />
        <StatCard title="Expenses" amount={formatter.format(expense)} isLoading={statsQuery.isFetching} />
      </dl>
    </Card>
  );
}

function StatCard({
  title,
  amount,
  isLoading,
  emphasis,
  isIncome,
}: {
  title: string;
  amount: string;
  isLoading: boolean;
  emphasis?: boolean;
  isIncome?: boolean;
}) {
  return (
    <div className={cn("min-w-0 space-y-2 px-4 py-4 sm:p-5", emphasis && "bg-muted")}>
      <dt className="text-sm font-medium text-muted-foreground">{title}</dt>
      <dd className={cn("currency text-xl font-medium leading-tight lg:text-2xl", emphasis && "text-2xl font-semibold lg:text-[2rem]", isIncome && "text-income")}>
        <SkeletonWrapper isLoading={isLoading} fullWidth={false}>
          <span>{amount}</span>
        </SkeletonWrapper>
      </dd>
    </div>
  );
}

export default StatsCard;
