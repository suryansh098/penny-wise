"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import type { ImportHistoryResponse } from "@/app/api/statement-import/route";
import QueryError from "@/components/QueryError";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { statementAmountFormatter } from "@/lib/helpers";
import { fetchJson } from "@/lib/queries";

export default function ImportHistory({ page }: { page: number }) {
  return (
    <div className="workspace-container space-y-4 py-8 sm:py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-heading text-balance">Import History</h1>
        <Button asChild variant="outline"><Link href="/transactions">All Transactions</Link></Button>
      </div>
      <SavedImports page={page} />
    </div>
  );
}

function SavedImports({ page }: { page: number }) {
  const history = useQuery({
    queryKey: ["transactions", "imports", page],
    queryFn: ({ signal }) => fetchJson<ImportHistoryResponse>(`/api/statement-import?page=${page}`, signal),
  });

  if (history.isPending) return <p role="status">Loading imports…</p>;
  if (history.isError) return <QueryError message="Could not load import history." retry={history.refetch} />;

  const { batches, hasNext } = history.data;
  if (page > 1 && !batches.length) {
    return (
      <div className="space-y-3 rounded-lg border p-4">
        <p role="status">No imports on this page.</p>
        <Button asChild variant="outline"><Link href="/transactions/imports">Back to First Page</Link></Button>
      </div>
    );
  }

  const importedDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  const statementDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
  const count = new Intl.NumberFormat();

  return (
    <>
      {batches.length ? (
        <ul aria-label="Saved imports" className="space-y-3">
          {batches.map(({ id, createdAt, currency, result, remaining }) => {
            const { add, match, exclude, sourceFormat, statementPeriod } = result;
            const rowCount = add + match + exclude;
            const source = sourceFormat === "pdf" ? "PDF" : sourceFormat === "csv" ? "CSV" : "statement";
            const format = statementAmountFormatter(currency);
            const date = importedDate.format(new Date(createdAt));
            return (
              <li key={id}>
                <Card>
                  <CardContent className="grid min-w-0 gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-center">
                    <div className="space-y-1">
                      <h2 className="text-balance font-semibold">Imported <time dateTime={createdAt}>{date}</time></h2>
                      <p className="text-sm text-muted-foreground">
                        {statementPeriod
                          ? `Statement period ${statementDate.formatRange(new Date(statementPeriod.from), new Date(statementPeriod.to))}`
                          : "Statement period unavailable"}
                      </p>
                      <p className="text-sm tabular-nums">
                        {count.format(rowCount)} {source} {rowCount === 1 ? "row" : "rows"} · {count.format(add)} added · {count.format(match)} matched · {count.format(exclude)} excluded
                      </p>
                    </div>
                    <dl className="grid gap-2 sm:grid-cols-3">
                      {([["Income added", result.income], ["Spending added", result.expense], ["Net change", result.net]] as const).map(([label, amount]) => (
                        <div key={label} className="flex min-w-0 flex-wrap justify-between gap-x-3 sm:block">
                          <dt className="text-sm text-muted-foreground">{label}</dt>
                          <dd className="currency font-medium [overflow-wrap:anywhere]">{format(amount)}</dd>
                        </div>
                      ))}
                    </dl>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 lg:flex-col lg:items-end">
                      <Button asChild variant="outline" size="sm" className="whitespace-normal py-2 text-center">
                        <Link href={`/transactions/imports/${id}`} aria-label={`View imported transactions for ${date}`}>
                          View Imported Transactions
                        </Link>
                      </Button>
                      <p className="text-sm tabular-nums text-muted-foreground">{count.format(remaining)} remaining</p>
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      ) : (
        <Card>
          <CardContent className="space-y-1 p-4 sm:p-5">
            <h2 className="font-medium">No imports yet</h2>
            <p className="text-sm text-muted-foreground">
              Confirmed statement imports will appear here. To preview a statement, open Transactions and choose Import Statement.
            </p>
          </CardContent>
        </Card>
      )}
      {(page > 1 || hasNext) && (
        <nav aria-label="Import history pages" className="flex flex-wrap items-center gap-3">
          {page > 1 && <Button asChild variant="outline"><Link href={`?page=${page - 1}`}>Previous</Link></Button>}
          <p className="text-sm tabular-nums text-muted-foreground">Page {count.format(page)}</p>
          {hasNext && <Button asChild variant="outline"><Link href={`?page=${page + 1}`}>Next</Link></Button>}
        </nav>
      )}
    </>
  );
}
