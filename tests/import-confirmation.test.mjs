import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { importTotals, knownCategory, suggestMatches } from "../lib/import-review.ts";
import { asUser } from "./server-stubs.mjs";

const cafe = { line: 2, date: "2024-06-02", type: "expense", amount: "350.00", description: "Café lunch", category: "Dining" };
const repeat = { ...cafe, line: 3, description: "café  lunch" };
const rows = [cafe, repeat];
const category = { name: "Dining", create: true };
const add = { decision: "add", category };
const match = { decision: "match" };

test("one saved purchase suggests one match and leaves the second purchase to add", () => {
  const saved = [{ ...cafe, id: "saved", amount: "350" }];
  assert.deepEqual(suggestMatches(rows, saved), { 2: { transactionId: "saved" } });
  assert.deepEqual(suggestMatches(rows, []), { 3: { line: 2 } });
  assert.deepEqual(suggestMatches(rows, [{ ...cafe, id: "different-amount", amount: "350.01" }]), { 3: { line: 2 } });
  assert.equal(knownCategory([{ name: "Dining", type: "income" }], cafe), undefined);
  assert.equal(knownCategory([{ name: "dining", type: "expense" }], cafe), "dining");
  assert.deepEqual(importTotals(rows, { 2: match, 3: add }), {
    add: 1, match: 1, exclude: 0, income: "0.00", expense: "350.00", net: "-350.00",
  });
});

