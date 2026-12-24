import { Prisma } from "@prisma/client";

// Leave room for totals across multiple summary periods and the full PostgreSQL row count.
const ExactDecimal = Prisma.Decimal.clone({ precision: 40 });

export function balanceText(income: Prisma.Decimal, expense: Prisma.Decimal) {
  return decimalText(new ExactDecimal(income).minus(expense));
}

export function decimalText(amount: Prisma.Decimal | null | undefined) {
  return (amount?.toFixed(2) ?? "0.00") as `${number}`;
}
