"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { statementAmountFormatter } from "@/lib/helpers";
import {
  importTotals, knownCategory, packImportChoices, MAX_IMPORT_REQUEST_BYTES, type ImportChoice, type ImportResult, type ImportReview, type ImportRow,
} from "@/lib/import-review";
import { statementLocation } from "@/lib/statement-import";
import { invalidateFinancialQueries } from "@/lib/queries";
import { CreateCategorySchema } from "@/schema/category";
import type { TransactionType } from "@/lib/types";
import StatementChoice from "./StatementChoice";

const PAGE_SIZE = 10;
export type PendingConfirmation = {
  body: string;
  rows: ImportRow[];
  rowPages?: number[];
  currency: string;
  review: ImportReview;
  choices: Partial<Record<number, ImportChoice>>;
  drafts: { name: string; type: TransactionType }[];
};

type ImportResponse = { review?: ImportReview; result?: ImportResult; batchId?: string; error?: string };

async function send(body: string, signal?: AbortSignal): Promise<ImportResponse & { status: number }> {
  if (new TextEncoder().encode(body).byteLength > MAX_IMPORT_REQUEST_BYTES) {
    return { status: 413, error: "This review is too large. Split the statement into smaller files." };
  }
  const response = await fetch("/api/statement-import", {
    method: "POST", headers: { "Content-Type": "application/json" }, body, signal,
  });
  return { ...await response.json() as ImportResponse, status: response.status };
}

export default function ConfirmStatement({ rows, currency, rowPages, saving, setSaving, onBack, onPending, resume }: {
  rows: ImportRow[]; currency: string; rowPages?: number[]; saving: boolean; setSaving: (saving: boolean) => void; onBack: () => void;
  onPending: (pending?: PendingConfirmation) => void; resume?: PendingConfirmation;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const client = useQueryClient();
  const reviewId = useId();
  const lookup = useQuery({
    queryKey: ["statement-review", reviewId],
    enabled: !resume,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
    queryFn: async ({ signal }) => {
      const reply = await send(JSON.stringify({ stage: "review", currency, rows, format: rowPages ? "pdf" : undefined }), signal);
      if (!reply.review) {
        if (reply.status === 412 || reply.status === 423) void client.invalidateQueries({ queryKey: ["userSettings"] });
        throw new Error(reply.error || "Could not check for matches. Try again.");
      }
      return reply.review;
    },
  });
  useEffect(() => { title.current?.focus(); }, []);
  const review = resume?.review ?? lookup.data;

  return (
    <section className="min-w-0 space-y-4" aria-labelledby="import-decisions-title">
      <h2 id="import-decisions-title" ref={title} tabIndex={-1} className="text-balance font-semibold">Review Transactions</h2>
      {lookup.isFetching && <p role="status">Checking Categories and Matches…</p>}
      {lookup.isError && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">{lookup.error.message}</p>
          <Button variant="outline" onClick={() => void lookup.refetch()}>Retry Review</Button>
        </div>
      )}
      {review && !lookup.isFetching && (
        <Decisions rows={rows} currency={currency} rowPages={rowPages} initialReview={review} saving={saving} setSaving={setSaving}
          onBack={onBack} onPending={onPending} resume={resume} />
      )}
      {!review && <Button variant="outline" onClick={onBack}>Back to Preview</Button>}
    </section>
  );
}

