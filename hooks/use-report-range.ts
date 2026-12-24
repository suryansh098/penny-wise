import { useEffect, useState } from "react";
import { currentMonthRange, type CalendarRange } from "@/lib/dates";

export function useReportRange() {
  const [range, setRange] = useState<CalendarRange>();
  useEffect(() => setRange(currentMonthRange()), []);
  return [range, setRange] as const;
}
