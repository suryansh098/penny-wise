import { CalendarDateSchema } from "@/schema/overview";
import { transactionSchema } from "@/schema/transaction";
import { Currencies } from "@/lib/currencies";
import type { TransactionType } from "@/lib/types";

export const MAX_CSV_BYTES = 1024 * 1024;
export const MAX_CSV_ROWS = 1000;
const MAX_COLUMNS = 64;

export function parseStatementCsv(text: string) {
  const records: { cells: string[]; line: number }[] = [];
  let line = 1;
  let startLine = 1;
  let row: string[] = [];
  let cell = "";
  let state: "plain" | "quoted" | "closed" = "plain";
  const source = text.replace(/^\uFEFF/, "");
  if (source.includes("\0")) throw new Error("Save the statement as a UTF-8 CSV and try again.");

  function endCell() {
    row.push(cell);
    if (row.length > MAX_COLUMNS) {
      throw new Error("Use a CSV with at most 64 columns. Remove unused columns and try again.");
    }
    cell = "";
    state = "plain";
  }

  function endRow() {
    endCell();
    if (row.some((value) => value.trim())) {
      records.push({ cells: row, line: startLine });
      if (records.length > MAX_CSV_ROWS + 1) {
        throw new Error("Use a CSV with at most 1,000 transactions. Split the statement into smaller files.");
      }
    }
    row = [];
  }

  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (state === "quoted") {
      if (char === "\n" || (char === "\r" && source[index + 1] !== "\n")) line++;
      if (char !== '"') cell += char;
      else if (source[index + 1] === '"') {
        cell += char;
        index++;
      } else state = "closed";
    } else if (char === ",") {
      endCell();
    } else if (char === "\r" || char === "\n") {
      endRow();
      if (char === "\r" && source[index + 1] === "\n") index++;
      startLine = ++line;
    } else if (char === '"' && !cell && state === "plain") {
      state = "quoted";
    } else {
      if (state === "closed" || char === '"') {
        throw new Error(`CSV line ${startLine} has an unexpected quote. Fix its quoting or export the CSV again.`);
      }
      cell += char;
    }
  }

  if (state === "quoted") {
    throw new Error(`CSV line ${startLine} has an unclosed quote. Close it or export the CSV again.`);
  }
  endRow();

  const headings = records.shift()?.cells;
  if (!headings || headings.length < 2) {
    throw new Error("Use a comma-separated CSV with a header row and at least two columns.");
  }
  if (!records.length) throw new Error("The CSV has no transactions. Add at least one row below the headers.");

  const uneven = records.find(({ cells }) => cells.length !== headings.length);
  if (uneven) {
    throw new Error(`CSV line ${uneven.line} has ${uneven.cells.length} columns. Use ${headings.length} columns and quote values containing commas.`);
  }

  return {
    headings: headings.map((heading) => heading.trim()),
    rows: records.map(({ cells }) => cells),
    rowLines: records.map(({ line }) => line),
  };
}

export async function readStatementCsv(file: File) {
  if (file.size > MAX_CSV_BYTES) {
    throw new Error("The CSV exceeds 1 MB. Split the statement into smaller files.");
  }

  const bytes = await file.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Save the statement as a UTF-8 CSV and try again.");
  }
  return parseStatementCsv(text);
}

export type Statement = ReturnType<typeof parseStatementCsv> & { rowPages?: number[] };

export function statementLocation(line: number, pages?: number[]) {
  return pages ? `PDF page ${pages[line - 2]}, transaction ${line - 1}` : `CSV line ${line}`;
}

