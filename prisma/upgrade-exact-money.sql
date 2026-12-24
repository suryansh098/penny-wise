\set ON_ERROR_STOP on
BEGIN;

LOCK TABLE "UserSettings", "Transaction", "MonthHistory", "YearHistory" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "Transaction" t
    LEFT JOIN "UserSettings" s ON s."userId" = t."userId"
    WHERE s."currency" IS NULL OR s."currency" NOT IN ('USD', 'EUR', 'JPY', 'GBP', 'INR')
      OR t."type" NOT IN ('income', 'expense')
      OR EXTRACT(YEAR FROM t."date") NOT BETWEEN 1000 AND 9999
      OR NOT (t."amount" > 0 AND t."amount" <= 999999999999.99)
      OR t."amount"::text::numeric <> round(t."amount"::text::numeric, CASE WHEN s."currency" = 'JPY' THEN 0 ELSE 2 END)
  ) THEN
    RAISE EXCEPTION 'Review transaction currencies, dates, types and amounts before upgrading';
  END IF;
END $$;

CREATE TEMP TABLE exact_daily ON COMMIT DROP AS
SELECT "userId",
  EXTRACT(YEAR FROM "date")::int AS "year",
  EXTRACT(MONTH FROM "date")::int - 1 AS "month",
  EXTRACT(DAY FROM "date")::int AS "day",
  COALESCE(sum("amount"::text::numeric) FILTER (WHERE "type" = 'income'), 0) AS "income",
  COALESCE(sum("amount"::text::numeric) FILTER (WHERE "type" = 'expense'), 0) AS "expense",
  count(*) AS transaction_count
FROM "Transaction"
GROUP BY 1, 2, 3, 4;

CREATE TEMP TABLE exact_monthly ON COMMIT DROP AS
SELECT "userId", "year", "month", sum("income") AS "income", sum("expense") AS "expense"
FROM exact_daily
GROUP BY 1, 2, 3;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM exact_daily e FULL JOIN "MonthHistory" h USING ("userId", "year", "month", "day")
    WHERE COALESCE(e."income", 0) <> COALESCE(round(h."income"::text::numeric, 2), 0)
       OR COALESCE(e."expense", 0) <> COALESCE(round(h."expense"::text::numeric, 2), 0)
  ) OR EXISTS (
    SELECT 1 FROM exact_monthly e FULL JOIN "YearHistory" h USING ("userId", "year", "month")
    WHERE COALESCE(e."income", 0) <> COALESCE(round(h."income"::text::numeric, 2), 0)
       OR COALESCE(e."expense", 0) <> COALESCE(round(h."expense"::text::numeric, 2), 0)
  ) THEN
    RAISE EXCEPTION 'Legacy history differs from transactions at stored currency precision';
  END IF;
END $$;

ALTER TABLE "Transaction" ALTER COLUMN "amount" TYPE numeric(14, 2) USING "amount"::text::numeric;
ALTER TABLE "UserSettings" ADD COLUMN "currencyLocked" boolean NOT NULL DEFAULT false;
UPDATE "UserSettings" s SET "currencyLocked" = true
WHERE EXISTS (SELECT FROM exact_monthly e WHERE e."userId" = s."userId");

TRUNCATE "MonthHistory", "YearHistory";
ALTER TABLE "MonthHistory" ALTER COLUMN "income" TYPE numeric(20, 2), ALTER COLUMN "expense" TYPE numeric(20, 2);
ALTER TABLE "YearHistory" ALTER COLUMN "income" TYPE numeric(20, 2), ALTER COLUMN "expense" TYPE numeric(20, 2);
INSERT INTO "MonthHistory" ("userId", "year", "month", "day", "income", "expense")
SELECT "userId", "year", "month", "day", "income", "expense" FROM exact_daily;
INSERT INTO "YearHistory" ("userId", "year", "month", "income", "expense")
SELECT "userId", "year", "month", "income", "expense" FROM exact_monthly;

DO $$
BEGIN
  IF EXISTS (
    SELECT "userId", EXTRACT(YEAR FROM "date")::int, EXTRACT(MONTH FROM "date")::int - 1,
      EXTRACT(DAY FROM "date")::int,
      COALESCE(sum("amount") FILTER (WHERE "type" = 'income'), 0),
      COALESCE(sum("amount") FILTER (WHERE "type" = 'expense'), 0), count(*)
    FROM "Transaction" GROUP BY 1, 2, 3, 4
    EXCEPT SELECT * FROM exact_daily
  ) OR (SELECT count(*) FROM "Transaction") <> COALESCE((SELECT sum(transaction_count) FROM exact_daily), 0)
  THEN
    RAISE EXCEPTION 'Exact transaction counts or totals failed reconciliation';
  END IF;
END $$;

CREATE INDEX "Transaction_userId_date_idx" ON "Transaction" ("userId", "date");
COMMIT;
