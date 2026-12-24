import assert from "node:assert/strict";
import test from "node:test";
import { createTable, getCoreRowModel, getFilteredRowModel, getPaginationRowModel } from "@tanstack/react-table";
import { calendarDate, currentMonthRange, datePresets } from "../lib/dates.ts";
import { Prisma } from "@prisma/client";
import { balanceText } from "../lib/money.ts";
import { fetchJson } from "../lib/queries.ts";
import { includesSelectedValue, transactionCsv } from "../lib/transaction-table.ts";
import { OverviewQuerySchema } from "../schema/overview.ts";
import { transactionSchema } from "../schema/transaction.ts";
import { CreateCategorySchema } from "../schema/category.ts";
import { UpdateUserCurrencySchema } from "../schema/userSettings.ts";

test("report dates require two actual calendar days and use an inclusive 90-day limit", () => {
  for (const range of [
    { from: null, to: null },
    { from: "2024-02-30", to: "2024-03-05" },
    { from: "2024-03-06", to: "2024-03-05" },
    { from: "2024-01-01", to: "2024-03-31" },
    { from: "2024-01-01T00:00:00+05:30", to: "2024-01-02" },
  ]) {
    assert.equal(OverviewQuerySchema.safeParse(range).success, false);
  }
  assert.deepEqual(OverviewQuerySchema.parse({ from: "2024-01-01", to: "2024-03-30" }), {
    gte: new Date("2024-01-01"), lt: new Date("2024-03-31"),
  });
});

test("calendar dates keep their local day across timezones and DST", () => {
  const original = process.env.TZ;
  try {
    for (const tz of ["Asia/Kolkata", "UTC", "America/Los_Angeles"]) {
      process.env.TZ = tz;
      const date = new Date(2024, 2, 10);
      const day = calendarDate(date);
      assert.equal(day, "2024-03-10");
      assert.deepEqual(currentMonthRange(date), { from: "2024-03-01", to: day });
      const { gte, lt } = OverviewQuerySchema.parse({ from: day, to: day });
      assert.equal(gte.toISOString(), "2024-03-10T00:00:00.000Z");
      assert.equal(lt.toISOString(), "2024-03-11T00:00:00.000Z");
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("Last Month uses February's calendar boundaries in leap and ordinary years", () => {
  for (const [year, days] of [[2024, 29], [2025, 28]]) {
    const lastMonth = datePresets(new Date(year, 2, 31)).at(-1);
    assert.deepEqual(lastMonth.range, { from: `${year}-02-01`, to: `${year}-02-${days}` });
  }
});

test("transactions reject sub-cent, oversized, and fractional yen amounts", () => {
  const fields = { date: "1999-01-01", category: "Car", type: "expense" };
  const inr = transactionSchema("INR");
  for (const amount of ["", "0", "-0.01", "0.0000001", "1000000000000", "1e3"]) {
    assert.equal(inr.safeParse({ ...fields, amount }).success, false, amount);
  }
  for (const amount of [".10", "0.20", "999999999999.99"]) {
    assert.equal(inr.safeParse({ ...fields, amount }).success, true, amount);
  }
  assert.equal(transactionSchema("JPY").safeParse({ ...fields, amount: "1.20" }).success, false);
  assert.equal(transactionSchema("JPY").safeParse({ ...fields, amount: "1" }).success, true);
});

test("categories trim names and require an icon", () => {
  assert.equal(CreateCategorySchema.safeParse({ name: "   ", icon: "🏠", type: "income" }).success, false);
  assert.equal(CreateCategorySchema.safeParse({ name: "Rent", icon: " ", type: "income" }).success, false);
  assert.equal(CreateCategorySchema.parse({ name: " Rent ", icon: "🏠", type: "income" }).name, "Rent");
});

test("unsupported currencies produce a validation result", () => {
  assert.equal(UpdateUserCurrencySchema.safeParse({ currency: "ZZZ" }).success, false);
});

test("exact multi-select intersects columns and exports matches across pages", () => {
  const row = { category: "Car", categoryIcon: "🚗", description: " \t=1+1", type: "expense",
    amount: 0.10, formattedAmount: "₹0.10", date: "2024-01-01" };
  const createRows = (category, type, count) => Array.from({ length: count }, (_, i) => ({
    ...row, category, type, id: `${category}-${type}-${i}`,
  }));
  const data = [
    ...createRows("Car", "expense", 12),
    ...createRows("Food", "income", 2),
    ...createRows("Car wash", "income", 1),
  ];
  const state = {
    columnFilters: [{ id: "category", value: ["Car", "Food"] }, { id: "type", value: ["expense", "income"] }],
    pagination: { pageIndex: 0, pageSize: 10 },
  };
  const table = createTable({
    columns: ["category", "type"].map((accessorKey) => ({ accessorKey, filterFn: includesSelectedValue })),
    getRowId: (entry) => entry.id,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    state, data,
  });
  assert.equal(table.getRowModel().rows.length, 10);
  const matches = table.getFilteredRowModel().rows.map((entry) => entry.original);
  assert.equal(matches.length, 14);
  assert.ok(matches.every(({ category }) => category !== "Car wash"));
  const csv = transactionCsv(matches);
  assert.equal(csv.trim().split("\n").length, 15);
  assert.match(csv, /"' \t=1\+1","expense",0\.1,/);
  assert.doesNotMatch(csv, /Car wash/);
  const originalId = table.getCoreRowModel().rows[0].id;
  table.setOptions((options) => ({ ...options, data: [...data.slice(-1), ...data.slice(0, -1)] }));
  assert.equal(table.getRow(originalId).original.id, originalId);
});

test("CSV neutralizes formula prefixes and control characters in every text column", () => {
  const csv = transactionCsv([{
    category: "=2+2", categoryIcon: "\t", description: "\u0001@SUM(1,2)", type: "-text",
    amount: 14.25, formattedAmount: "+£14.25", date: "2024-01-01",
  }]);
  assert.match(csv, /"'=2\+2","'\t","'\u0001@SUM\(1,2\)","'-text",14\.25,"'\+£14\.25"/);
});

test("JSON reads reject failed responses before decoding them", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("invalid response", { status: 400 }));
  await assert.rejects(fetchJson("/api/stats/balance"), /400/);
});

test("balance subtraction keeps cents when aggregated totals exceed 20 digits", () => {
  const income = new Prisma.Decimal("2999999999999999999.99");
  const expense = new Prisma.Decimal("0.01");
  assert.equal(balanceText(income, expense), "2999999999999999999.98");
});
