import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { promisify } from "node:util";
import { budgetMonthRange, shiftBudgetMonth } from "../lib/dates.ts";
import { SaveBudgetSchema } from "../schema/budget.ts";
import { asUser } from "./server-stubs.mjs";

const exec = promisify(execFile);
const url = process.env.PENNYWISE_TEST_DATABASE_URL;
const owner = "budget-owner";
const outsider = "budget-outsider";

test("budget dates include leap days and stop after the supported year range", () => {
  assert.equal(budgetMonthRange("2024-02").to, "2024-02-29");
  assert.equal(budgetMonthRange("2023-02").to, "2023-02-28");
  assert.equal(shiftBudgetMonth("2024-12", 1), "2025-01");
  assert.equal(shiftBudgetMonth("9999-12", 1), undefined);
  assert.equal(budgetMonthRange("9999-12").to, "9999-12-31");
  const input = { month: "2024-02", categoryId: randomUUID(), currency: "JPY", expectedRevision: null };
  for (const amount of ["0", "-1", "1e2", "1.25", "1000000000000.00"]) {
    assert.equal(SaveBudgetSchema.safeParse({ ...input, amount }).success, false);
  }
  assert.equal(SaveBudgetSchema.safeParse({ ...input, amount: "500" }).success, true);
});

