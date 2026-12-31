import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";

const url = process.env.PENNYWISE_TEST_DATABASE_URL;
const runFile = promisify(execFile);
const mismatch = /must target the same PostgreSQL database and schema/;

test("deployment migrates the Vercel database ahead of a stale fallback and checks the runtime schema", { skip: !url }, async () => {
  const database = new URL(url);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(database.hostname), "Use a disposable local database");
  const schema = `import_migration_${randomUUID().replaceAll("-", "")}`;
  database.searchParams.set("schema", schema);
  const fallback = new URL(database);
  const fallbackSchema = `${schema}_fallback`;
  fallback.searchParams.set("schema", fallbackSchema);
  const prisma = new PrismaClient({ datasourceUrl: database.href });
  const fallbackPrisma = new PrismaClient({ datasourceUrl: fallback.href });
  const otherDatabase = new URL(database);
  otherDatabase.pathname = `/${schema}`;
  const directory = mkdtempSync(join(tmpdir(), "pennywise-deploy-"));
  const configPath = join(directory, "vercel.env");
  const cli = "node_modules/prisma/build/index.js";
  const schemaPath = "prisma/schema.prisma";

  async function run(expected, args, target = database) {
    const env = {
      ...process.env,
      POSTGRES_PRISMA_URL: target.href,
      POSTGRES_URL_NON_POOLING: target.href,
      PENNYWISE_MIGRATION_DATABASE_URL: fallback.href,
    };
    const result = await runFile(process.execPath, args, { env, timeout: 20_000 }).catch((error) => error);
    const output = result.stderr || result.stdout || result.message;
    assert.equal(result instanceof Error ? result.code : 0, expected, output);
    return output;
  }

  function check(expected, target) {
    return run(expected, [cli, "migrate", "diff", "--from-schema-datasource", schemaPath, "--to-schema-datamodel", schemaPath, "--exit-code"], target);
  }

  function deploy(expected, config) {
    writeFileSync(configPath, config);
    return run(expected, ["prisma/deploy-statement-import.mjs", configPath]);
  }

  const config = (runtime, direct = runtime) => `POSTGRES_PRISMA_URL="${runtime.href}"\nPOSTGRES_URL_NON_POOLING="${direct.href}"\n`;
  let otherDatabaseCreated = false;
  try {
    for (const [target, client] of [[database, prisma], [fallback, fallbackPrisma]]) {
      await run(0, [cli, "db", "push", "--skip-generate"], target);
      await client.$executeRaw`ALTER TABLE "Transaction" DROP COLUMN "importBatchId"`;
      await client.$executeRaw`DROP TABLE "ImportBatch"`;
      await client.$executeRaw`DROP TABLE "StatementImportControl"`;
      await client.$executeRaw`DROP INDEX "Transaction_userId_type_categoryId_date_idx"`;
      await client.$executeRaw`ALTER TABLE "Transaction" DROP CONSTRAINT "Transaction_userId_categoryId_type_fkey"`;
    }
    await prisma.$executeRaw`
      INSERT INTO "Transaction" (id, "updatedAt", "userId", amount, description, date, type, category, "categoryIcon")
      SELECT id, NOW(), 'test', 350.00, '', '2024-06-02', 'expense', 'Dining', 'D'
      FROM (VALUES ('manual'), ('delete-before-upgrade')) AS legacy(id)
    `;
    await prisma.userSettings.create({ data: { userId: "test", currency: "INR", currencyLocked: true } });
    const period = { userId: "test", year: 2024, month: 5, income: 0, expense: 700 };
    await prisma.monthHistory.create({ data: { ...period, day: 2 } });
    await prisma.yearHistory.create({ data: period });
    assert.match(await deploy(1, config(fallback, database)), mismatch);
    await check(2);
    await run(0, ["--import", "./tests/register.mjs", "--input-type=module", "-e", `
      import assert from "node:assert/strict";
      import { asUser } from "./tests/server-stubs.mjs";
      import { DeleteTransaction } from "./app/(dashboard)/_actions/transactions.ts";
      assert.deepEqual(await asUser("test", () => DeleteTransaction("delete-before-upgrade")), { success: true });
    `]);
    await prisma.$transaction(async (tx) => {
      await tx.transaction.findMany({ select: { id: true }, take: 1 });
      assert.match(await deploy(1, config(database)), /could not obtain lock on relation "Transaction"/);
    }, { timeout: 22_000 });
    await deploy(0, `POSTGRES_PRISMA_URL="${database.href}"\n`);
    const [ready] = await prisma.$queryRaw`
      SELECT
        (SELECT indisvalid FROM pg_index WHERE indexrelid =
          '"Transaction_userId_type_categoryId_date_idx"'::regclass) AS index_ready,
        (SELECT convalidated FROM pg_constraint WHERE conrelid = '"Transaction"'::regclass
          AND conname = 'Transaction_userId_categoryId_type_fkey') AS foreign_key_ready
    `;
    assert.deepEqual(ready, { index_ready: true, foreign_key_ready: true });
    await prisma.$executeRaw`DROP INDEX "Transaction_userId_type_categoryId_date_idx"`;
    await prisma.$executeRaw`
      INSERT INTO "Transaction" (id, "updatedAt", "userId", amount, description, date, type, category, "categoryIcon")
      VALUES ('duplicate-owner', NOW(), 'test', 1.00, '', '2024-06-02', 'expense', 'Dining', 'D')
    `;
    await assert.rejects(prisma.$executeRaw`
      CREATE UNIQUE INDEX CONCURRENTLY "Transaction_userId_type_categoryId_date_idx" ON "Transaction" ("userId")
    `, (error) => error.meta?.code === "23505");
    await deploy(0, config(database));
    const [repaired] = await prisma.$queryRaw`
      SELECT indisvalid AS valid, indnkeyatts AS columns FROM pg_index
      WHERE indexrelid = '"Transaction_userId_type_categoryId_date_idx"'::regclass
    `;
    assert.deepEqual(repaired, { valid: true, columns: 4 });
    await prisma.transaction.delete({ where: { id: "duplicate-owner" } });


    await prisma.statementImportControl.update({ where: { id: 1 }, data: { paused: true } });
    const pooled = new URL(database);
    pooled.searchParams.set("connection_limit", "2");
    await deploy(0, config(pooled, database));
    assert.equal((await prisma.statementImportControl.findUniqueOrThrow({ where: { id: 1 } })).paused, true);
    const legacyWrite = (client = prisma) => client.importBatch.create({
      data: { userId: "test", key: randomUUID(), requestHash: "legacy", currency: "INR", result: {} },
    });
    await assert.rejects(legacyWrite(), /CSV imports are paused/);
    await check(2);
    await check(2, fallback);

    await deploy(0, "");
    await check(2, fallback);
    assert.match(await deploy(1, config(fallback, database)), mismatch);
    assert.equal((await fallbackPrisma.statementImportControl.findUniqueOrThrow({ where: { id: 1 } })).paused, false);
    await fallbackPrisma.statementImportControl.update({ where: { id: 1 }, data: { paused: true } });
    await fallbackPrisma.$executeRaw`ALTER TABLE "ImportBatch" DISABLE TRIGGER statement_imports_open`;
    await deploy(0, "");
    await assert.rejects(legacyWrite(fallbackPrisma), /CSV imports are paused/);
    await prisma.$executeRawUnsafe(`CREATE DATABASE "${schema}"`);
    otherDatabaseCreated = true;
    const other = new PrismaClient({ datasourceUrl: otherDatabase.href });
    try {
      await other.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
      assert.match(await deploy(1, config(otherDatabase, database)), mismatch);
    } finally {
      await other.$disconnect();
    }
    const row = await prisma.transaction.findUniqueOrThrow({ where: { id: "manual" } });
    assert.equal(row.amount.toFixed(2), "350.00");
    assert.equal(row.importBatchId, null);
    assert.equal(await prisma.importBatch.count(), 0);
    await prisma.statementImportControl.update({ where: { id: 1 }, data: { paused: false } });
    await prisma.$transaction(async (tx) => {
      await tx.importBatch.findMany({ take: 1 });
      await tx.transaction.findMany({ take: 1 });
      await deploy(0, config(pooled, database));
      assert.ok((await legacyWrite(tx)).id);
    }, { timeout: 22_000 });
    const [monthly] = await prisma.yearHistory.findMany();
    assert.equal(monthly.expense.toFixed(2), "350.00");
  } finally {
    if (otherDatabaseCreated) await prisma.$executeRawUnsafe(`DROP DATABASE "${schema}"`);
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${fallbackSchema}" CASCADE`);
    await Promise.all([prisma.$disconnect(), fallbackPrisma.$disconnect()]);
    rmSync(directory, { recursive: true, force: true });
  }
});
