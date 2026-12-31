import { Prisma } from "@prisma/client";

export async function lockUserSettings(tx: Prisma.TransactionClient, userId: string) {
  const [settings] = await tx.$queryRaw<{ currency: string; currencyLocked: boolean }[]>`
    SELECT "currency", "currencyLocked" FROM "UserSettings" WHERE "userId" = ${userId} FOR UPDATE
  `;
  return settings;
}

export type TransactionWrite = Omit<Prisma.TransactionCreateManyInput, "userId" | "categoryId"> & { categoryId: string };

export async function writeTransactions(
  tx: Prisma.TransactionClient,
  settings: { currencyLocked: boolean },
  userId: string,
  rows: TransactionWrite[],
) {
  if (!rows.length) return;

  await tx.transaction.createMany({ data: rows.map((row) => ({ ...row, userId })) });
  const values = Prisma.join(rows.map(({ date, type, amount }) => Prisma.sql`
    (${new Date(date).toISOString().slice(0, 10)}::date, ${type}::text, ${amount}::numeric)
  `));
  const totals = Prisma.sql`
    COALESCE(SUM(amount) FILTER (WHERE direction = 'income'), 0),
    COALESCE(SUM(amount) FILTER (WHERE direction = 'expense'), 0)
  `;

  await tx.$executeRaw`
    INSERT INTO "MonthHistory" ("userId", "day", "month", "year", "income", "expense")
    SELECT ${userId}, EXTRACT(DAY FROM day), EXTRACT(MONTH FROM day) - 1, EXTRACT(YEAR FROM day), ${totals}
    FROM (VALUES ${values}) AS rows(day, direction, amount)
    GROUP BY day
    ON CONFLICT ("day", "month", "year", "userId") DO UPDATE
    SET "income" = "MonthHistory"."income" + EXCLUDED."income",
        "expense" = "MonthHistory"."expense" + EXCLUDED."expense"
  `;
  await tx.$executeRaw`
    INSERT INTO "YearHistory" ("userId", "month", "year", "income", "expense")
    SELECT ${userId}, EXTRACT(MONTH FROM day) - 1, EXTRACT(YEAR FROM day), ${totals}
    FROM (VALUES ${values}) AS rows(day, direction, amount)
    GROUP BY EXTRACT(MONTH FROM day), EXTRACT(YEAR FROM day)
    ON CONFLICT ("month", "year", "userId") DO UPDATE
    SET "income" = "YearHistory"."income" + EXCLUDED."income",
        "expense" = "YearHistory"."expense" + EXCLUDED."expense"
  `;
  if (!settings.currencyLocked) {
    await tx.userSettings.update({ where: { userId }, data: { currencyLocked: true } });
  }
}
