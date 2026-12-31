BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "Category" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
UPDATE "Category" SET "id" = gen_random_uuid()::text WHERE "id" IS NULL;
ALTER TABLE "Category" ALTER COLUMN "id" SET NOT NULL;

CREATE TABLE IF NOT EXISTS "MonthlyBudget" (
    "userId" TEXT NOT NULL,
    "monthStart" DATE NOT NULL,
    "categoryId" TEXT NOT NULL,
    "categoryType" TEXT NOT NULL DEFAULT 'expense',
    "amount" DECIMAL(14,2) NOT NULL,
    "revision" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MonthlyBudget_pkey" PRIMARY KEY ("userId", "monthStart", "categoryId")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Category_userId_id_type_key" ON "Category" ("userId", "id", "type");
CREATE INDEX IF NOT EXISTS "MonthlyBudget_userId_categoryId_categoryType_idx"
  ON "MonthlyBudget" ("userId", "categoryId", "categoryType");

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = '"Category"'::regclass AND contype = 'p') THEN
    ALTER TABLE "Category" ADD CONSTRAINT "Category_pkey" PRIMARY KEY ("id");
  END IF;
  IF to_regclass('"Category_active_name_key"') IS NULL
     AND to_regclass('"Category_name_userId_type_key"') IS NULL THEN
    CREATE UNIQUE INDEX "Category_name_userId_type_key" ON "Category" ("name", "userId", "type");
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = '"MonthlyBudget"'::regclass AND conname = 'MonthlyBudget_userId_categoryId_categoryType_fkey') THEN
    ALTER TABLE "MonthlyBudget" ADD CONSTRAINT "MonthlyBudget_userId_categoryId_categoryType_fkey"
      FOREIGN KEY ("userId", "categoryId", "categoryType") REFERENCES "Category" ("userId", "id", "type")
      ON DELETE RESTRICT ON UPDATE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = '"MonthlyBudget"'::regclass AND conname = 'MonthlyBudget_values_check') THEN
    ALTER TABLE "MonthlyBudget" ADD CONSTRAINT "MonthlyBudget_values_check" CHECK (
      "categoryType" = 'expense' AND "amount" > 0 AND "amount" <= 999999999999.99
      AND "monthStart" BETWEEN DATE '1000-01-01' AND DATE '9999-12-01'
      AND EXTRACT(DAY FROM "monthStart") = 1
    );
  END IF;
END $$;

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "Transaction" ADD COLUMN IF NOT EXISTS "categoryId" TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = '"Transaction"'::regclass AND conname = 'Transaction_userId_categoryId_type_fkey') THEN
    ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_userId_categoryId_type_fkey"
      FOREIGN KEY ("userId", "categoryId", "type") REFERENCES "Category" ("userId", "id", "type")
      ON DELETE RESTRICT ON UPDATE RESTRICT NOT VALID;
  END IF;
END $$;

COMMIT;
