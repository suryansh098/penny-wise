import { createHash, randomUUID } from "node:crypto";
import { currentUser } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  importTotals, knownCategory, MAX_IMPORT_DESCRIPTION, MAX_IMPORT_REQUEST_BYTES, MAX_IMPORT_ROWS, MAX_PDF_IMPORT_ROWS, parseImportHistoryPage, suggestMatches,
  type ImportChoice, type ImportReview, type ImportRow, type SavedImportResult,
} from "@/lib/import-review";
import prisma from "@/lib/prisma";
import { categoryCutoverReady } from "@/lib/budget-access";
import { storedDateRange } from "@/lib/dates";
import { canReviewStatementImport, importPausedMessage, statementImportsPaused } from "@/lib/statement-import-access";
import { lockUserSettings, writeTransactions, type TransactionWrite } from "@/lib/transaction-writes";
import { CreateCategorySchema } from "@/schema/category";
import { transactionSchema } from "@/schema/transaction";
import { UpdateUserCurrencySchema } from "@/schema/userSettings";

const statementText = z.string().max(MAX_IMPORT_DESCRIPTION).refine((value) => !value.includes("\0"));

const rowSchema = transactionSchema().extend({
  line: z.number().int().min(2).max(Number.MAX_SAFE_INTEGER),
  description: statementText,
  category: statementText,
});

const statementSchema = UpdateUserCurrencySchema.extend({
  format: z.literal("pdf").optional(),
  rows: z.array(rowSchema).min(1).max(MAX_PDF_IMPORT_ROWS)
    .refine((rows) => rows.every((row, index) => !index || rows[index - 1].line < row.line)),
});
const decisionSchema = z.enum(["add", "match", "exclude"]);
const expandedChoice = z.object({
  decision: decisionSchema,
  category: z.object({ name: statementText, create: z.boolean(), id: z.string().uuid().optional() }).optional(),
});
const packedChoice = z.tuple([decisionSchema, z.number().int().nonnegative().nullable()]);

const requestSchema = z.discriminatedUnion("stage", [
  statementSchema.extend({ stage: z.literal("review") }),
  statementSchema.extend({
    stage: z.literal("confirm"),
    key: z.string().uuid(),
    snapshot: z.string().length(64),
    choices: z.union([z.array(expandedChoice), z.array(packedChoice)]).refine((choices) => choices.length <= MAX_PDF_IMPORT_ROWS),
    categoryVersion: z.union([z.literal(2), z.literal(3)]).optional(),
    categoryChoices: z.array(z.union([z.string().uuid(), z.object({ name: statementText })])).max(MAX_PDF_IMPORT_ROWS).optional(),
  }),
]);

const HISTORY_PAGE_SIZE = 10;

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return failure("Sign in again to view import history.", 401);

  const page = parseImportHistoryPage(new URL(request.url).searchParams.get("page"));
  if (page === null) {
    return failure("Choose a valid history page.", 400);
  }
  return Response.json(await getImportHistory(user.id, page));
}

async function getImportHistory(userId: string, page: number) {
  const batches = await prisma.importBatch.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * HISTORY_PAGE_SIZE,
    take: HISTORY_PAGE_SIZE + 1,
    select: {
      id: true, createdAt: true, currency: true, result: true,
      _count: { select: { transactions: { where: { userId } } } },
    },
  });
  return {
    batches: batches.slice(0, HISTORY_PAGE_SIZE).map(({ createdAt, result, _count, ...batch }) => ({
      ...batch, createdAt: createdAt.toISOString(), result: result as SavedImportResult, remaining: _count.transactions,
    })),
    hasNext: batches.length > HISTORY_PAGE_SIZE,
  };
}

export type ImportHistoryResponse = Awaited<ReturnType<typeof getImportHistory>>;

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function failure(error: string, status: number, review?: ImportReview) {
  return Response.json({ error, review }, { status });
}

