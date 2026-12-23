"use client";

import { GetCategoriesStatsResponseType } from "@/app/api/stats/categories/route";
import QueryError from "@/components/QueryError";
import { fetchJson } from "@/lib/queries";
import SkeletonWrapper from "@/components/SkeletonWrapper";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GetFormatterForCurrency } from "@/lib/helpers";
import { TransactionType } from "@/lib/types";
import { UserSettings } from "@prisma/client";
import { useQuery } from "@tanstack/react-query";
import React, { useMemo } from "react";

interface Props {
  from: string;
  to: string;
  userSettings: UserSettings;
}

function CategoriesStats({ userSettings, from, to }: Props) {
  const statsQuery = useQuery({
    queryKey: ["overview", "stats", "category", from, to],
    queryFn: ({ signal }) => fetchJson<GetCategoriesStatsResponseType>(
      `/api/stats/categories?from=${from}&to=${to}`, signal
    ),
  });

  const formatter = useMemo(() => {
    return GetFormatterForCurrency(userSettings.currency);
  }, [userSettings.currency]);

  if (statsQuery.isError) {
    return <Card><QueryError message="Could not load category totals." retry={statsQuery.refetch} /></Card>;
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <SkeletonWrapper isLoading={statsQuery.isPending}>
        <CategoriesCard
          formatter={formatter}
          type="expense"
          data={statsQuery.data || []}
        />
      </SkeletonWrapper>
      <SkeletonWrapper isLoading={statsQuery.isPending}>
        <CategoriesCard
          formatter={formatter}
          type="income"
          data={statsQuery.data || []}
        />
      </SkeletonWrapper>
    </div>
  );
}

function CategoriesCard({
  data,
  type,
  formatter,
}: {
  data: GetCategoriesStatsResponseType;
  type: TransactionType;
  formatter: ReturnType<typeof GetFormatterForCurrency>;
}) {
  const filteredData = data.filter((el) => el.type === type);
  const total = filteredData.reduce(
    (acc, el) => acc + Number(el.amount),
    0
  );

  return (
    <Card className="min-w-0">
      <CardHeader className="p-4 sm:p-5">
        <h3 className="section-heading">
          {type === "income" ? "Income" : "Expenses"} by Category
        </h3>
      </CardHeader>
      <CardContent className="p-4 pt-0 sm:p-5 sm:pt-0">
        {filteredData.length === 0 ? (
          <p className="flex min-h-40 items-center justify-center text-center text-sm text-muted-foreground">
            {type === "income" ? "No income" : "No expenses"} for this date range.
          </p>
        ) : (
          <ScrollArea className="h-40 pr-3 [&_[data-radix-scroll-area-viewport]>div]:!block">
            <ul className="space-y-4">
              {filteredData.map((item) => {
                const percentage = Number(item.amount) * 100 / total;

                return (
                  <li className="space-y-2" key={JSON.stringify([item.category, item.categoryIcon])}>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        <span aria-hidden="true" className="mr-1.5">{item.categoryIcon}</span>
                        {item.category}
                        <span aria-hidden="true" className="ml-2 text-xs text-muted-foreground">
                          {percentage.toFixed(0)}%
                        </span>
                      </span>
                      <span className="currency ml-auto text-right font-medium">
                        {formatter.format(item.amount)}
                      </span>
                    </div>
                    <Progress
                      aria-label={`Share of ${type === "income" ? "income" : "expenses"} for ${item.category}`}
                      className="h-1.5"
                      value={percentage}
                      indicator={type === "income" ? "bg-income" : "bg-muted-foreground"}
                    />
                  </li>
                );
              })}
            </ul>
          </ScrollArea>
        )}
      </CardContent>
    </Card>
  );
}

export default CategoriesStats;