const url = process.env.PENNYWISE_TEST_DATABASE_URL;
test("statement confirmation is atomic, private and safe to retry in PostgreSQL", { skip: !url }, async (t) => {
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname), "Use a disposable local database");
  process.env.POSTGRES_PRISMA_URL = url;
  process.env.POSTGRES_URL_NON_POOLING = url;
  const { default: prisma } = await import("../lib/prisma.ts");
  const { POST } = await import("../app/api/statement-import/route.ts");
  const { GET: getSettings } = await import("../app/api/user-settings/route.ts");
  const { GET: balance } = await import("../app/api/stats/balance/route.ts");
  const { CreateTransaction } = await import("../app/(dashboard)/_actions/transactions.ts");

  const user = `import-${randomUUID()}`;
  const other = `import-${randomUUID()}`;
  const outsider = `outside-${randomUUID()}`;
  const where = { userId: { in: [user, other, outsider] } };
  process.env.PENNYWISE_IMPORT_PILOT_USER_IDS = `${user}, ${other}`;
  t.mock.method(console, "info", () => {});
  const sharedKey = randomUUID();
  const settings = (userId) => prisma.userSettings.findUniqueOrThrow({ where: { userId } });
  const request = (body, owner = user) => asUser(owner, () => POST(new Request("http://localhost/api/statement-import", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  })));
  async function review(statement, owner = user, currency = "INR") {
    const response = await request({ stage: "review", currency, rows: statement }, owner);
    assert.equal(response.status, 200);
    return (await response.json()).review;
  }
  function confirm(statement, snapshot, choices, currency = "INR") {
    return { stage: "confirm", currency, rows: statement, snapshot, choices, key: randomUUID() };
  }

  try {
    await prisma.userSettings.createMany({ data: [user, other, outsider].map((userId) => ({ userId, currency: "INR" })) });
    await prisma.category.create({ data: { userId: user, type: "expense", name: "Dining", icon: "🍽️" } });
    assert.equal((await asUser(user, () => CreateTransaction(cafe, "INR"))).success, true);

    await t.test("non-pilot accounts can see settings but cannot review or confirm imports", async () => {
      const eligible = await (await asUser(user, getSettings)).json();
      const ineligible = await (await asUser(outsider, getSettings)).json();
      assert.equal(eligible.statementImportEnabled, true);
      assert.equal(ineligible.statementImportEnabled, false);
      assert.equal((await request({ stage: "review", currency: "INR", rows }, outsider)).status, 403);
      const preview = await review(rows);
      assert.equal((await request(confirm(rows, preview.snapshot, [match, add]), outsider)).status, 403);
      assert.equal(await prisma.importBatch.count({ where: { userId: outsider } }), 0);
      assert.equal(await prisma.transaction.count({ where: { userId: outsider } }), 0);
    });

    await t.test("a simultaneous double-submit and a lost response keep the café total at 700", async () => {
      const preview = await review(rows);
      assert.equal(typeof preview.matches[2].transactionId, "string");
      assert.equal(preview.matches[3], undefined);
      const body = { ...confirm(rows, preview.snapshot, [match, add]), key: sharedKey };
      const [lostResponse, duplicate] = await Promise.all([request(body), request(body)]);
      assert.equal(lostResponse.status, 200);
      assert.equal(duplicate.status, 200);
      const result = (await duplicate.json()).result;
      assert.equal(result.expense, "350.00");
      const retry = await request(body);
      assert.deepEqual((await retry.json()).result, result);
      assert.equal((await request({ ...body, choices: [add, add] })).status, 409);
      assert.equal(await prisma.importBatch.count({ where: { userId: user } }), 1);
      assert.equal(await prisma.transaction.count({ where: { userId: user, importBatchId: { not: null } } }), 1);
      assert.equal(await prisma.transaction.count({ where: { userId: user, importBatchId: null } }), 1);
      const report = await asUser(user, () => balance(new Request("http://localhost/?from=2024-06-02&to=2024-06-02")));
      assert.deepEqual(await report.json(), { income: "0.00", expense: "700.00", balance: "-700.00" });
    });

    await t.test("other accounts cannot read matches or categories", async () => {
      const preview = await review(rows, other);
      assert.deepEqual(preview.matches, { 3: { line: 2 } });
      assert.deepEqual(preview.categories, []);
      assert.equal((await request(confirm(rows, preview.snapshot, [match, add]), other)).status, 400);
      assert.equal((await request(confirm(rows, preview.snapshot, [
        { decision: "add", category: { name: "Dining", create: false } }, match,
      ]), other)).status, 409);
      assert.equal(await prisma.transaction.count({ where: { userId: other } }), 0);
      assert.equal((await settings(other)).currencyLocked, false);
      assert.equal((await request({ stage: "review", currency: "USD", rows }, other)).status, 412);
    });

    await t.test("concurrent separate confirmations refresh affected matches before writing", async () => {
      const statement = [
        { ...cafe, date: "2024-06-04" },
        { ...repeat, description: "Savings transfer", amount: "5000.00", date: "2024-06-04" },
      ];
      const exclude = { decision: "exclude" };
      const preview = await review(statement);
      const responses = await Promise.all([
        request(confirm(statement, preview.snapshot, [add, exclude])),
        request(confirm(statement, preview.snapshot, [add, exclude])),
      ]);
      assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 409]);
      const conflict = await responses.find(({ status }) => status === 409).json();
      assert.ok(conflict.review.matches[2].transactionId);
      const confirmed = await request(confirm(statement, conflict.review.snapshot, [match, exclude]));
      assert.equal(confirmed.status, 200);
      assert.equal((await confirmed.json()).result.exclude, 1);
      assert.equal(await prisma.transaction.count({ where: { userId: user, date: new Date("2024-06-04") } }), 1);
    });

    await t.test("an aggregate failure rolls back the import, categories, transactions and daily totals", async (rollback) => {
      const errorLog = rollback.mock.method(console, "error", () => {});
      const period = { userId: other, year: 1998, month: 0 };
      await prisma.yearHistory.create({ data: { ...period, income: 0, expense: "999999999999999999.99" } });
      const statement = [{ ...cafe, date: "1998-01-01" }, { ...repeat, date: "1998-02-01" }];
      const preview = await review(statement, other);
      const body = confirm(statement, preview.snapshot, [add, add]);
      assert.equal((await request(body, other)).status, 503);
      assert.equal(errorLog.mock.callCount(), 1);
      const [{ durationMs, ...event }] = errorLog.mock.calls[0].arguments;
      assert.deepEqual(event, { event: "statement_import", stage: "confirm", operation: "write", status: 503, code: "P2010" });
      assert.ok(durationMs >= 0);
      assert.equal(await prisma.importBatch.count({ where: { userId: other } }), 0);
      assert.equal(await prisma.category.count({ where: { userId: other } }), 0);
      assert.equal(await prisma.transaction.count({ where: { userId: other } }), 0);
      assert.equal(await prisma.monthHistory.count({ where: { userId: other } }), 0);
      assert.equal(await prisma.yearHistory.count({ where: { userId: other } }), 1);
      assert.equal((await settings(other)).currencyLocked, false);
    });

    await t.test("rejects invalid normalized data and caps confirmations at 100 rows", async () => {
      const payload = { stage: "review", currency: "INR", rows: [{ ...cafe, date: "2024-02-30" }] };
      assert.equal((await request(payload)).status, 400);
      assert.equal((await request({ ...payload, rows: [{ ...cafe, description: "x".repeat(513) }] })).status, 400);
      assert.equal((await request({ ...payload, rows: Array.from({ length: 101 }, (_, index) => ({ ...cafe, line: index + 2 })) })).status, 400);
      assert.equal((await request({ ...payload, padding: "x".repeat(512 * 1024) })).status, 413);
    });

    await t.test("a 100-row statement keeps two genuine identical purchases and locks currency", async (measurement) => {
      const statement = Array.from({ length: 100 }, (_, index) => ({
        ...cafe, line: index + 2, date: new Date(Date.UTC(2025, 0, 1 + Math.max(0, index - 1))).toISOString().slice(0, 10),
        amount: "0.01", description: index < 2 ? "x".repeat(512) : String(index).padEnd(512, "x"),
      }));
      const start = performance.now();
      const preview = await review(statement, other);
      assert.deepEqual(preview.matches, { 3: { line: 2 } });
      const reviewed = performance.now();
      const body = { ...confirm(statement, preview.snapshot, statement.map(() => add)), key: sharedKey };
      const response = await request(body, other);
      const finished = performance.now();
      assert.equal(response.status, 200);
      const { result } = await response.json();
      assert.equal(result.add, 100);
      assert.equal(result.expense, "1.00");
      assert.deepEqual((await (await request(body, other)).json()).result, result);
      assert.equal(await prisma.transaction.count({ where: { userId: other } }), 100);
      assert.equal((await settings(other)).currencyLocked, true);
      const firstQuarter = await asUser(other, () => balance(new Request("http://localhost/?from=2025-01-01&to=2025-03-31")));
      const april = await asUser(other, () => balance(new Request("http://localhost/?from=2025-04-01&to=2025-04-30")));
      assert.equal((await firstQuarter.json()).expense, "0.91");
      assert.equal((await april.json()).expense, "0.09");
      const monthly = await prisma.yearHistory.aggregate({ where: { userId: other, year: 2025 }, _sum: { expense: true } });
      assert.equal(monthly._sum.expense.toFixed(2), "1.00");
      measurement.diagnostic(`100 rows, ${Buffer.byteLength(JSON.stringify(body))} bytes, review ${Math.round(reviewed - start)} ms, confirm ${Math.round(finished - reviewed)} ms`);
    });
  } finally {
    await prisma.$transaction([
      prisma.monthHistory.deleteMany({ where }),
      prisma.yearHistory.deleteMany({ where }),
      prisma.transaction.deleteMany({ where }),
      prisma.importBatch.deleteMany({ where }),
      prisma.category.deleteMany({ where }),
      prisma.userSettings.deleteMany({ where }),
    ]);
    await prisma.$disconnect();
  }
});