const aliases = {
  date: ["date", "transactiondate", "postingdate", "posteddate", "valuedate"],
  description: ["description", "narration", "details", "memo", "payee", "particulars"],
  category: ["category", "transactioncategory"],
  amount: ["amount", "transactionamount", "signedamount", "netamount"],
  debit: ["debit", "debitamount", "withdrawal", "withdrawals", "withdrawalamt", "moneyout", "outflow"],
  credit: ["credit", "creditamount", "deposit", "deposits", "depositamt", "moneyin", "inflow"],
  type: ["type", "transactiontype", "direction", "debitcredit", "drcr", "crdr"],
  currency: ["currency", "currencycode", "ccy", "transactioncurrency"],
};

export type Mapping = Record<keyof typeof aliases, number>;

export function suggestMapping(headings: string[]): Mapping {
  const normalized = headings.map((heading) => heading.toLowerCase().replace(/[^a-z0-9]/g, ""));
  return Object.fromEntries(Object.entries(aliases).map(([field, names]) => {
    const matches = normalized.flatMap((name, index) => names.includes(name) ? [index] : []);
    return [field, matches.length === 1 ? matches[0] : -1];
  })) as Mapping;
}

type DateOrder = "dmy" | "mdy";
export type AmountMode = "signed" | "split" | "typed";
export type AmountFormat = "point" | "comma";
export type SignDirection = "positive-income" | "positive-expense";

function dateValue(value: string, order: DateOrder) {
  const yearFirst = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(value);
  const yearLast = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/.exec(value);
  const year = yearFirst?.[1] ?? yearLast?.[4];
  const month = yearFirst?.[3] ?? yearLast?.[order === "dmy" ? 3 : 1];
  const day = yearFirst?.[4] ?? yearLast?.[order === "dmy" ? 1 : 3];
  const iso = `${year}-${month?.padStart(2, "0")}-${day?.padStart(2, "0")}`;
  return CalendarDateSchema.safeParse(iso).success ? iso : null;
}

function cellValue(row: string[], column: number) {
  return row[column]?.trim() ?? "";
}

export function inferDateOrder(rows: string[][], column: number): DateOrder | "" | "either" {
  let dayFirst = false;
  let monthFirst = false;
  let ambiguous = false;
  for (const row of rows) {
    const value = cellValue(row, column);
    const dmy = dateValue(value, "dmy");
    const mdy = dateValue(value, "mdy");
    if (dmy && mdy && dmy !== mdy) ambiguous = true;
    if (dmy && !mdy) dayFirst = true;
    if (mdy && !dmy) monthFirst = true;
  }
  if (dayFirst && monthFirst) return "";
  if (dayFirst) return "dmy";
  if (monthFirst) return "mdy";
  return ambiguous ? "" : "either";
}

export function needsAmountFormat(rows: string[][], columns: number[]) {
  return rows.some((row) => columns.some((column) => {
    const value = cellValue(row, column);
    return value.includes(",") || /\.\d{3}(?:\.|$)/.test(value);
  }));
}

function amountValue(value: string, format: AmountFormat) {
  const normalized = format === "comma" ? value.replace(/[.,]/g, (char) => char === "." ? "," : ".") : value;
  if (!/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?|\.\d{1,2})$/.test(normalized)) {
    return null;
  }
  const [whole, fraction = ""] = normalized.replace(/[,+-]/g, "").split(".");
  const units = whole.replace(/^0+/, "") || "0";
  return { units, fraction: fraction.padEnd(2, "0"), negative: normalized.startsWith("-") };
}

const incomeTypes = ["income", "credit", "cr", "deposit", "inflow"];
const expenseTypes = ["expense", "debit", "dr", "withdrawal", "outflow"];

export function inferCurrency(rows: string[][], column: number) {
  const codes = new Set(rows.map((row) => cellValue(row, column).toUpperCase()));
  if (codes.size !== 1) return "";
  const [code] = codes;
  return Currencies.some(({ value }) => value === code) ? code : "";
}

export function minorUnitsText(amount: bigint): `${number}` {
  const digits = (amount < BigInt(0) ? -amount : amount).toString().padStart(3, "0");
  return `${amount < BigInt(0) ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}` as `${number}`;
}

