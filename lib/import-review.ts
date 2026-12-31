import { minorUnitsText } from "@/lib/statement-import";
import type { TransactionType } from "@/lib/types";

export const MAX_IMPORT_ROWS = 300;
export const MAX_PDF_IMPORT_ROWS = 1500;
export const MAX_IMPORT_DESCRIPTION = 512;
export const MAX_IMPORT_REQUEST_BYTES = 512 * 1024;

export function parseImportHistoryPage(value: string | null) {
  const page = Number(value ?? 1);
  return Number.isSafeInteger(page) && page >= 1 && page <= 100_000 ? page : null;
}

export type ImportRow = {
  line: number;
  date: string;
  amount: string;
  type: TransactionType;
  description: string;
  category: string;
};

export type Match = { transactionId: string } | { line: number };

export type ImportReview = {
  snapshot: string;
  matches: Record<number, Match>;
  categories: { id: string; name: string; type: string }[];
};

export type ImportChoice = {
  decision: "add" | "match" | "exclude";
  category?: { name: string; create: boolean; id?: string };
};

export function packImportChoices(selections: ImportChoice[]) {
  const categoryChoices: (string | { name: string })[] = [];
  const indexes = new Map<string, number>();
  const choices = selections.map(({ decision, category }): [ImportChoice["decision"], number | null] => {
    if (decision !== "add" || !category) return [decision, null];
    const value = category.create ? { name: category.name } : category.id;
    if (!value) return [decision, null];
    const key = JSON.stringify(value);
    const existing = indexes.get(key);
    if (existing !== undefined) return [decision, existing];
    const index = categoryChoices.push(value) - 1;
    indexes.set(key, index);
    return [decision, index];
  });
  return { categoryVersion: 3 as const, choices, categoryChoices };
}

export function normalizedLabel(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function knownCategory(categories: Pick<ImportReview["categories"][number], "name" | "type">[], row: Pick<ImportRow, "category" | "type">) {
  const eligible = categories.filter((category) => category.type === row.type);
  const exact = eligible.find(({ name }) => name === row.category);
  if (exact) return exact.name;
  const equal = eligible.filter(({ name }) => normalizedLabel(name) === normalizedLabel(row.category));
  return equal.length === 1 ? equal[0].name : undefined;
}

function cents(amount: string) {
  const [whole, fraction = ""] = amount.split(".");
  return BigInt(whole + fraction.padEnd(2, "0"));
}

export function suggestMatches(rows: ImportRow[], saved: { id: string; date: string; type: string; amount: string; description: string }[]) {
  function signature(row: Pick<ImportRow, "date" | "amount" | "description"> & { type: string }) {
    return JSON.stringify([row.date, row.type, cents(row.amount).toString(), normalizedLabel(row.description)]);
  }

  const available = new Map<string, string[]>();
  for (const row of saved) {
    const key = signature(row);
    const ids = available.get(key) ?? [];
    ids.push(row.id);
    available.set(key, ids);
  }

  const matches: ImportReview["matches"] = {};
  const unmatched = new Map<string, number>();
  for (const row of rows) {
    const key = signature(row);
    const id = available.get(key)?.shift();
    if (id) {
      matches[row.line] = { transactionId: id };
    } else {
      const line = unmatched.get(key);
      if (line === undefined) unmatched.set(key, row.line);
      else {
      matches[row.line] = { line };
      unmatched.delete(key);
    }
    }
  }
  return matches;
}

export function importTotals(rows: ImportRow[], choices: Partial<Record<number, ImportChoice>>) {
  const totals = { income: BigInt(0), expense: BigInt(0) };
  const counts = { add: 0, match: 0, exclude: 0 };
  for (const row of rows) {
    const decision = choices[row.line]?.decision;
    if (!decision) continue;
    counts[decision]++;
    if (decision === "add") totals[row.type] += cents(row.amount);
  }
  return { ...counts, income: minorUnitsText(totals.income), expense: minorUnitsText(totals.expense), net: minorUnitsText(totals.income - totals.expense) };
}

export type ImportResult = ReturnType<typeof importTotals>;

export type SavedImportResult = ImportResult & {
  sourceFormat?: "csv" | "pdf";
  statementPeriod?: { from: string; to: string };
};
