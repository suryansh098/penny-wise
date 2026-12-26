import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_CSV_BYTES,
  MAX_CSV_ROWS,
  inferCurrency,
  inferDateOrder,
  minorUnitsText,
  needsAmountFormat,
  parseStatementCsv,
  previewStatement,
  readStatementCsv,
  suggestMapping,
} from "../lib/statement-import.ts";
import { transactionCsv } from "../lib/transaction-table.ts";

const options = {
  mode: "signed", order: "mdy", format: "point", direction: "positive-income",
  accountCurrency: "USD", statementCurrency: "USD",
};

function preview(csv, overrides = {}) {
  const statement = parseStatementCsv(csv);
  return previewStatement(statement, suggestMapping(statement.headings), { ...options, ...overrides });
}

test("statement CSV rejects malformed records and oversized files with recovery instructions", async () => {
  assert.throws(() => parseStatementCsv('Date,Description\n2024-06-01,"bad'), /line 2.*unclosed quote/);
  assert.throws(() => parseStatementCsv('Date,Description\n2024-06-01,"bad"x'), /line 2.*unexpected quote/);
  assert.throws(() => parseStatementCsv("Date,Amount\n2024-06-01,1,000"), /line 2.*3 columns.*2 columns/);
  assert.throws(() => parseStatementCsv("Date;Amount\n2024-06-01;0.01"), /comma-separated CSV/);
  assert.throws(() => parseStatementCsv("Date,Amount\n"), /no transactions/);
  const rows = "2024-06-01,1\n".repeat(MAX_CSV_ROWS);
  assert.equal(parseStatementCsv("Date,Amount\n" + rows).rows.length, MAX_CSV_ROWS);
  assert.throws(() => parseStatementCsv("Date,Amount\n" + rows + "2024-06-01,1"), /at most 1,000/);
  await assert.rejects(readStatementCsv(new File([new Uint8Array(MAX_CSV_BYTES + 1)], "large.csv")), /exceeds 1 MB/);
  await assert.rejects(readStatementCsv(new File([Uint8Array.of(0xff)], "invalid.csv")), /UTF-8 CSV/);
});

test("validation tracks source lines through blanks and multiline cells and excludes negative credits", () => {
  const csv = [
    "Date,Description,Debit,Credit,Currency",
    '2024-01-01,"Pay\r\nwith bonus",,100,USD',
    "",
    "2024-01-02,Reversal,,-100,USD",
    "2024-01-03,Foreign refund,,20,EUR",
  ].join("\r\n");
  const result = preview(csv, { mode: "split" });
  assert.deepEqual(result.rows.map(({ line }) => line), [2, 5, 6]);
  assert.equal(result.validCount, 1);
  assert.equal(result.totals.income, 10000n);
  assert.match(result.rows[1].errors[0], /negative credit has unclear direction/);
  assert.equal(result.rows[2].sourceAmount, "20");
  assert.equal(result.rows[2].currency, "EUR");
  assert.equal(result.rows[2].amount, null);
  assert.throws(() => parseStatementCsv(csv + '\r\n"unfinished'), /line 7.*unclosed quote/);
  assert.throws(() => parseStatementCsv(csv + '\r\n2024-01-04,Incomplete'), /line 7.*2 columns/);
});

test("a first statement suggests columns and preserves signed bank amounts exactly", () => {
  const csv = '\uFEFFDate,Narration,Amount,Category,Currency\r\n06/07/2024,"Café, ""lunch""\r\nwith team",-0.10,Dining,USD\r\n'
    + '06/08/2024,Salary,+0.30,Pay,USD\r\n06/09/2024,Bus,-0.20,Travel,USD\r\n';
  const statement = parseStatementCsv(csv);
  const mapping = suggestMapping(statement.headings);
  assert.equal(inferDateOrder(statement.rows, mapping.date), "");
  assert.equal(inferCurrency(statement.rows, mapping.currency), "USD");
  assert.equal(needsAmountFormat(statement.rows, [mapping.amount]), false);

  const result = preview(csv);
  assert.equal(result.validCount, 3);
  assert.equal(result.rows[0].date, "2024-06-07");
  assert.equal(result.rows[0].description, 'Café, "lunch"\r\nwith team');
  assert.equal(result.rows[0].category, "Dining");
  assert.equal(result.rows[0].amount, "0.10");
  assert.equal(result.rows[0].type, "expense");
  assert.deepEqual(result.totals, { income: 30n, expense: 30n });
  assert.equal(minorUnitsText(result.totals.income - result.totals.expense), "0.00");

  const reverse = preview(csv, { order: "dmy", direction: "positive-expense" });
  assert.equal(reverse.rows[0].type, "income");
  assert.equal(reverse.rows[0].date, "2024-07-06");
});

