"use client";

import { GetBalanceStatsReturnType } from "@/app/api/stats/balance/route";
import QueryError from "@/components/QueryError";
import { fetchJson } from "@/lib/queries";
import SkeletonWrapper from "@/components/SkeletonWrapper";
import { Card } from "@/components/ui/card";
import { GetFormatterForCurrency } from "@/lib/helpers";
import { UserSettings } from "@prisma/client";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { cn } from "@/lib/utils";

interface Props {
  from: string;
  to: string;
  userSettings: UserSettings;
}

function StatsCard({ from, to, userSettings }: Props) {
  const statsQuery = useQuery<GetBalanceStatsReturnType>({
    queryKey: ["overview", "stats", from, to],
    queryFn: ({ signal }) => fetchJson<GetBalanceStatsReturnType>(
      `/api/stats/balance?from=${from}&to=${to}`, signal
    ),
  });

  const formatter = useMemo(() => {
    return GetFormatterForCurrency(userSettings.currency);
  }, [userSettings.currency]);

  if (statsQuery.isError) {
    return <Card><QueryError message="Could not load balances." retry={statsQuery.refetch} /></Card>;
  }

  const { income, expense, balance } = statsQuery.data ?? { income: 0, expense: 0, balance: 0 };

  return (
    <Card className="overflow-hidden">
      <dl className="grid divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <StatCard title="Balance" amount={formatter.format(balance)} isLoading={statsQuery.isPending} emphasis />
        <StatCard title="Income" amount={formatter.format(income)} isLoading={statsQuery.isPending} amountClassName="text-income" />
        <StatCard title="Expenses" amount={formatter.format(expense)} isLoading={statsQuery.isPending} amountClassName="text-expense" />
      </dl>
    </Card>
  );
}

function StatCard({
  title,
  amount,
  isLoading,
  emphasis,
  amountClassName,
}: {
  title: string;
  amount: string;
  isLoading: boolean;
  emphasis?: boolean;
  amountClassName?: string;
}) {
  return (
    <div className={cn("min-w-0 space-y-2 px-4 py-4 sm:p-5", emphasis && "bg-muted")}>
      <dt className="text-sm font-medium text-muted-foreground">{title}</dt>
      <dd className={cn("currency text-xl font-medium leading-tight lg:text-2xl", emphasis && "text-2xl font-semibold lg:text-[2rem]", amountClassName)}>
        <SkeletonWrapper isLoading={isLoading} fullWidth={false}>
          <span>{amount}</span>
        </SkeletonWrapper>
      </dd>
    </div>
  );
}

export default StatsCard;
