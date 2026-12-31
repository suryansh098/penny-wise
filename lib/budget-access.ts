import type { Prisma } from "@prisma/client";

export function canUseBudgets(userId: string) {
  return (process.env.PENNYWISE_BUDGET_PILOT_USER_IDS ?? "").split(",").some((id) => id.trim() !== "" && id.trim() === userId);
}

export async function categoryCutoverReady(db: Prisma.TransactionClient) {
  const [stage] = await db.$queryRaw<{ ready: boolean }[]>`
    SELECT EXISTS (
      SELECT FROM pg_constraint WHERE conrelid = '"Transaction"'::regclass
      AND conname = 'Transaction_categoryId_required'
    ) AS ready
  `;
  return stage.ready;
}
