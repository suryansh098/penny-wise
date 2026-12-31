import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { importTotals, knownCategory, packImportChoices, suggestMatches } from "../lib/import-review.ts";
import { parseStatementCsv } from "../lib/statement-import.ts";
import { transactionCsv } from "../lib/transaction-table.ts";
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
  const { POST, GET: getImports } = await import("../app/api/statement-import/route.ts");
  const { GET: getTransactions } = await import("../app/api/transactions-history/route.ts");
  const { GET: getSettings } = await import("../app/api/user-settings/route.ts");
  const { GET: balance } = await import("../app/api/stats/balance/route.ts");
  const { CreateTransaction, DeleteTransaction } = await import("../app/(dashboard)/_actions/transactions.ts");

  const user = `import-${randomUUID()}`;
  const other = `import-${randomUUID()}`;
  const outsider = `outside-${randomUUID()}`;
  const where = { userId: { in: [user, other, outsider] } };
  process.env.PENNYWISE_IMPORT_PILOT_USER_IDS = `${user}, ${other}`;
  t.mock.method(console, "info", () => {});
  const sharedKey = randomUUID();
  const settings = (userId) => prisma.userSettings.findUniqueOrThrow({ where: { userId } });
  const history = (owner) => asUser(owner, () => getImports(new Request("http://localhost/api/statement-import")));
  const transactions = (owner, batchId) => asUser(owner, () => getTransactions(
    new Request(`http://localhost/api/transactions-history?batch=${batchId}&from=2026-12-01&to=2026-12-31`),
  ));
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

  let diningId;
  try {
    await prisma.userSettings.createMany({ data: [user, other, outsider].map((userId) => ({ userId, currency: "INR" })) });
    diningId = (await prisma.category.create({ data: { userId: user, type: "expense", name: "Dining", icon: "🍽️" } })).id;
    assert.equal((await asUser(user, () => CreateTransaction({ ...cafe, categoryId: diningId }, "INR"))).success, true);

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

    await t.test("rejects invalid normalized data and CSV imports above 300 rows", async () => {
      const payload = { stage: "review", currency: "INR", rows: [{ ...cafe, date: "2024-02-30" }] };
      assert.equal((await request(payload)).status, 400);
      assert.equal((await request({ ...payload, rows: [{ ...cafe, description: "x".repeat(513) }] })).status, 400);
      assert.equal((await request({ ...payload, rows: Array.from({ length: 301 }, (_, index) => ({ ...cafe, line: index + 2 })) })).status, 400);
      assert.equal((await request({ ...payload, padding: "x".repeat(512 * 1024) })).status, 413);
    });

    await t.test("100 imported rows reconcile with dashboard, history and CSV after a lost response", async (measurement) => {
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
      assert.equal(response.status, 200);
      // Treat the first response as lost and recover both the result and its link.
      const { result, batchId } = await (await request(body, other)).json();
      assert.equal(result.add, 100);
      assert.equal(result.expense, "1.00");
      assert.deepEqual(await response.json(), { result, batchId });
      assert.deepEqual(result.statementPeriod, { from: "2025-01-01", to: "2025-04-09" });
      assert.equal(await prisma.transaction.count({ where: { userId: other } }), 100);
      assert.equal((await settings(other)).currencyLocked, true);
      const firstQuarter = await asUser(other, () => balance(new Request("http://localhost/?from=2025-01-01&to=2025-03-31")));
      const april = await asUser(other, () => balance(new Request("http://localhost/?from=2025-04-01&to=2025-04-30")));
      assert.equal((await firstQuarter.json()).expense, "0.91");
      assert.equal((await april.json()).expense, "0.09");
      const monthly = await prisma.yearHistory.aggregate({ where: { userId: other, year: 2025 }, _sum: { expense: true } });
      assert.equal(monthly._sum.expense.toFixed(2), "1.00");
      const finished = performance.now();
      const { batches } = await (await history(other)).json();
      assert.deepEqual(batches.map(({ id, result, remaining }) => ({ id, result, remaining })), [
        { id: batchId, result, remaining: 100 },
      ]);
      const ownRows = await (await transactions(other, batchId)).json();
      const csv = parseStatementCsv(transactionCsv(ownRows));
      const amountColumn = csv.headings.indexOf("amount");
      assert.equal(csv.rows.length, 100);
      assert.equal(csv.rows.reduce((cents, row) => cents + Math.round(Number(row[amountColumn]) * 100), 0), 100);
      assert.equal(ownRows.filter(({ description }) => description === statement[0].description).length, 2);
      assert.equal((await transactions(user, batchId)).status, 404);
      assert.equal((await transactions(user, randomUUID())).status, 404);
      assert.equal((await transactions(other, "invalid")).status, 400);
      assert.equal((await getImports(new Request("http://localhost/api/statement-import"))).status, 401);
      assert.ok((await (await history(user)).json()).batches.every(({ id }) => id !== batchId));

      const outsideDining = await prisma.category.create({ data: { userId: outsider, type: "expense", name: "Dining", icon: "🍽️" } });
      const manualStart = performance.now();
      await asUser(outsider, async () => {
        for (const row of statement) assert.equal((await CreateTransaction({ ...row, categoryId: outsideDining.id }, "INR")).success, true);
      });
      const manualReport = await asUser(outsider, () => balance(new Request("http://localhost/?from=2025-01-01&to=2025-03-31")));
      const manualApril = await asUser(outsider, () => balance(new Request("http://localhost/?from=2025-04-01&to=2025-04-30")));
      assert.equal((await manualReport.json()).expense, "0.91");
      assert.equal((await manualApril.json()).expense, "0.09");
      assert.equal(await prisma.transaction.count({ where: { userId: outsider, importBatchId: null } }), 100);
      measurement.diagnostic(`100 rows, review ${Math.round(reviewed - start)} ms, import to dashboard report with retry ${Math.round(finished - start)} ms, manual writes to report ${Math.round(performance.now() - manualStart)} ms (server only)`);

      assert.equal((await asUser(other, () => DeleteTransaction(ownRows[0].id))).success, true);
      assert.equal((await (await transactions(other, batchId)).json()).length, 99);
      const afterDelete = (await (await history(other)).json()).batches[0];
      assert.equal(afterDelete.remaining, 99);
      assert.deepEqual(afterDelete.result, result);

      // Phase 1B batches have only the original decision summary.
      const { statementPeriod: _statementPeriod, sourceFormat: _sourceFormat, ...legacyResult } = result;
      await prisma.importBatch.update({ where: { id: batchId }, data: { result: legacyResult } });
      assert.deepEqual((await (await history(other)).json()).batches[0].result, legacyResult);
      assert.deepEqual((await (await request(body, other)).json()).result, legacyResult);
    });

    await t.test("pausing imports blocks new writes while history and confirmed retries remain available", async () => {
      const preview = await review(rows);
      const exclude = { decision: "exclude" };
      const body = confirm(rows, preview.snapshot, [exclude, exclude]);
      const saved = await (await request(body)).json();
      assert.ok(saved.batchId);
      const fresh = confirm(rows, preview.snapshot, [add, exclude]);
      await prisma.statementImportControl.update({ where: { id: 1 }, data: { paused: true } });
      try {
        const before = await prisma.importBatch.count({ where: { userId: user } });
        assert.equal((await request(fresh)).status, 423);
        assert.equal((await request({ stage: "review", currency: "INR", rows })).status, 423);
        assert.deepEqual(await (await request(body)).json(), saved);
        assert.equal((await (await asUser(user, getSettings)).json()).statementImportPaused, true);
        assert.equal((await history(user)).status, 200);
        assert.deepEqual(await (await transactions(user, saved.batchId)).json(), []);
        assert.equal(await prisma.importBatch.count({ where: { userId: user } }), before);
        assert.equal((await asUser(user, () => CreateTransaction({ ...cafe, categoryId: diningId, date: "2024-06-07" }, "INR"))).success, true);
      } finally {
        await prisma.statementImportControl.update({ where: { id: 1 }, data: { paused: false } });
      }
      const resumed = await request(fresh);
      assert.equal(resumed.status, 200);
      assert.equal((await resumed.json()).result.add, 1);
    });

    await t.test("saves an entire 300-row monthly CSV in a single import", async () => {
      const statement = Array.from({ length: 300 }, (_, index) => ({
        ...cafe, line: index + 2, date: `2026-11-${String((index % 30) + 1).padStart(2, "0")}`,
        amount: "1.25", description: `Monthly CSV transaction ${index + 1}`,
      }));
      const preview = await review(statement);
      const choice = { decision: "add", category: { name: "Dining", id: diningId, create: false } };
      const body = { ...confirm(statement, preview.snapshot, statement.map(() => choice)), categoryVersion: 2 };
      const saved = await request(body);
      assert.equal(saved.status, 200);
      const { result, batchId } = await saved.json();
      assert.equal(result.add, 300);
      assert.equal(result.sourceFormat, "csv");
      assert.equal(result.expense, "375.00");
      assert.equal(await prisma.transaction.count({ where: { userId: user, importBatchId: batchId } }), 300);
    });

    await t.test("a 1,500-row PDF uses the shared atomic confirmation and matches a CSV overlap", async () => {
      const statement = Array.from({ length: 1500 }, (_, index) => ({
        ...cafe, line: index + 2, date: "2026-12-01", amount: "0.01", description: `Synthetic PDF row ${index + 1} ${"x".repeat(150)}`,
      }));
      const response = await request({ stage: "review", format: "pdf", currency: "INR", rows: statement });
      assert.equal(response.status, 200);
      const { review: pdf } = await response.json();
      const choice = { decision: "add", category: { name: "Dining", id: diningId, create: false } };
      const expanded = { ...confirm(statement, pdf.snapshot, statement.map(() => choice)), format: "pdf", categoryVersion: 2 };
      const body = { ...expanded, ...packImportChoices(expanded.choices) };
      assert.ok(Buffer.byteLength(JSON.stringify(expanded)) > 512 * 1024);
      assert.ok(Buffer.byteLength(JSON.stringify(body)) < 512 * 1024);
      assert.equal((await request({ ...body, categoryChoices: [] })).status, 400);
      const saved = await request(body);
      assert.equal(saved.status, 200);
      const { result, batchId } = await saved.json();
      assert.equal(result.add, 1500);
      assert.equal(result.sourceFormat, "pdf");
      const savedHistory = await (await history(user)).json();
      assert.equal(savedHistory.batches.find((batch) => batch.id === batchId).result.sourceFormat, "pdf");
      assert.equal(result.expense, "15.00");
      assert.equal(await prisma.transaction.count({ where: { userId: user, importBatchId: batchId } }), 1500);
      assert.deepEqual(await (await request(body)).json(), { result, batchId });
      const csv = await review([statement[0]]);
      assert.equal(typeof csv.matches[2].transactionId, "string");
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
