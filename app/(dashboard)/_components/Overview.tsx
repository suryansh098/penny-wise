"use client";

import { DateRangePicker } from "@/components/ui/date-range-picker";
import { useReportRange } from "@/hooks/use-report-range";
import { UserSettings } from "@prisma/client";
import StatsCard from "./StatsCard";
import CategoriesStats from "./CategoriesStats";

function Overview({ userSettings }: { userSettings: UserSettings }) {
  const [dateRange, setDateRange] = useReportRange();

  return (
    <section aria-labelledby="overview-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="overview-heading" className="section-heading">Overview</h2>
        <div className="w-full sm:w-auto">
          {dateRange && <DateRangePicker range={dateRange} onUpdate={setDateRange} />}
        </div>
      </div>
      {dateRange && (
        <div className="space-y-4">
          <StatsCard
            userSettings={userSettings}
            from={dateRange.from}
            to={dateRange.to}
          />

          <CategoriesStats
            userSettings={userSettings}
            from={dateRange.from}
            to={dateRange.to}
          />
        </div>
      )}
    </section>
  );
}

export default Overview;