test("category cutover and monthly limits reconcile in PostgreSQL", { skip: !url }, async (t) => {
  const database = new URL(url);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(database.hostname));
  const namespace = `budgets_${randomUUID().replaceAll("-", "")}`;
  database.searchParams.set("schema", namespace);
  process.env.POSTGRES_PRISMA_URL = database.href;
  process.env.POSTGRES_URL_NON_POOLING = database.href;
  process.env.PENNYWISE_BUDGET_PILOT_USER_IDS = `${owner},${outsider}`;
  process.env.PENNYWISE_IMPORT_PILOT_USER_IDS = owner;
  t.mock.method(console, "info", () => {});
  const { default: db } = await import("../lib/prisma.ts");
  const { CreateTransaction, DeleteTransaction } = await import("../app/(dashboard)/_actions/transactions.ts");
  const { ArchiveCategory, CreateCategory } = await import("../app/(dashboard)/_actions/categories.ts");
  const { saveBudgetLimit, removeBudgetLimit, copyBudgetLimits } = await import("../app/(dashboard)/budgets/actions.ts");
  const { UpdateUserCurrency } = await import("../app/wizard/_actions/userSettings.ts");
  const { GET: budgets } = await import("../app/api/budgets/route.ts");
  const { GET: transactions } = await import("../app/api/transactions-history/route.ts");
  const { POST: imports } = await import("../app/api/statement-import/route.ts");
  const prisma = (...args) => exec(process.execPath, ["node_modules/prisma/build/index.js", ...args]);
  const sql = (file) => prisma("db", "execute", "--schema", "prisma/schema.prisma", "--file", `prisma/${file}.sql`);
  const summary = async (month = "2024-12", user = owner) => {
    const response = await asUser(user, () => budgets(new Request(`http://localhost/?month=${month}`)));
    assert.equal(response.status, 200);
    return response.json();
  };
  const request = (body) => asUser(owner, () => imports(new Request("http://localhost/api/statement-import", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  })));

  try {
    await prisma("db", "push", "--skip-generate");
    await sql("upgrade-statement-import");
    await sql("upgrade-category-budgets");
    await db.userSettings.createMany({ data: [owner, outsider].map((userId) => ({ userId, currency: "INR" })) });
    const category = await db.category.create({ data: {
      name: "Groceries", icon: "G", type: "expense", userId: owner, createdAt: new Date("2024-01-01"),
    } });
    const foreign = await db.category.create({ data: { name: "Groceries", icon: "G", type: "expense", userId: outsider } });
    const legacy = { userId: owner, category: "Groceries", categoryIcon: "G", description: "Backdated expense",
      createdAt: new Date("2024-12-01"), date: new Date("2024-12-01"), type: "expense", amount: "420.00" };
    const linked = await db.transaction.create({ data: legacy });
    const unlinked = await db.transaction.create({ data: { ...legacy, categoryIcon: "?", amount: "1.01" } });
    const snapshot = () => db.transaction.findMany({ orderBy: { id: "asc" }, select: {
      id: true, amount: true, updatedAt: true, createdAt: true, userId: true, type: true, date: true, category: true, categoryIcon: true,
    } });
    const before = await snapshot();
    assert.equal((await asUser(owner, () => budgets(new Request("http://localhost/?month=2024-12")))).status, 503);
    await assert.rejects(db.transaction.create({ data: { ...legacy, categoryId: foreign.id } }), /constraint/i);
    await assert.rejects(sql("activate-category-budgets"), /Finish the category ID backfill before activation/);
    assert.equal((await db.transaction.findUnique({ where: { id: linked.id } })).categoryId, null);

    await t.test("old confirmation remains replayable through cutover", async () => {
      const rows = [{ line: 2, date: "2024-11-30", type: "expense", amount: "1.00", description: "Old statement", category: "Groceries" }];
      const { review } = await (await request({ stage: "review", rows, currency: "INR" })).json();
      const body = { stage: "confirm", rows, currency: "INR", snapshot: review.snapshot, key: randomUUID(),
        choices: [{ decision: "add", category: { name: "Groceries", create: false } }] };
      const first = await request(body);
      assert.equal(first.status, 200);
      const result = await first.json();
      await exec(process.execPath, ["prisma/backfill-category-ids.mjs"], {
        env: { ...process.env, PENNYWISE_MIGRATION_DATABASE_URL: database.href },
      });
      const secondBackfill = await exec(process.execPath, ["prisma/backfill-category-ids.mjs"], {
        env: { ...process.env, PENNYWISE_MIGRATION_DATABASE_URL: database.href },
      });
      assert.match(secondBackfill.stdout, /linked: 0, unresolved: 1/);
      assert.deepEqual((await snapshot()).filter(({ id }) => before.some((row) => row.id === id)), before);
      assert.equal((await db.transaction.findUnique({ where: { id: linked.id } })).categoryId, category.id);
      assert.equal((await db.transaction.findUnique({ where: { id: unlinked.id } })).categoryId, null);
      await sql("activate-category-budgets");
      await sql("activate-category-budgets");
      await assert.rejects(db.transaction.create({ data: legacy }), /constraint/i);
      assert.deepEqual(await (await request(body)).json(), result);
      assert.equal((await request({ ...body, key: randomUUID() })).status, 409);
    });

    assert.equal((await summary("1000-01")).totalSpent, "0.00");
    assert.equal((await summary("9999-12")).totalSpent, "0.00");
    const edgeRange = await asUser(owner, () => transactions(new Request(
      `http://localhost/?from=9999-12-01&to=9999-12-31&categoryId=${category.id}`,
    )));
    assert.equal(edgeRange.status, 200);
    const finalDay = { line: 2, date: "9999-12-31", type: "expense", amount: "2", description: "Final supported day", category: "Groceries" };
    const edgeImport = await request({ stage: "review", currency: "INR", rows: [finalDay] });
    assert.equal(edgeImport.status, 200);
    const key = { month: "2024-12", categoryId: category.id };
    const save = (amount, expectedRevision = null, user = owner) =>
      asUser(user, () => saveBudgetLimit({ ...key, amount, expectedRevision, currency: "INR" }));
    const invalidLimit = { categoryId: category.id, monthStart: new Date("2024-12-01"), amount: "500.00" };
    await assert.rejects(db.monthlyBudget.create({ data: { ...invalidLimit, userId: outsider } }), /constraint/i);
    await assert.rejects(db.monthlyBudget.create({ data: { ...invalidLimit, userId: owner, amount: "-1" } }), /constraint/i);
    const defaultLimit = await save("500");
    assert.ok(defaultLimit.revision);
    assert.equal((await save("500")).revision, defaultLimit.revision);
    assert.equal((await save("600")).code, "conflict");
    assert.equal((await save("500", null, outsider)).code, "not_found");
    assert.equal((await budgets(new Request("http://localhost/?month=2024-12"))).status, 401);
    assert.equal((await asUser("outside-pilot", () => budgets(new Request("http://localhost/?month=2024-12")))).status, 403);
    const scoped = (id, user = owner) => asUser(user, () => transactions(new Request(
      `http://localhost/?from=2024-12-01&to=2024-12-31&${id ? `categoryId=${id}` : "uncategorized=1"}`,
    )));

    await t.test("limits and scoped purchases agree after create and delete", async () => {
      assert.equal((await summary()).categories[0].remaining, "80.00");
      assert.deepEqual((await summary()).unresolved, { spent: "1.01", count: 1 });
      const expense = { categoryId: category.id, date: "2024-12-31", amount: "100", type: "expense" };
      assert.equal((await asUser(owner, () => CreateTransaction(expense, "INR"))).success, true);
      assert.equal((await asUser(owner, () => CreateTransaction({ ...expense, date: "2025-01-01" }, "INR"))).success, true);
      assert.equal((await summary()).categories[0].remaining, "-20.00");
      assert.equal((await summary()).totalSpent, "521.01");
      const rows = await (await scoped(category.id)).json();
      assert.equal(rows.length, 2);
      assert.equal(rows.reduce((sum, row) => sum + row.amount, 0), 520);
      assert.equal((await scoped(category.id, outsider)).status, 404);
      assert.equal((await (await scoped(null)).json())[0].id, unlinked.id);
      assert.equal((await asUser(owner, () => DeleteTransaction(rows[0].id))).success, true);
      assert.equal((await summary()).categories[0].remaining, "80.00");
    });

    await t.test("copy, concurrent editing and currency locks use the current revision", async () => {
      const body = { month: key.month, sources: [{ categoryId: category.id, revision: defaultLimit.revision }] };
      const copies = await Promise.all([asUser(owner, () => copyBudgetLimits(body)), asUser(owner, () => copyBudgetLimits(body))]);
      assert.deepEqual(copies.map(({ inserted }) => inserted).sort(), [0, 1]);
      assert.equal((await summary("2025-01")).categories[0].limit, "500.00");
      const edits = await Promise.all([save("510", defaultLimit.revision), save("520", defaultLimit.revision)]);
      assert.equal(edits.filter(({ code }) => code === "conflict").length, 1);
      assert.equal((await asUser(owner, () => removeBudgetLimit({ ...key, expectedRevision: defaultLimit.revision }))).code, "conflict");
      const [first, change] = await Promise.all([
        asUser(outsider, () => saveBudgetLimit({ ...key, categoryId: foreign.id, amount: "500", expectedRevision: null, currency: "INR" })),
        asUser(outsider, () => UpdateUserCurrency("JPY")),
      ]);
      if (first.revision) assert.match(change.error, /locked/);
      else assert.equal(first.code, "conflict");
    });

    await t.test("archive, replacement and old in-progress reviews keep identities separate", async () => {
      assert.equal((await asUser(owner, () => ArchiveCategory(category.id))).success, true);
      const replacement = await asUser(owner, () => CreateCategory({ name: "Groceries", icon: "G", type: "expense" }));
      assert.notEqual(replacement.category.id, category.id);
      assert.match((await asUser(owner, () => CreateTransaction({
        categoryId: category.id, type: "expense", date: "2024-12-12", amount: "9",
      }, "INR"))).error, /category/);
      const rows = [{ line: 2, date: "2024-12-11", type: "expense", amount: "5.00", description: "New", category: "Groceries" }];
      const { review } = await (await request({ stage: "review", rows, currency: "INR" })).json();
      const v2 = { stage: "confirm", categoryVersion: 2, rows, currency: "INR", snapshot: review.snapshot, key: randomUUID() };
      const choices = (id) => [{ decision: "add", category: { name: "Groceries", create: false, id } }];
      assert.equal((await request({ ...v2, choices: choices(category.id) })).status, 409);
      assert.equal((await request({ ...v2, choices: choices(replacement.category.id) })).status, 200);
      const { categories } = await summary();
      assert.equal(categories.find(({ id }) => id === category.id).spent, "420.00");
      assert.equal(categories.find(({ id }) => id === replacement.category.id).spent, "5.00");
      assert.equal(categories.find(({ id }) => id === replacement.category.id).limit, null);
    });
  } finally {
    await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${namespace}" CASCADE`);
    await db.$disconnect();
  }
});
