"use client";

import type { GetHistoryPeriodsResponseType } from "@/app/api/history-periods/route";
import QueryError from "@/components/QueryError";
import { fetchJson } from "@/lib/queries";
import type { GetHistoryDataResponseType } from "@/app/api/history-data/route";
import { Card, CardContent } from "@/components/ui/card";
import { GetFormatterForCurrency } from "@/lib/helpers";
import { Period, TimeFrame } from "@/lib/types";
import { UserSettings } from "@prisma/client";
import { useMemo, useState } from "react";
import HistoryPeriodSelector from "./HistoryPeriodSelector";
import { useQuery } from "@tanstack/react-query";
import SkeletonWrapper from "@/components/SkeletonWrapper";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";

type HistoryPoint = GetHistoryDataResponseType[number];

const series = [
  { key: "income", label: "Income", color: "hsl(var(--income))" },
  { key: "expense", label: "Expenses", color: "hsl(var(--expense))" },
] as const;

function periodLabel({ year, month, day }: HistoryPoint, timeframe: TimeFrame) {
  const date = new Date(year, month, day || 1);
  return date.toLocaleDateString(undefined, timeframe === "year" ? { month: "short" } : { day: "2-digit" });
}

function History({ userSettings }: { userSettings: UserSettings }) {
  const [timeframe, setTimeframe] = useState<TimeFrame>("month");
  const [period, setPeriod] = useState<Period>({
    month: new Date().getMonth(),
    year: new Date().getFullYear(),
  });

  const formatter = useMemo(() => {
    return GetFormatterForCurrency(userSettings.currency);
  }, [userSettings.currency]);

  const axisFormatter = useMemo(() => new Intl.NumberFormat(formatter.locale, {
    style: "currency",
    currency: userSettings.currency,
    notation: "compact",
    maximumFractionDigits: 1,
  }), [formatter, userSettings.currency]);

  const periodsQuery = useQuery({
    queryKey: ["overview", "history", "periods"],
    queryFn: ({ signal }) => fetchJson<GetHistoryPeriodsResponseType>("/api/history-periods", signal),
  });
  const years = periodsQuery.data ?? [];
  const selectedYear = years.includes(period.year) ? period.year : years.at(-1) ?? period.year;
  const activePeriod = { year: selectedYear, month: period.month };
  const historyDataQuery = useQuery({
    queryKey: ["overview", "history", timeframe, activePeriod],
    enabled: periodsQuery.isSuccess,
    queryFn: ({ signal }) => fetchJson<GetHistoryDataResponseType>(
      `/api/history-data?timeframe=${timeframe}&year=${selectedYear}&month=${period.month}`, signal
    ),
  });
  const data = historyDataQuery.data ?? [];

  return (
    <section aria-labelledby="history-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="history-heading" className="section-heading">History</h2>
        {periodsQuery.isSuccess && (
          <HistoryPeriodSelector
            period={activePeriod}
            setPeriod={setPeriod}
            timeframe={timeframe}
            setTimeframe={setTimeframe}
            years={years}
          />
        )}
      </div>
      <Card>
        <CardContent className="space-y-4 p-4 sm:p-5">
          <ul aria-label="Chart legend" className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
            {series.map(({ key, label, color }) => (
              <li key={key} className="flex items-center gap-2">
                <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ backgroundColor: color }} />
                {label}
              </li>
            ))}
          </ul>
          {periodsQuery.isError ? (
            <QueryError message="Could not load history periods." retry={periodsQuery.refetch} />
          ) : historyDataQuery.isError ? (
            <QueryError message="Could not load history." retry={historyDataQuery.refetch} />
          ) : (
            <SkeletonWrapper isLoading={historyDataQuery.isPending}>
              {data.length > 0 ? (
              <ResponsiveContainer width="100%" height={280} minWidth={0}>
                <BarChart
                  data={data}
                  barCategoryGap="18%"
                  maxBarSize={24}
                  accessibilityLayer
                  title="Income and expenses by period"
                >
                  <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
                  <XAxis
                    tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={14}
                    dataKey={(point: HistoryPoint) => periodLabel(point, timeframe)}
                  />
                  <YAxis
                    className="currency"
                    tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={64}
                    tickFormatter={(value: number) => axisFormatter.format(value)}
                  />
                  {/* Recharts paints the SVG cursor in child order. Keep it behind the bars. */}
                  <Tooltip
                    cursor={{ fill: "hsl(var(--muted))" }}
                    isAnimationActive={false}
                    content={({ active, payload, label }) => active && payload?.length ? (
                      <CustomTooltip
                        point={payload[0].payload}
                        label={String(label ?? "")}
                        currencyFormatter={formatter}
                      />
                    ) : null}
                  />
                  {series.map(({ key, label, color }) => (
                    <Bar
                      key={key}
                      dataKey={(point: HistoryPoint) => Number(point[key])}
                      name={label}
                      fill={color}
                      radius={[2, 2, 0, 0]}
                      isAnimationActive={false}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-[280px] flex-col items-center justify-center gap-1 px-4 text-center text-sm">
                <p className="font-medium">No transactions for this period</p>
                <p className="text-muted-foreground">Choose a different month or year, or add a transaction.</p>
              </div>
            )}
            </SkeletonWrapper>
          )}
          {periodsQuery.isSuccess && historyDataQuery.isSuccess && data.length > 0 && (
            <details className="border-t pt-2 text-sm">
              <summary className="w-fit cursor-pointer rounded-md py-2 font-medium text-muted-foreground hover:text-foreground">
                View Chart Data
              </summary>
              <Table className="table-fixed" aria-label="Income and expenses by period">
                <TableHeader className="bg-muted">
                  <TableRow>
                    <TableHead scope="col" className="px-2">{timeframe === "year" ? "Month" : "Day"}</TableHead>
                    <TableHead scope="col" className="px-2 text-right">Income</TableHead>
                    <TableHead scope="col" className="px-2 text-right">Expenses</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.map((point) => (
                    <TableRow key={`${point.year}-${point.month}-${point.day ?? 1}`}>
                      <TableCell className="p-2">{periodLabel(point, timeframe)}</TableCell>
                      <TableCell className="currency p-2 text-right">{formatter.format(point.income)}</TableCell>
                      <TableCell className="currency p-2 text-right">{formatter.format(point.expense)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </details>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

function CustomTooltip({
  point,
  label,
  currencyFormatter,
}: {
  point: HistoryPoint;
  label: string;
  currencyFormatter: ReturnType<typeof GetFormatterForCurrency>;
}) {
  return (
    <div className="w-max max-w-52 rounded-md border bg-popover p-3 text-xs text-popover-foreground">
      <p className="mb-2 font-medium">{label}</p>
      <dl className="space-y-1.5">
        {[
          ...series.map(({ key, label }) => ({ label, value: point[key] })),
          { label: "Balance", value: point.balance },
        ].map(({ label, value }) => (
          <div key={label} className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="currency min-w-0 text-right font-medium">{currencyFormatter.format(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default History;
