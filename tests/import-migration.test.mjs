import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PrismaClient } from "@prisma/client";

const url = process.env.PENNYWISE_TEST_DATABASE_URL;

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
  const directory = mkdtempSync(join(tmpdir(), "pennywise-deploy-"));
  const configPath = join(directory, "vercel.env");
  const cli = "node_modules/prisma/build/index.js";
  const schemaPath = "prisma/schema.prisma";

  function run(expected, args, target = database) {
    const env = {
      ...process.env,
      POSTGRES_PRISMA_URL: target.href,
      POSTGRES_URL_NON_POOLING: target.href,
      PENNYWISE_MIGRATION_DATABASE_URL: fallback.href,
    };
    const result = spawnSync(process.execPath, args, { env, encoding: "utf8" });
    assert.equal(result.status, expected, result.stderr || result.stdout);
  }

  function check(expected, target) {
    run(expected, [cli, "migrate", "diff", "--from-schema-datasource", schemaPath, "--to-schema-datamodel", schemaPath, "--exit-code"], target);
  }

  function deploy(expected, config) {
    writeFileSync(configPath, config);
    run(expected, ["prisma/deploy-statement-import.mjs", configPath]);
  }

  try {
    for (const [target, client] of [[database, prisma], [fallback, fallbackPrisma]]) {
      run(0, [cli, "db", "push", "--skip-generate"], target);
      await client.$executeRaw`ALTER TABLE "Transaction" DROP COLUMN "importBatchId"`;
      await client.$executeRaw`DROP TABLE "ImportBatch"`;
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
    check(2);
    run(0, ["--import", "./tests/register.mjs", "--input-type=module", "-e", `
      import assert from "node:assert/strict";
      import { asUser } from "./tests/server-stubs.mjs";
      import { DeleteTransaction } from "./app/(dashboard)/_actions/transactions.ts";
      assert.deepEqual(await asUser("test", () => DeleteTransaction("delete-before-upgrade")), { success: true });
    `]);
    const vercelConfig = `POSTGRES_PRISMA_URL="${database.href}"\nPOSTGRES_URL_NON_POOLING="${database.href}"\n`;
    deploy(0, `POSTGRES_PRISMA_URL="${database.href}"\n`);
    deploy(0, vercelConfig);
    check(0);
    check(2, fallback);

    // A mismatched runtime database must stop deployment, even if the direct connection is current.
    deploy(2, `POSTGRES_PRISMA_URL="${fallback.href}"\nPOSTGRES_URL_NON_POOLING="${database.href}"\n`);
    deploy(0, "");
    check(0, fallback);
    const row = await prisma.transaction.findUniqueOrThrow({ where: { id: "manual" } });
    assert.equal(row.amount.toFixed(2), "350.00");
    assert.equal(row.importBatchId, null);
    assert.equal(await prisma.importBatch.count(), 0);
    const [monthly] = await prisma.yearHistory.findMany();
    assert.equal(monthly.expense.toFixed(2), "350.00");
  } finally {
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${fallbackSchema}" CASCADE`);
    await Promise.all([prisma.$disconnect(), fallbackPrisma.$disconnect()]);
    rmSync(directory, { recursive: true, force: true });
  }
});
