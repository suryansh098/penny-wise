import { PrismaClient } from "@prisma/client";

const url = process.env.PENNYWISE_MIGRATION_DATABASE_URL;
if (!url) throw new Error("Set PENNYWISE_MIGRATION_DATABASE_URL to the verified direct database URL.");
const db = new PrismaClient({ datasourceUrl: url });
try {
  const [stage] = await db.$queryRaw`
    SELECT to_regclass('"Category_name_userId_type_key"') IS NOT NULL AS ready
  `;
  if (!stage.ready) throw new Error("Backfill category IDs before enabling archive and same-name replacement.");

  const [{ last }] = await db.$queryRaw`SELECT max("id") AS last FROM "Transaction"`;
  let cursor = null;
  const summary = { scanned: 0, linked: 0, unresolved: 0 };
  for (;;) {
    const [batch] = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
      return tx.$queryRaw`
        WITH batch AS (
          SELECT "id", "userId", "type", "category", "categoryIcon", "createdAt"
          FROM "Transaction"
          WHERE "categoryId" IS NULL AND "id" <= ${last}
            AND (${cursor}::text IS NULL OR "id" > ${cursor})
          ORDER BY "id" LIMIT 1000
        ), linked AS (
          UPDATE "Transaction" AS t SET "categoryId" = c."id"
          FROM batch b JOIN "Category" c
            ON c."userId" = b."userId" AND c."type" = b."type"
            AND c."name" = b."category" AND c."icon" = b."categoryIcon"
            AND c."createdAt" <= b."createdAt" AND c."archivedAt" IS NULL
          WHERE t."id" = b."id" AND t."categoryId" IS NULL
          RETURNING t."id"
        )
        SELECT (SELECT max("id") FROM batch) AS cursor,
          (SELECT count(*)::int FROM batch) AS scanned,
          (SELECT count(*)::int FROM linked) AS linked
      `;
    });
    if (!batch.cursor) break;
    cursor = batch.cursor;
    summary.scanned += batch.scanned;
    summary.linked += batch.linked;
    summary.unresolved += batch.scanned - batch.linked;
  }
  console.info({ event: "category_backfill", ...summary });
} finally {
  await db.$disconnect();
}
