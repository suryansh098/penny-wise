import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { PrismaClient } from "@prisma/client";

const config = parseEnv(readFileSync(process.argv[2], "utf8"));
const runtimeUrl = config.POSTGRES_PRISMA_URL?.trim();
const migrationUrl = config.POSTGRES_URL_NON_POOLING?.trim() || runtimeUrl
  || process.env.PENNYWISE_MIGRATION_DATABASE_URL?.trim();

if (!migrationUrl) {
  throw new Error("Provide a Vercel database URL or set PENNYWISE_MIGRATION_DATABASE_URL.");
}

function prisma(url, args, capture = false) {
  const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", ...args], {
    env: { ...process.env, POSTGRES_PRISMA_URL: url, POSTGRES_URL_NON_POOLING: url },
    ...(capture ? { encoding: "utf8" } : { stdio: "inherit" }),
  });
  if (result.error) throw result.error;
  return result;
}

const schema = "prisma/schema.prisma";
const target = runtimeUrl || migrationUrl;
const runtime = new PrismaClient({ datasourceUrl: target });

async function verifySameTarget() {
  if (target === migrationUrl) return;
  const migration = new PrismaClient({ datasourceUrl: migrationUrl });
  const key = randomBytes(8).readBigInt64BE();
  // The lock is visible only in this database and is released when the transaction ends.
  const probe = (db) => db.$queryRaw`
    SELECT current_schema()::text AS schema, pg_try_advisory_xact_lock(${key}) AS acquired
  `;
  try {
    await migration.$transaction(async (tx) => {
      const [direct] = await probe(tx);
      const [pooled] = await probe(runtime);
      if (!direct.acquired || pooled.acquired || !direct.schema || direct.schema !== pooled.schema) {
        throw new Error("The migration and runtime URLs must target the same PostgreSQL database and schema.");
      }
    }, { timeout: 15_000 });
  } finally {
    await migration.$disconnect();
  }
}

function schemaStatus() {
  const diff = prisma(target, ["migrate", "diff", "--from-schema-datasource", schema,
    "--to-schema-datamodel", schema, "--script", "--exit-code"], true);
  if (diff.status === 2) {
    const changes = diff.stdout.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("--"));
    // The expanded schema deliberately retains the legacy unique index until old writers are drained.
    if (changes.length === 1 && changes[0] === 'DROP INDEX "Category_name_userId_type_key";') return 0;
    console.info(diff.stdout);
  } else if (diff.status !== 0) {
    console.error(diff.stderr);
  }
  return diff.status ?? 1;
}

function apply(file) {
  return prisma(migrationUrl, ["db", "execute", "--schema", schema, "--file", file]).status ?? 1;
}

async function finishCategoryUpgrade() {
  const migration = new PrismaClient({ datasourceUrl: migrationUrl });
  try {
    const [stage] = await migration.$queryRaw`
      SELECT
        (SELECT indisvalid FROM pg_index WHERE indexrelid =
          to_regclass('"Transaction_userId_type_categoryId_date_idx"')) AS index_valid,
        (SELECT convalidated FROM pg_constraint WHERE conrelid = '"Transaction"'::regclass
          AND conname = 'Transaction_userId_categoryId_type_fkey') AS foreign_key_valid
    `;
    if (stage.index_valid === false) {
      await migration.$executeRaw`DROP INDEX CONCURRENTLY "Transaction_userId_type_categoryId_date_idx"`;
    }
    if (!stage.index_valid) {
      await migration.$executeRaw`
        CREATE INDEX CONCURRENTLY IF NOT EXISTS "Transaction_userId_type_categoryId_date_idx"
          ON "Transaction" ("userId", "type", "categoryId", "date")
      `;
    }
    if (!stage.foreign_key_valid) {
      await migration.$executeRaw`
        ALTER TABLE "Transaction" VALIDATE CONSTRAINT "Transaction_userId_categoryId_type_fkey"
      `;
    }
  } finally {
    await migration.$disconnect();
  }
}

async function categorySchemaReady() {
  const [stage] = await runtime.$queryRaw`
    SELECT EXISTS (
      SELECT FROM pg_constraint WHERE conrelid = to_regclass('"MonthlyBudget"')
        AND conname = 'MonthlyBudget_values_check' AND convalidated
    ) AS values_ready,
    to_regclass('"Category_name_userId_type_key"') IS NOT NULL AS legacy_index,
    EXISTS (
      SELECT FROM pg_index WHERE indexrelid = to_regclass('"Category_active_name_key"')
        AND indrelid = to_regclass('"Category"') AND indisunique AND indisvalid
        AND pg_get_expr(indpred, indrelid) = '("archivedAt" IS NULL)'
        AND pg_get_indexdef(indexrelid, 1, false) = '"userId"'
        AND pg_get_indexdef(indexrelid, 2, false) = 'type'
        AND pg_get_indexdef(indexrelid, 3, false) = 'name' AND indnkeyatts = 3
    ) AS active_index,
    EXISTS (
      SELECT FROM pg_constraint WHERE conrelid = to_regclass('"Transaction"')
      AND conname = 'Transaction_categoryId_required' AND pg_get_expr(conbin, conrelid) = '("categoryId" IS NOT NULL)'
    ) AS identity_guard,
    EXISTS (
      SELECT FROM pg_index WHERE indexrelid =
        to_regclass('"Transaction_userId_type_categoryId_date_idx"') AND indisvalid
    ) AS transaction_index,
    EXISTS (
      SELECT FROM pg_constraint WHERE conrelid = to_regclass('"Transaction"')
        AND conname = 'Transaction_userId_categoryId_type_fkey' AND convalidated
    ) AS transaction_fk
  `;
  return stage.values_ready && stage.transaction_index && stage.transaction_fk && (stage.identity_guard
    ? stage.active_index && !stage.legacy_index
    : stage.legacy_index && !stage.active_index);
}

async function pauseGuardReady() {
  const [schemaReady] = await runtime.$queryRaw`
    SELECT to_regclass('"StatementImportControl"') IS NOT NULL
      AND to_regclass('"ImportBatch_userId_key_key"') IS NOT NULL
      AND to_regclass('"Transaction_importBatchId_idx"') IS NOT NULL
      AND EXISTS (SELECT FROM pg_constraint WHERE conrelid = to_regclass('"Transaction"')
        AND conname = 'Transaction_importBatchId_fkey') AS ready
  `;
  if (!schemaReady.ready) return false;
  const [control] = await runtime.$queryRaw`
    SELECT EXISTS (SELECT FROM "StatementImportControl" WHERE "id" = 1 FOR SHARE)
      AND EXISTS (SELECT FROM pg_trigger
        WHERE tgrelid = '"ImportBatch"'::regclass AND tgname = 'statement_imports_open'
        AND tgenabled IN ('O', 'A')) AS active
  `;
  return control.active;
}

try {
  await verifySameTarget();
  const status = schemaStatus();
  if (status !== 0 && status !== 2) process.exitCode = status;
  else {
    if (!await pauseGuardReady()) {
      process.exitCode = apply("prisma/upgrade-statement-import.sql");
    }
    if (!process.exitCode && (status === 2 || !await categorySchemaReady())) {
      process.exitCode = apply("prisma/upgrade-category-budgets.sql");
      if (!process.exitCode) await finishCategoryUpgrade();
    }
    if (!process.exitCode) {
      process.exitCode = schemaStatus();
      if (!process.exitCode && (!await pauseGuardReady() || !await categorySchemaReady())) {
        throw new Error("The runtime database is missing a verified import or category guard.");
      }
    }
  }
} finally {
  await runtime.$disconnect();
}
