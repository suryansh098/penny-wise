import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { PrismaClient } from "@prisma/client";

const config = process.argv[2] ? parseEnv(readFileSync(process.argv[2], "utf8")) : process.env;
const runtimeUrl = config.POSTGRES_PRISMA_URL?.trim();
const migrationUrl = config.POSTGRES_URL_NON_POOLING?.trim() || runtimeUrl
  || process.env.PENNYWISE_MIGRATION_DATABASE_URL?.trim();

if (!migrationUrl) {
  throw new Error("Provide a Vercel database URL or set PENNYWISE_MIGRATION_DATABASE_URL.");
}

function prisma(url, ...args) {
  const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", ...args], {
    env: { ...process.env, POSTGRES_PRISMA_URL: url, POSTGRES_URL_NON_POOLING: url },
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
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
  return prisma(target, "migrate", "diff", "--from-schema-datasource", schema,
    "--to-schema-datamodel", schema, "--exit-code");
}

async function pauseGuardReady() {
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
  else if (status === 2 || !await pauseGuardReady()) {
    const migrationStatus = prisma(migrationUrl, "db", "execute", "--schema", schema, "--file", "prisma/upgrade-statement-import.sql");
    process.exitCode = migrationStatus || schemaStatus();
    if (!process.exitCode && !await pauseGuardReady()) {
      throw new Error("The runtime database is missing the statement import pause control.");
    }
  }
} finally {
  await runtime.$disconnect();
}
