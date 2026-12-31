BEGIN;
SET LOCAL lock_timeout = '5s';

-- Freeze the category and transaction rows until the compatibility checks and cutover commit.
LOCK TABLE "Transaction", "Category" IN SHARE MODE;

CREATE UNIQUE INDEX IF NOT EXISTS "Category_active_name_key" ON "Category" ("userId", "type", "name")
  WHERE "archivedAt" IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_index WHERE indexrelid = '"Category_active_name_key"'::regclass
      AND indrelid = '"Category"'::regclass AND indisunique AND indisvalid
      AND pg_get_expr(indpred, indrelid) = '("archivedAt" IS NULL)'
      AND pg_get_indexdef(indexrelid, 1, false) = '"userId"'
      AND pg_get_indexdef(indexrelid, 2, false) = 'type'
      AND pg_get_indexdef(indexrelid, 3, false) = 'name' AND indnkeyatts = 3
  ) THEN
    RAISE EXCEPTION 'The active category uniqueness index failed verification';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = '"Transaction"'::regclass AND conname = 'Transaction_categoryId_required') THEN
    -- Use the same eligibility rules as backfill-category-ids.mjs.
    IF EXISTS (
      SELECT 1 FROM "Transaction" t JOIN "Category" c
        ON c."userId" = t."userId" AND c."type" = t."type"
        AND c."name" = t."category" AND c."icon" = t."categoryIcon"
        AND c."createdAt" <= t."createdAt" AND c."archivedAt" IS NULL
      WHERE t."categoryId" IS NULL
    ) THEN
      RAISE EXCEPTION 'Finish the category ID backfill before activation';
    END IF;

    ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_categoryId_required"
      CHECK ("categoryId" IS NOT NULL) NOT VALID;
  END IF;
END $$;

DROP INDEX IF EXISTS "Category_name_userId_type_key";

COMMIT;