async function getReview(tx: Prisma.TransactionClient, userId: string, currency: string, rows: ImportRow[]) {
  const days = [...new Set(rows.map(({ date }) => date))];
  const saved = await tx.transaction.findMany({
    where: {
      userId,
      amount: { in: [...new Set(rows.map(({ amount }) => amount))] },
      OR: days.map((day) => ({
        date: storedDateRange(new Date(day), new Date(Date.parse(day) + 86_400_000)),
      })),
    },
    select: { id: true, date: true, type: true, amount: true, description: true },
    orderBy: { id: "asc" },
  });
  const matches = suggestMatches(rows, saved.map((row) => ({
    ...row, date: row.date.toISOString().slice(0, 10), amount: row.amount.toFixed(2),
  })));
  const categories = await tx.category.findMany({
    where: { userId, archivedAt: null, type: { in: ["income", "expense"] } },
    select: { id: true, name: true, type: true, icon: true },
    orderBy: { name: "asc" },
  });
  return {
    review: {
      matches, snapshot: digest({ currency, rows, matches }),
      categories: categories.map(({ id, name, type }) => ({ id, name, type })),
    },
    categories,
  };
}

export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return failure("Sign in again to review your statement.", 401);
  if (!canReviewStatementImport(user.id)) return failure("Saving statements is available to pilot accounts.", 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json" || !request.body) {
    return failure("Send normalized transactions as JSON.", 415);
  }

  const reader = request.body.getReader();
  let bytes = 0;
  let input = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let parsed: ReturnType<typeof requestSchema.safeParse>;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_IMPORT_REQUEST_BYTES) {
        await reader.cancel();
        return failure("This review is too large. Split the statement into smaller files.", 413);
      }
      input += decoder.decode(value, { stream: true });
    }
    parsed = requestSchema.safeParse(JSON.parse(input + decoder.decode()));
  } catch {
    return failure("Could not read the review request. Reopen the statement and try again.", 400);
  }
  if (!parsed.success) {
    return failure(`Check the statement rows and try again.`, 400);
  }

  const data = parsed.data;
  const { currency, rows } = data;
  const maxRows = data.format === "pdf" ? MAX_PDF_IMPORT_ROWS : MAX_IMPORT_ROWS;
  if (rows.length > maxRows) return failure(`Review up to ${maxRows} rows at a time.`, 400);
  const rowLabel = (line: number) => data.format === "pdf" ? `PDF transaction ${line - 1}` : `CSV line ${line}`;
  const amounts = transactionSchema(currency).shape.amount;
  const invalid = rows.find(({ amount }) => !amounts.safeParse(amount).success);
  if (invalid) return failure(`Check the amount on ${rowLabel(invalid.line)} for ${currency}.`, 400);
  const selections: ImportChoice[] = [];
  if (data.stage === "confirm") {
    if (data.choices.length !== rows.length) return failure("Choose a decision for every row before confirming.", 400);
    if (data.categoryVersion === 3 && !data.categoryChoices) return failure("Review the category choices again.", 400);
    if (data.categoryVersion !== 3 && data.categoryChoices) return failure("Review the category choices again.", 400);
    for (const choice of data.choices) {
      if (Array.isArray(choice) && data.categoryVersion === 3) {
        const [decision, index] = choice;
        const value = index === null ? undefined : data.categoryChoices?.[index];
        if (decision === "add" ? value === undefined : index !== null) {
          return failure("Review the category choices again.", 400);
        }
        selections.push({ decision, category: typeof value === "string" ? { id: value, name: "", create: false }
          : value ? { name: value.name, create: true } : undefined });
      } else if (!Array.isArray(choice) && data.categoryVersion !== 3) {
        selections.push(choice);
      } else {
        return failure("Review the category choices again.", 400);
      }
    }
  }

  const userId = user.id;
  const started = performance.now();
  let operation = "lock";
  let status = 503;
  let code: string | undefined;
  try {
    const response = await prisma.$transaction(async (tx) => {
      // Manual writes and other confirmations use the same lock before changing matches or totals.
      const settings = await lockUserSettings(tx, userId);
      const confirmation = data.stage === "confirm" ? { userId, key: data.key } : null;
      const requestHash = confirmation ? digest(data) : "";
      if (confirmation) {
        operation = "replay";
        const batch = await tx.importBatch.findUnique({ where: { userId_key: confirmation } });
        if (batch) {
          return batch.requestHash === requestHash
            ? Response.json({ result: batch.result, batchId: batch.id })
            : failure("This confirmation key was already used. Start a new review.", 409);
        }
      }
      if (await statementImportsPaused(tx)) return failure(importPausedMessage, 423);
      if (!settings || settings.currency !== currency) {
        return failure("Your account currency changed. Refresh the currency and preview the statement again.", 412);
      }

      operation = "lookup";
      const { review, categories } = await getReview(tx, userId, currency, rows);
      if (data.stage === "review") return Response.json({ review });
      if (data.snapshot !== review.snapshot) {
        return failure("Duplicate suggestions changed. Review the updated decisions before confirming.", 409, review);
      }

      if (!data.categoryVersion && await categoryCutoverReady(tx)) {
        return failure("Category selections have changed. Review them again before confirming.", 409, review);
      }

      const choices: Record<number, ImportChoice> = Object.fromEntries(rows.map(({ line }, index) => [line, selections[index]]));
      const additions: TransactionWrite[] = [];
      const newCategories = new Map<string, z.infer<typeof CreateCategorySchema> & { id: string }>();
      for (const row of rows) {
        const { decision, category } = choices[row.line];
        if (decision === "match") {
          const match = review.matches[row.line];
          if (!match || ("line" in match && choices[match.line]?.decision !== "add")) {
            return failure(`Review the match for ${rowLabel(row.line)}. Keep its matching row or choose Keep Both.`, 400);
          }
        }
        if (decision !== "add") continue;

        const name = category?.create ? knownCategory(categories, { ...row, category: category.name.trim() }) : category?.name;
        let resolved = categories.find((item) => item.type === row.type && (
          data.categoryVersion && !category?.create ? item.id === category?.id : item.name === name
        ));
        if (resolved && category?.create && data.categoryVersion) {
          return failure(`Choose the existing category for ${rowLabel(row.line)}.`, 409, review);
        }
        if (!resolved && category?.create) {
          const parsedCategory = CreateCategorySchema.safeParse({
            name: category.name, type: row.type, icon: row.type === "income" ? "💰" : "🏷️",
          });
          if (!parsedCategory.success) {
            return failure(`Enter a category name of 3–20 characters for ${rowLabel(row.line)}.`, 400);
          }
          const key = JSON.stringify([row.type, parsedCategory.data.name]);
          const draft = newCategories.get(key) ?? { ...parsedCategory.data, id: randomUUID() };
          newCategories.set(key, draft);
          resolved = draft;
        }
        if (!resolved) {
          return failure(`Choose an available category for ${rowLabel(row.line)}.`, 409, review);
        }
        additions.push({
          date: new Date(row.date), type: row.type, amount: row.amount, description: row.description,
          category: resolved.name, categoryIcon: resolved.icon, categoryId: resolved.id,
        });
      }

      operation = "write";
      if (newCategories.size) {
        await tx.category.createMany({ data: [...newCategories.values()].map((category) => ({ ...category, userId })) });
      }
      const dates = rows.map(({ date }) => date).sort();
      const result: SavedImportResult = {
        ...importTotals(rows, choices),
        sourceFormat: data.format ?? "csv",
        statementPeriod: { from: dates[0], to: dates[dates.length - 1] },
      };
      const batch = await tx.importBatch.create({
        data: { userId, key: data.key, requestHash, currency, result },
      });
      await writeTransactions(tx, settings, userId, additions.map((row) => ({ ...row, importBatchId: batch.id })));
      return Response.json({ result, batchId: batch.id });
    }, { timeout: 10_000 });
    status = response.status;
    return response;
  } catch (error) {
    code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "unexpected";
    if (code === "P2002") {
      status = 409;
      return failure("A category changed while saving. Retry to use the current category.", status);
    }
    return failure(data.stage === "review" ? "Could not check for matches. Retry the review."
      : "Could not finish the import. Retry this confirmation to recover its result.", status);
  } finally {
    const event = { event: "statement_import", stage: data.stage, operation, status, code,
      durationMs: Math.round(performance.now() - started) };
    if (status >= 500) console.error(event);
    else console.info(event);
  }
}
