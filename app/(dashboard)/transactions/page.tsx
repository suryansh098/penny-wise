"use client";

import { DateRangePicker } from "@/components/ui/date-range-picker";
import { useReportRange } from "@/hooks/use-report-range";
import TransactionTable from "./_components/TransactionTable";

function TransactionPage() {
  const [dateRange, setDateRange] = useReportRange();

  return (
    <div className="workspace-container space-y-4 py-8 sm:py-10">
      <h1 className="page-heading">Transactions</h1>
      {dateRange && (
        <TransactionTable
          from={dateRange.from}
          to={dateRange.to}
          dateControl={
            <DateRangePicker range={dateRange} onUpdate={setDateRange} />
          }
        />
      )}
    </div>
  );
}

export default TransactionPage;
