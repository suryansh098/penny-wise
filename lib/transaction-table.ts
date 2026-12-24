import type { GetTransactionHistoryResponseType } from "@/app/api/transactions-history/route";
import type { Row } from "@tanstack/react-table";
import { generateCsv, mkConfig } from "export-to-csv";

export function includesSelectedValue<T>(row: Row<T>, columnId: string, values: string[]) {
  return values.includes(row.getValue(columnId));
}

function csvText(value: string) {
  return /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]|^\s*[\t\r\n]/u.test(value) ? `'${value}` : value;
}

export const transactionCsvConfig = mkConfig({ useKeysAsHeaders: true });

export function transactionCsv(transactions: GetTransactionHistoryResponseType) {
  return generateCsv(transactionCsvConfig)(transactions.map((transaction) => ({
    category: csvText(transaction.category),
    categoryIcon: csvText(transaction.categoryIcon),
    description: csvText(transaction.description),
    type: csvText(transaction.type),
    amount: transaction.amount,
    formattedAmount: csvText(transaction.formattedAmount),
    date: csvText(transaction.date),
  })));
}
