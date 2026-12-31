import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { asUser } from "./server-stubs.mjs";

const url = process.env.PENNYWISE_TEST_DATABASE_URL;

test("authenticated writes, exact reports, concurrency and rollback in PostgreSQL", { skip: !url }, async (t) => {
  const database = new URL(url);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(database.hostname), "Use a disposable local database");
  process.env.POSTGRES_PRISMA_URL = url;
  process.env.POSTGRES_URL_NON_POOLING = url;

  const { default: prisma } = await import("../lib/prisma.ts");
  const { CreateCategory } = await import("../app/(dashboard)/_actions/categories.ts");
  const { CreateTransaction, DeleteTransaction } = await import("../app/(dashboard)/_actions/transactions.ts");
  const { UpdateUserCurrency } = await import("../app/wizard/_actions/userSettings.ts");
  const { GET: settings } = await import("../app/api/user-settings/route.ts");
  const { GET: balance } = await import("../app/api/stats/balance/route.ts");
  const { GET: categories } = await import("../app/api/stats/categories/route.ts");
  const { GET: transactions } = await import("../app/api/transactions-history/route.ts");
  const { GET: periods } = await import("../app/api/history-periods/route.ts");
  const { GET: history } = await import("../app/api/history-data/route.ts");

  const alice = `test-${randomUUID()}`;
  const bob = `test-${randomUUID()}`;
  const where = { userId: { in: [alice, bob] } };
  const expense = { type: "expense", categoryId: "", date: "1999-01-01", amount: "0.10" };
  const range = "?from=1999-01-01&to=1999-01-08";
  const get = (fn, query = range, user = alice) => asUser(user, () => fn(new Request(`http://localhost/${query}`)));
  async function save(form = expense) {
    const result = await asUser(alice, () => CreateTransaction(form, "INR"));
    assert.equal(result.success, true);
  }

  try {
    await t.test("reads do not create settings, and concurrent onboarding creates one row", async () => {
      assert.equal(await (await get(settings)).json(), null);
      const results = await Promise.all([
        asUser(alice, () => UpdateUserCurrency("INR")),
        asUser(alice, () => UpdateUserCurrency("INR")),
      ]);
      assert.ok(results.every((result) => result.settings?.currency === "INR"));
      assert.equal(await prisma.userSettings.count({ where }), 1);
      await asUser(bob, () => UpdateUserCurrency("USD"));
    });

    await t.test("typed category lookup rejects opposite-type-only matches and reports duplicate names", async () => {
      const income = await asUser(alice, () => CreateCategory({ name: "Gift", icon: "🎁", type: "income" }));
      expense.categoryId = income.category.id;
      assert.match((await asUser(alice, () => CreateTransaction(expense, "INR"))).error, /category/);
      assert.equal((await get(settings).then((response) => response.json())).currencyLocked, false);
      const category = { name: " Gift ", icon: "💸", type: "expense" };
      const created = await asUser(alice, () => CreateCategory(category));
      expense.categoryId = created.category.id;
      const duplicate = await asUser(alice, () => CreateCategory(category));
      assert.match(duplicate.error, /already exists/);
    });

    await t.test("reports include the end day, preserve exact sums, and isolate accounts", async () => {
      await Promise.all([save(), save({ ...expense, amount: "0.20", date: "1999-01-08" })]);
      await prisma.transaction.updateMany({
        where: { userId: alice, date: new Date("1999-01-08") },
        data: { date: new Date("1999-01-08T23:59:59.999Z") },
      });
      assert.deepEqual(await (await get(balance)).json(), { income: "0.00", expense: "0.30", balance: "-0.30" });
      assert.deepEqual(await (await get(categories)).json(), [
        { category: "Gift", categoryIcon: "💸", type: "expense", amount: "0.30" },
      ]);
      const records = await (await get(transactions)).json();
      assert.deepEqual(records.map(({ amount, date, categoryIcon }) => [amount, date, categoryIcon]), [
        [0.20, "1999-01-08", "💸"], [0.10, "1999-01-01", "💸"],
      ]);
      assert.deepEqual(await (await get(transactions, range, bob)).json(), []);
      assert.equal((await asUser(bob, () => DeleteTransaction(records[0].id))).error, "Transaction not found.");
      assert.equal((await (await get(history, "?timeframe=year&month=0&year=1999")).json())[0].expense, "0.30");
      assert.deepEqual(await (await get(periods)).json(), [1999]);
      assert.match((await asUser(alice, () => UpdateUserCurrency("USD"))).error, /locked/);
      for (const route of [balance, categories, transactions, history]) {
        const response = await get(route, "");
        assert.equal(response.status, 400);
        assert.equal(typeof (await response.json()).error, "string");
      }
    });

    await t.test("an aggregate failure rolls back the transaction and the preceding daily write", async () => {
      const period = { userId: alice, year: 1998, month: 0 };
      await prisma.yearHistory.create({ data: { ...period, income: 0, expense: "999999999999999999.99" } });
      await assert.rejects(asUser(alice, () => CreateTransaction({ ...expense, date: "1998-01-01" }, "INR")));
      assert.equal(await prisma.transaction.count({ where: { userId: alice, date: new Date("1998-01-01") } }), 0);
      assert.equal(await prisma.monthHistory.count({ where: period }), 0);
    });

    await t.test("subtracting all transactions clears the period and leaves the currency locked", async () => {
      for (const row of await (await get(transactions)).json()) {
        const results = await Promise.all([
          asUser(alice, () => DeleteTransaction(row.id)),
          asUser(alice, () => DeleteTransaction(row.id)),
        ]);
        assert.equal(results.filter((result) => result.success).length, 1);
        assert.equal(results.filter((result) => result.error === "Transaction not found.").length, 1);
      }
      assert.deepEqual(await (await get(balance)).json(), { income: "0.00", expense: "0.00", balance: "0.00" });
      assert.deepEqual(await (await get(history, "?timeframe=year&month=0&year=1999")).json(), []);
      assert.deepEqual(await (await get(periods)).json(), [new Date().getFullYear()]);
      assert.match((await asUser(alice, () => UpdateUserCurrency("USD"))).error, /locked/);
    });

    await t.test("the first transaction and currency update cannot relabel a saved amount", async () => {
      const created = await asUser(bob, () => CreateCategory({ name: "Gift", icon: "💸", type: "expense" }));
      const bobExpense = { ...expense, categoryId: created.category.id };
      const [create, change] = await Promise.all([
        asUser(bob, () => CreateTransaction(bobExpense, "USD")),
        asUser(bob, () => UpdateUserCurrency("JPY")),
      ]);
      const saved = await (await get(settings, "", bob)).json();
      if (create.success) {
        assert.equal(saved.currency, "USD");
        assert.match(change.error, /locked/);
      } else {
        assert.equal(saved.currency, "JPY");
        assert.match(create.error, /currency changed/);
        const fractional = await asUser(bob, () => CreateTransaction(bobExpense, "JPY"));
        assert.match(fractional.error, /whole yen/);
      }
    });
  } finally {
    await prisma.$transaction([
      prisma.monthHistory.deleteMany({ where }),
      prisma.yearHistory.deleteMany({ where }),
      prisma.transaction.deleteMany({ where }),
      prisma.category.deleteMany({ where }),
      prisma.userSettings.deleteMany({ where }),
    ]);
    await prisma.$disconnect();
  }
});
