BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "ImportBatch" (
    "id" TEXT PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "result" JSONB NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "ImportBatch_userId_key_key" ON "ImportBatch" ("userId", "key");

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
