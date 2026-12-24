import { endOfMonth, endOfWeek, format, startOfMonth, startOfWeek, subDays, subMonths, subWeeks } from "date-fns";

export const MIN_YEAR = 1000;
export const MAX_YEAR = 9999;

export type CalendarRange = { from: string; to: string };

export function calendarDate(date: Date) {
  return format(date, "yyyy-MM-dd");
}

export function datePresets(today: Date) {
  const yesterday = subDays(today, 1);
  const lastWeek = subWeeks(today, 1);
  const lastMonth = subMonths(today, 1);

  const presets: [string, Date, Date][] = [
    ["Today", today, today],
    ["Yesterday", yesterday, yesterday],
    ["Last 7 days", subDays(today, 6), today],
    ["Last 14 days", subDays(today, 13), today],
    ["Last 30 days", subDays(today, 29), today],
    ["This Week", startOfWeek(today), today],
    ["Last Week", startOfWeek(lastWeek), endOfWeek(lastWeek)],
    ["This Month", startOfMonth(today), today],
    ["Last Month", startOfMonth(lastMonth), endOfMonth(lastMonth)],
  ];
  return presets.map(([label, from, to]) => ({
    label,
    range: { from: calendarDate(from), to: calendarDate(to) },
  }));
}

export function currentMonthRange(today = new Date()): CalendarRange {
  return { from: calendarDate(startOfMonth(today)), to: calendarDate(today) };
}
