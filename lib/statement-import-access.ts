import type { Prisma } from "@prisma/client";

export function canReviewStatementImport(userId: string) {
  return (process.env.PENNYWISE_IMPORT_PILOT_USER_IDS ?? "").split(",")
    .some((id) => id.trim() !== "" && id.trim() === userId);
}

export async function statementImportsPaused(db: Prisma.TransactionClient) {
  // Hold the pause change until any confirmation already writing has committed or rolled back.
  const [control] = await db.$queryRaw<{ paused: boolean }[]>`
    SELECT "paused" FROM "StatementImportControl" WHERE "id" = 1 FOR SHARE
  `;
  return control?.paused !== false;
}

export const importPausedMessage = "CSV imports are paused. You can still add transactions manually.";
