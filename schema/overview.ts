import { MAX_DATE_RANGE_DAYS } from "@/lib/constants";
import { MIN_YEAR, MAX_YEAR, storedDateRange } from "@/lib/dates";
import { z } from "zod";

const DAY_MS = 86_400_000;

export const CalendarDateSchema = z.string().date().refine((date) => {
  const year = Number(date.slice(0, 4));
  return year >= MIN_YEAR && year <= MAX_YEAR;
}, `Choose a year between ${MIN_YEAR} and ${MAX_YEAR}.`);

export const OverviewQuerySchema = z
  .object({ from: CalendarDateSchema, to: CalendarDateSchema })
  .transform(({ from, to }, ctx) => {
    const gte = new Date(from);
    const lt = new Date(Date.parse(to) + DAY_MS);
    const days = (lt.getTime() - gte.getTime()) / DAY_MS;

    if (days < 1 || days > MAX_DATE_RANGE_DAYS) {
      ctx.addIssue({
        code: "custom",
        message: days < 1
          ? "End date must be on or after the start date."
          : `Choose at most ${MAX_DATE_RANGE_DAYS} calendar days.`,
      });
      return z.NEVER;
    }

    return storedDateRange(gte, lt);
  });