test("split bank columns handle grouping, dates, currency conflicts and impossible values", () => {
  const csv = [
    "Date,Description,Debit,Credit,Currency",
    '29/02/2024,Pay,,"1.234,56",EUR',
    '01/03/2024,Café,"-0,01",0,EUR',
    '02/03/2024,Foreign,"0,10",,USD',
    '03/03/2024,Two sides,"0,10","0,10",EUR',
    '04/03/2024,No sides,0,0,EUR',
    "30/02/2024,Impossible,1000000000000,,",
  ].join("\n");
  const statement = parseStatementCsv(csv);
  const mapping = suggestMapping(statement.headings);
  assert.equal(inferDateOrder(statement.rows, mapping.date), "dmy");
  assert.equal(inferCurrency(statement.rows, mapping.currency), "");
  assert.equal(needsAmountFormat(statement.rows, [mapping.debit, mapping.credit]), true);
  assert.equal(inferDateOrder([["13/01/2024"], ["01/13/2024"]], 0), "");

  const result = preview(csv, { mode: "split", order: "dmy", format: "comma", accountCurrency: "EUR", statementCurrency: "EUR" });
  assert.equal(result.validCount, 2);
  assert.equal(result.rows[0].date, "2024-02-29");
  assert.match(result.rows[2].errors[0], /USD conflicts with your EUR account/);
  assert.match(result.rows[3].errors[0], /exactly one/);
  assert.match(result.rows[4].errors[0], /exactly one/);
  assert.match(result.rows[5].errors.join(" "), /real date.*999,999,999,999.99/);
  assert.deepEqual(result.totals, { income: 123456n, expense: 1n });
});

test("PennyWise exports read raw amount and type and retain cents in large totals", () => {
  const csv = transactionCsv(Array.from({ length: 1000 }, (_, index) => ({
    date: "2024-01-01",
    category: "Pay",
    categoryIcon: "",
    description: 'Pay for "June", with bonus',
    type: "income",
    amount: index === 999 ? 0.01 : 999999999999.99,
    formattedAmount: "£123.00",
  })));
  const result = preview(csv, { mode: "typed" });
  assert.equal(result.validCount, 1000);
  assert.equal(result.rows[0].amount, "999999999999.99");
  assert.equal(result.rows[0].description, 'Pay for "June", with bonus');
  assert.equal(minorUnitsText(result.totals.income), "998999999999990.02");
  assert.equal(suggestMapping(["Date", "formattedAmount"]).amount, -1);
  assert.equal(suggestMapping(["Date", "Value Date", "Amount"]).date, -1);
});

test("amount validation rejects ambiguous or impossible row values without including them in totals", () => {
  const csv = "Date,Amount,Type\n2024-01-01,1.01,income\n2024-01-01,-1,income\n2024-01-01,1,other\n2024-01-01,0,debit\n2024-01-01,100.00,credit";
  const result = preview(csv, { mode: "typed", accountCurrency: "JPY", statementCurrency: "JPY" });
  assert.equal(result.validCount, 1);
  assert.match(result.rows[0].errors[0], /whole yen/);
  assert.match(result.rows[1].errors[0], /conflicts with the income type/);
  assert.match(result.rows[2].errors[0], /income or expense type/);
  assert.match(result.rows[3].errors[0], /from 0.01/);
  assert.equal(result.totals.income, 10000n);
});