export function previewStatement(statement: Statement, mapping: Mapping, options: {
  mode: AmountMode;
  format: AmountFormat;
  order: DateOrder;
  direction: SignDirection;
  accountCurrency: string;
  statementCurrency: string;
}) {
  const { mode, format, order, direction, accountCurrency, statementCurrency } = options;
  const amountSchema = transactionSchema(accountCurrency).shape.amount;
  const totals = { income: BigInt(0), expense: BigInt(0) };
  let validCount = 0;

  const rows = statement.rows.map((row, index) => {
    const source = (field: keyof Mapping) => cellValue(row, mapping[field]);
    const errors: string[] = [];
    const sourceDate = source("date");
    const date = dateValue(sourceDate, order);
    if (!date) errors.push("Enter a real date in the selected order with a 4-digit year.");

    const code = source("currency").toUpperCase() || statementCurrency;
    if (!Currencies.some(({ value }) => value === code)) {
      errors.push("Use a supported currency code in this row.");
    } else if (code !== accountCurrency) {
      errors.push(`Currency ${code} conflicts with your ${accountCurrency} account. Use a statement in ${accountCurrency}.`);
    }

    let amount: ReturnType<typeof amountValue> = null;
    let type: TransactionType | null = null;
    let sourceAmount = "";
    if (mode === "split") {
      const zero = { units: "0", fraction: "00", negative: false };
      const rawDebit = source("debit");
      const rawCredit = source("credit");
      const debit = rawDebit ? amountValue(rawDebit, format) : zero;
      const credit = rawCredit ? amountValue(rawCredit, format) : zero;
      const hasDebit = debit && (debit.units !== "0" || debit.fraction !== "00");
      const hasCredit = credit && (credit.units !== "0" || credit.fraction !== "00");
      if (!debit || !credit) {
        errors.push("Check the debit and credit amounts and their decimal format.");
      } else if (Boolean(hasDebit) === Boolean(hasCredit)) {
        errors.push("Enter a non-zero amount in exactly one debit or credit column.");
      } else {
        sourceAmount = hasDebit ? rawDebit : rawCredit;
        if (hasCredit && credit.negative) {
          errors.push("A negative credit has unclear direction. Check whether this is a reversal and correct the statement before previewing it again.");
        } else {
          type = hasDebit ? "expense" : "income";
          amount = hasDebit ? debit : credit;
        }
      }
    } else {
      sourceAmount = source("amount");
      amount = amountValue(sourceAmount, format);
      if (!amount) errors.push("Enter a raw amount with up to 2 decimal places in the selected format.");
      if (mode === "signed" && amount) {
        type = amount.negative === (direction === "positive-expense") ? "income" : "expense";
      } else if (mode === "typed") {
        const value = source("type").toLowerCase();
        if (incomeTypes.includes(value)) type = "income";
        else if (expenseTypes.includes(value)) type = "expense";
        else errors.push("Use an income or expense type, such as Credit or Debit.");
        if (amount?.negative && type === "income") {
          errors.push("A negative amount conflicts with the income type. Check this row’s amount or type.");
        }
      }
    }

    let cents: bigint | null = null;
    if (amount && code === accountCurrency) {
      const { units, fraction } = amount;
      const value = accountCurrency === "JPY" && fraction === "00" ? units : `${units}.${fraction}`;
      const result = amountSchema.safeParse(value);
      if (!result.success) errors.push(result.error.issues[0].message);
      else cents = BigInt(units + fraction);
    }

    if (errors.length === 0 && cents !== null && type) {
      totals[type] += cents;
      validCount++;
    }

    return {
      line: statement.rowLines[index],
      date,
      sourceDate,
      description: source("description"),
      category: source("category"),
      type,
      amount: cents === null ? null : minorUnitsText(cents),
      sourceAmount,
      currency: code,
      errors,
    };
  });

  return { rows, totals, validCount };
}
