"use client";

import { DateRangePicker } from "@/components/ui/date-range-picker";
import { useReportRange } from "@/hooks/use-report-range";
import TransactionTable from "./TransactionTable";

export default function TransactionRange() {
  const [dateRange, setDateRange] = useReportRange();

  return (
    <>
      {dateRange && (
        <TransactionTable
          from={dateRange.from}
          to={dateRange.to}
          dateControl={
            <DateRangePicker range={dateRange} onUpdate={setDateRange} />
          }
        />
      )}
    </>
  );
}
