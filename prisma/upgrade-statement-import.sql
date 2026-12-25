BEGIN;
SET LOCAL lock_timeout = '5s';

-- Fail before taking partial migration locks if an import or report is active.
LOCK TABLE "Transaction" IN ACCESS EXCLUSIVE MODE NOWAIT;

CREATE TABLE IF NOT EXISTS "ImportBatch" (
    "id" TEXT PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "result" JSONB NOT NULL
);

LOCK TABLE "ImportBatch" IN ACCESS EXCLUSIVE MODE NOWAIT;

CREATE UNIQUE INDEX IF NOT EXISTS "ImportBatch_userId_key_key" ON "ImportBatch" ("userId", "key");

CREATE TABLE IF NOT EXISTS "StatementImportControl" (
    "id" INTEGER PRIMARY KEY DEFAULT 1,
    "paused" BOOLEAN NOT NULL DEFAULT FALSE
);

INSERT INTO "StatementImportControl" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;

-- Guard older Vercel deployments that still write to this database.
CREATE OR REPLACE FUNCTION require_statement_imports_open() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF (SELECT "paused" FROM "StatementImportControl" WHERE "id" = 1 FOR SHARE) IS DISTINCT FROM FALSE THEN
        RAISE EXCEPTION 'CSV imports are paused' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS statement_imports_open ON "ImportBatch";
CREATE TRIGGER statement_imports_open
    BEFORE INSERT ON "ImportBatch"
    FOR EACH ROW EXECUTE FUNCTION require_statement_imports_open();

ALTER TABLE "Transaction" ADD COLUMN IF NOT EXISTS "importBatchId" TEXT;
CREATE INDEX IF NOT EXISTS "Transaction_importBatchId_idx" ON "Transaction" ("importBatchId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT FROM pg_constraint
        WHERE conname = 'Transaction_importBatchId_fkey' AND conrelid = '"Transaction"'::regclass
    ) THEN
        ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_importBatchId_fkey"
            FOREIGN KEY ("importBatchId") REFERENCES "ImportBatch" ("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;

COMMIT;