function Decisions({ rows, currency, rowPages, initialReview, saving, setSaving, onBack, onPending, resume }: {
  rows: ImportRow[]; currency: string; rowPages?: number[]; initialReview: ImportReview;
  saving: boolean; setSaving: (saving: boolean) => void; onBack: () => void;
  onPending: (pending?: PendingConfirmation) => void; resume?: PendingConfirmation;
}) {
  const client = useQueryClient();
  const [review, setReview] = useState(initialReview);
  const [choices, setChoices] = useState<Partial<Record<number, ImportChoice>>>(() => resume?.choices ?? defaults(initialReview));
  const [drafts, setDrafts] = useState(resume?.drafts ?? []);
  const [page, setPage] = useState(0);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState(resume ? "Could not verify the import. Retry this confirmation." : "");
  const [saved, setSaved] = useState<{ result: ImportResult; batchId?: string }>();
  const result = saved?.result;
  const [retryBody, setRetryBody] = useState(resume?.body ?? "");
  const submitting = useRef(false);
  const message = useRef<HTMLParagraphElement>(null);
  const rowsList = useRef<HTMLOListElement>(null);

  function defaultCategory(row: ImportRow, latest: ImportReview) {
    const name = knownCategory(latest.categories, row);
    const category = latest.categories.find((item) => item.name === name && item.type === row.type);
    return category ? { name: category.name, create: false, id: category.id } : undefined;
  }

  function defaults(latest: ImportReview) {
    return Object.fromEntries<ImportChoice | undefined>(rows.map((row) => [
      row.line, latest.matches[row.line] ? undefined : { decision: "add", category: defaultCategory(row, latest) },
    ]));
  }

  function refresh(latest: ImportReview) {
    const updates = { ...choices };
    for (const row of rows) {
      const choice = choices[row.line];
      if (choice?.decision === "exclude") continue;
      if (JSON.stringify(review.matches[row.line]) !== JSON.stringify(latest.matches[row.line])) {
        updates[row.line] = undefined;
        continue;
      }
      if (choice?.category) {
        const selected = choice.category;
        const matches = latest.categories.filter(({ type }) => type === row.type);
        if (selected.create ? knownCategory(matches, { ...row, category: selected.name })
          : !matches.some(({ id }) => id === selected.id)) {
          updates[row.line] = { ...choice, category: undefined };
        }
      }
    }
    for (const row of rows) {
      const match = latest.matches[row.line];
      if (updates[row.line]?.decision === "match" && match && "line" in match && updates[match.line]?.decision !== "add") {
        updates[row.line] = undefined;
      }
    }
    setChoices(updates);
    setReview(latest);
    setDrafts((previous) => previous.filter((draft) => !knownCategory(latest.categories, { ...draft, category: draft.name })));
  }

  function changeDecision(row: ImportRow, decision: ImportChoice["decision"] | "") {
    setChoices((previous) => {
      const updated = { ...previous, [row.line]: decision
        ? { decision, category: previous[row.line]?.category ?? defaultCategory(row, review) }
        : undefined };
      if (decision !== "add") {
        for (const { line } of rows) {
          const match = review.matches[line];
          if (match && "line" in match && match.line === row.line && updated[line]?.decision === "match") {
            updated[line] = undefined;
          }
        }
      }
      return updated;
    });
  }

  const missing = rows.filter(({ line }) => !choices[line] || (choices[line]?.decision === "add" && !choices[line]?.category));
  const unresolved = rows.filter(({ line }) => !choices[line]);
  const unresolvedMatches = unresolved.filter(({ line }) => review.matches[line]);
  const fileMatches = unresolvedMatches.filter(({ line }) => {
    const match = review.matches[line];
    return "line" in match && choices[match.line]?.decision !== "add";
  }).length;
  const blocked = saving || Boolean(retryBody);
  const format = statementAmountFormatter(currency);
  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });

  async function confirm() {
    if (submitting.current) return;
    if (!retryBody && missing.length) {
      setPage(Math.floor(rows.indexOf(missing[0]) / PAGE_SIZE));
      const { line } = missing[0];
      const location = statementLocation(line, rowPages);
      setError(`Choose a decision and, if adding, a category for ${location}.`);
      const field = choices[line] ? "category" : "decision";
      requestAnimationFrame(() => rowsList.current?.querySelector<HTMLSelectElement>(
        `[name="${field}-for-${location.toLowerCase().replace(/[^a-z0-9]+/g, "-")}"]`,
      )?.focus());
      return;
    }

    const body = retryBody || JSON.stringify({
      stage: "confirm", currency, rows, format: rowPages ? "pdf" : undefined, snapshot: review.snapshot, key: crypto.randomUUID(),
      ...packImportChoices(rows.map(({ line }) => choices[line]!)),
    });
    function retainRetry(keep: boolean) {
      setRetryBody(keep ? body : "");
      onPending(keep ? { body, rows, rowPages, currency, review, choices, drafts } : undefined);
    }

    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      const reply = await send(body);
      if (reply.result) {
        retainRetry(false);
        setSaved({ result: reply.result, batchId: reply.batchId });
        void invalidateFinancialQueries(client);
        void client.invalidateQueries({ queryKey: ["categories"] });
      } else if (reply.review) {
        retainRetry(false);
        refresh(reply.review);
        setPage(0);
        setError(reply.error || "Review the updated choices and confirm again.");
      } else {
        // A failed response can arrive after commit. Reuse the same key and body until resolved.
        retainRetry(reply.status >= 500 || Boolean(retryBody && (reply.status === 401 || reply.status === 403)));
        if (reply.status === 412 || reply.status === 423) void client.invalidateQueries({ queryKey: ["userSettings"] });
        setError(reply.error || "Could not verify the import. Retry this confirmation.");
      }
    } catch {
      retainRetry(true);
      setError("Could not verify the import. Retry this confirmation.");
    } finally {
      requestAnimationFrame(() => message.current?.focus());
      submitting.current = false;
      setSaving(false);
    }
  }

  function applyCategory(type: TransactionType, category: NonNullable<ImportChoice["category"]>) {
    if (category.create) {
      setDrafts((previous) => previous.some((draft) => draft.name === category.name && draft.type === type)
        ? previous : [...previous, { name: category.name, type }]);
    }
    setChoices((previous) => {
      const updated = { ...previous };
      for (const row of rows) {
        const choice = updated[row.line];
        if (row.type === type && choice?.decision === "add" && !choice.category) {
          updated[row.line] = { ...choice, category };
        }
      }
      return updated;
    });
    setNotice(`Assigned ${category.name} to uncategorized ${type} rows.`);
  }

  const totals = result ?? importTotals(rows, choices);
  const summary = (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-3" role="status">
      <p className="text-sm tabular-nums">
        {totals.add} {result ? "added" : "to add"} · {totals.match} {result ? "matched" : "to match"} · {totals.exclude} {result ? "excluded" : "to exclude"}
        {!result && unresolved.length > 0 && ` · ${unresolved.length} to review`}
      </p>
      <dl className="grid gap-2 sm:grid-cols-3">
        {([["Income added", totals.income], ["Spending added", totals.expense], ["Net change", totals.net]] as const).map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="currency font-semibold [overflow-wrap:anywhere]">{format(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );

  if (result) return (
    <div className="space-y-3">
      <p ref={message} tabIndex={-1} className="font-medium">Import Complete</p>
      {summary}
      {saved?.batchId && (
        <Button asChild className="h-auto min-h-11 whitespace-normal">
          <Link href={`/transactions/imports/${saved.batchId}`}>View Imported Transactions</Link>
        </Button>
      )}
    </div>
  );

  return (
    <>
      <p className="text-sm text-muted-foreground">Match purchases you already recorded. Choose Keep Both for separate purchases, or exclude transfers you don’t want to count.</p>
      <fieldset disabled={blocked} className="min-w-0 space-y-4">
        <legend className="sr-only">Import Decisions</legend>
        {unresolvedMatches.length > 0 && (
          <Button variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={fileMatches === unresolvedMatches.length}
            onClick={() => setChoices((previous) => {
              const updated = { ...previous };
              for (const { line } of unresolvedMatches) {
                const match = review.matches[line];
                if (!("line" in match) || updated[match.line]?.decision === "add") updated[line] = { decision: "match" };
              }
              return updated;
            })}>
            Approve Available Matches ({unresolvedMatches.length - fileMatches})
          </Button>
        )}
        {(["income", "expense"] as const).map((type) => {
          const count = missing.filter(({ type: rowType, line }) => rowType === type && choices[line]?.decision === "add").length;
          return count > 0 && <BulkCategory key={type} type={type} count={count} categories={review.categories}
            onApply={(category) => applyCategory(type, category)} />;
        })}
        <p className="sr-only" role="status">{notice}</p>
        <ol ref={rowsList} aria-label="Rows to review" className="divide-y overflow-hidden rounded-lg border">
          {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((row) => {
            const location = statementLocation(row.line, rowPages);
            const choice = choices[row.line];
            const match = review.matches[row.line];
            const canMatch = match && (!("line" in match) || choices[match.line]?.decision === "add");
            const categories = [...review.categories.filter(({ type }) => type === row.type).map(({ id, name }) => ({ name, create: false, id })),
              ...drafts.filter(({ type }) => type === row.type).map(({ name }) => ({ name, create: true }))];
            return (
              <li key={row.line} className="grid min-w-0 gap-3 p-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                  <p className="text-sm text-muted-foreground">{location} · <time dateTime={row.date}>{dateFormat.format(new Date(row.date))}</time></p>
                  <p className="font-medium">{row.description || "No description"}</p>
                  <p className="text-sm tabular-nums">{row.type === "income" ? "Income" : "Expense"} · {format((row.amount.includes(".") ? row.amount : `${row.amount}.00`) as `${number}`)}</p>
                  {match && <p className="text-sm text-muted-foreground">
                    Same date, type, amount and description as {"line" in match ? `${statementLocation(match.line, rowPages)}.` : "a saved transaction."}
                    {!canMatch && " Keep the matching statement row to approve this suggestion."}
                  </p>}
                  {row.category && <p className="text-sm text-muted-foreground">CSV category {row.category}</p>}
                </div>
                <div className="grid min-w-0 content-start gap-2">
                  <StatementChoice label="Decision" accessibleLabel={`Decision for ${location}`} value={choice?.decision ?? ""}
                    onChange={(value) => changeDecision(row, value as ImportChoice["decision"] | "")}>
                    {(match || !choice) && <option value="">Choose a decision</option>}
                    <option value="add">{match ? "Keep Both" : "Add Transaction"}</option>
                    {match && <option value="match" disabled={!canMatch}>Match Duplicate</option>}
                    <option value="exclude">Exclude Row</option>
                  </StatementChoice>
                  {choice?.decision === "add" && (
                    <StatementChoice label="Category" accessibleLabel={`Category for ${location}`}
                      value={choice.category ? JSON.stringify(choice.category) : ""}
                      onChange={(value) => setChoices({ ...choices, [row.line]: { ...choice, category: categories.find(
                        (category) => JSON.stringify(category) === value,
                      ) } })}>
                      <option value="">Choose a category</option>
                      {categories.map((category) => (
                        <option key={JSON.stringify(category)} value={JSON.stringify(category)}>
                          {category.name}{category.create ? " (new)" : ""}
                        </option>
                      ))}
                    </StatementChoice>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        {rows.length > PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm tabular-nums text-muted-foreground">
              Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, rows.length)} of {rows.length}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" className="h-11" disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button>
              <Button variant="outline" className="h-11" disabled={(page + 1) * PAGE_SIZE >= rows.length}
                onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          </div>
        )}
      </fieldset>
      {summary}
      <p ref={message} tabIndex={-1} role="alert" className={error ? "text-sm text-destructive" : "sr-only"}>{error}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="h-11" disabled={blocked} onClick={onBack}>Back to Preview</Button>
        <Button className="h-11" disabled={saving} aria-busy={saving} onClick={() => void confirm()}>
          {saving ? "Saving Import…" : retryBody ? "Retry Confirmation" : "Confirm Import"}
        </Button>
      </div>
    </>
  );
}

function BulkCategory({ type, count, categories, onApply }: {
  type: TransactionType; count: number; categories: ImportReview["categories"];
  onApply: (category: NonNullable<ImportChoice["category"]>) => void;
}) {
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const options = categories.filter((category) => category.type === type);

  return (
    <form className="min-w-0 space-y-3 rounded-lg border p-3" onSubmit={(event) => {
      event.preventDefault();
      const category = selected === "new" ? { name: name.trim(), create: true }
        : { name: options[Number(selected)]?.name ?? "", id: options[Number(selected)]?.id, create: false };
      if (!selected || (category.create && !CreateCategorySchema.shape.name.safeParse(category.name).success)) {
        setError(selected === "new" ? "Enter a category name of 3–20 characters." : "Choose a category or create one.");
        return;
      }
      setError("");
      onApply(category);
    }}>
      <StatementChoice label={`Category for ${count} uncategorized ${type} ${count === 1 ? "row" : "rows"}`} value={selected}
        onChange={(value) => { setSelected(value); setError(""); }}>
        <option value="">Choose a category</option>
        {options.map(({ name }, index) => <option key={name} value={index}>{name}</option>)}
        <option value="new">Create Category</option>
      </StatementChoice>
      {selected === "new" && (
        <label className="grid gap-1 text-sm font-medium">
          New {type} category name
          <Input className="h-11 text-base md:text-sm" name={`new-${type}-category`} autoComplete="off"
            maxLength={20} value={name} onChange={(event) => setName(event.currentTarget.value)} />
        </label>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" variant="outline" className="h-11">Assign {type === "income" ? "Income" : "Expense"} Category</Button>
    </form>
  );
}
