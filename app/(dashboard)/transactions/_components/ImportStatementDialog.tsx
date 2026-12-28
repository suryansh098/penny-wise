"use client";

import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Upload } from "lucide-react";
import QueryError from "@/components/QueryError";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Currencies } from "@/lib/currencies";
import { statementAmountFormatter } from "@/lib/helpers";
import { MAX_IMPORT_DESCRIPTION, MAX_IMPORT_ROWS, MAX_PDF_IMPORT_ROWS, type ImportRow } from "@/lib/import-review";
import ConfirmStatement, { type PendingConfirmation } from "./ConfirmStatement";
import StatementChoice from "./StatementChoice";
import { useAuth } from "@clerk/nextjs";
import { fetchJson } from "@/lib/queries";
import { importPausedMessage } from "@/lib/statement-import-access";
import {
  inferCurrency,
  inferDateOrder,
  minorUnitsText,
  needsAmountFormat,
  parseStatementCsv,
  previewStatement,
  readStatementCsv,
  suggestMapping,
  statementLocation,
  type Mapping,
  type Statement,
} from "@/lib/statement-import";

const PAGE_SIZE = 10;

export default function ImportStatementDialog() {
  const { userId } = useAuth();
  return userId ? <StatementDialog key={userId} /> : null;
}

function StatementDialog() {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  // shortcut: recovery lasts while this account's dialog owner stays mounted; add lookup by key if reload recovery is needed.
  const [pending, setPending] = useState<PendingConfirmation>();
  const [resume, setResume] = useState<PendingConfirmation>();
  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (saving && !next) return;
      setOpen(next);
      setResume(next ? pending : undefined);
      setReviewing(Boolean(next && pending));
    }}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Upload aria-hidden="true" className="max-[359px]:hidden" />
          Import Statement
        </Button>
      </DialogTrigger>
      <DialogContent
        className="min-w-0 max-w-[52rem] p-4 sm:p-6"
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className="pr-12 text-left">
          <DialogTitle className="text-balance">Import Statement Preview</DialogTitle>
          <DialogDescription>Preview how PennyWise reads your statement. The statement file stays in this browser.</DialogDescription>
        </DialogHeader>
        {resume ? (
          <ConfirmStatement rows={resume.rows} currency={resume.currency} rowPages={resume.rowPages} saving={saving} setSaving={setSaving}
            onPending={setPending} resume={resume} onBack={() => { setResume(undefined); setReviewing(false); }} />
        ) : (
          <StatementUpload reviewing={reviewing} setReviewing={setReviewing} saving={saving} setSaving={setSaving} onPending={setPending} />
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={saving}>{reviewing ? "Close" : "Cancel"}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StatementUpload({ reviewing, setReviewing, saving, setSaving, onPending }: {
  reviewing: boolean; setReviewing: (reviewing: boolean) => void;
  saving: boolean; setSaving: (saving: boolean) => void; onPending: (pending?: PendingConfirmation) => void;
}) {
  const settings = useQuery({
    queryKey: ["userSettings"],
    queryFn: ({ signal }) => fetchJson<{ currency: string; statementImportEnabled: boolean; statementImportPaused: boolean } | null>("/api/user-settings", signal),
  });
  const fileId = useId();
  const hintId = useId();
  const readVersion = useRef(0);
  const activeRead = useRef<AbortController>(null);
  const passwordId = useId();
  const passwordInput = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<{ statement: Statement; name: string; version: number }>();
  const [loading, setLoading] = useState<"CSV" | "PDF">();
  const [locked, setLocked] = useState<{ file: File; message: string }>();
  const [error, setError] = useState("");

  useEffect(() => () => activeRead.current?.abort(), []);
  useEffect(() => { if (locked) passwordInput.current?.focus(); }, [locked]);

  async function loadFile(file: File, password?: string) {
    const version = ++readVersion.current;
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    setUpload(undefined);
    setLocked(undefined);
    setError("");
    const pdf = /\.pdf$/i.test(file.name);
    if (!pdf && !/\.csv$/i.test(file.name)) {
      setLoading(undefined);
      setError("Choose a PDF or a CSV file. Extract CSV files from archives first.");
      return;
    }
    setLoading(pdf ? "PDF" : "CSV");
    try {
      let statement: Statement;
      if (pdf) {
        const { readStatementPdf, StatementPasswordRequired } = await import("@/lib/statement-pdf");
        try {
          statement = await readStatementPdf(file, password, controller.signal);
        } catch (cause) {
          if (cause instanceof StatementPasswordRequired) {
            if (!controller.signal.aborted) setLocked({ file, message: cause.message });
            return;
          }
          throw cause;
        }
      } else {
        statement = await readStatementCsv(file);
      }
      if (!controller.signal.aborted) setUpload({ statement, name: file.name, version });
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error && cause.name === "Error"
          ? cause.message : "Could not read this file. Choose the statement again.");
      }
    } finally {
      if (!controller.signal.aborted) setLoading(undefined);
    }
  }

  if (settings.isPending) return <p role="status">Loading account currency…</p>;
  if (!settings.data) {
    if (settings.isError) return <QueryError message="Could not load account currency." retry={settings.refetch} />;
    return <Link href="/wizard" className="w-fit underline underline-offset-4">Set Up Account Currency</Link>;
  }

  const currency = settings.data.currency;
  return (
    <div className="min-w-0 space-y-5">
      <section hidden={reviewing} aria-label="Choose a statement" className="space-y-3 rounded-lg border bg-muted/30 p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-52 space-y-2">
            <Label htmlFor={fileId}>Statement file</Label>
            <Input
              id={fileId}
              name="statement"
              type="file"
              accept=".csv,text/csv,.pdf,application/pdf"
              autoComplete="off"
              className="h-11 cursor-pointer"
              aria-describedby={hintId}
              aria-invalid={error ? true : undefined}
              aria-errormessage={error ? `${fileId}-error` : undefined}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void loadFile(file);
              }}
            />
          </div>
          <Button variant="outline" onClick={() => {
            const version = ++readVersion.current;
            setError("");
            activeRead.current?.abort();
            setLocked(undefined);
            setLoading(undefined);
            const statement = parseStatementCsv([
              "Date,Description,Category,Debit,Credit,Currency",
              `2024-06-01,Salary,Salary,,50000,${currency}`,
              `2024-06-02,Café lunch,Dining,350,,${currency}`,
              `2024-06-02,Café lunch,Dining,350,,${currency}`,
              `2024-06-03,Savings transfer,,5000,,${currency}`,
            ].join("\n"));
            setUpload({ statement, name: "Sample statement", version });
          }}>
            Try Sample
          </Button>
        </div>
        <p id={hintId} className="text-sm text-muted-foreground">
          CSV up to 1&nbsp;MB or supported Axis Bank PDF up to 5&nbsp;MB, including password-protected PDFs.
          Save up to {MAX_IMPORT_ROWS} CSV rows or {MAX_PDF_IMPORT_ROWS.toLocaleString()} PDF rows per import. Account currency {currency}.
        </p>
        {settings.isRefetchError && (
          <QueryError message={`Could not refresh account currency. The preview is using your last known currency (${currency}).`} retry={settings.refetch} />
        )}
        {loading && <p role="status" className="text-sm">Reading {loading}…</p>}
        {locked && (
          <form className="space-y-2" onSubmit={(event) => {
            event.preventDefault();
            const input = passwordInput.current;
            if (!input?.value) return;
            const password = input.value;
            input.value = "";
            void loadFile(locked.file, password);
          }}>
            <p id={`${passwordId}-hint`} role="status" className="text-sm">{locked.message}</p>
            <Label htmlFor={passwordId}>PDF password</Label>
            <div className="flex flex-wrap gap-2">
              <Input ref={passwordInput} id={passwordId} type="password" autoComplete="off" required
                aria-describedby={`${passwordId}-hint`} className="min-w-0 flex-1 basis-40" />
              <Button type="submit" variant="outline">Unlock PDF</Button>
            </div>
          </form>
        )}
        {error && <p id={`${fileId}-error`} role="alert" className="text-sm font-medium text-destructive">{error}</p>}
        {upload && (
          <p role="status" className="text-sm [overflow-wrap:anywhere]">
            <span className="font-medium">{upload.name}</span>
            {" · "}{upload.statement.rows.length.toLocaleString()} rows loaded
          </p>
        )}
      </section>
      {upload && <StatementReview key={upload.version} statement={upload.statement}
        currency={currency} canReview={settings.data.statementImportEnabled} paused={settings.data.statementImportPaused}
        setReviewing={setReviewing} saving={saving} setSaving={setSaving} onPending={onPending} />}
    </div>
  );
}

const fields: { key: keyof Mapping; label: string }[] = [
  { key: "date", label: "Date column" },
  { key: "description", label: "Description column" },
  { key: "category", label: "Category column" },
  { key: "amount", label: "Raw amount column" },
  { key: "debit", label: "Debit / money out column" },
  { key: "credit", label: "Credit / money in column" },
  { key: "type", label: "Transaction type column" },
  { key: "currency", label: "Currency code column" },
];

function StatementReview({ statement, currency, canReview, paused, setReviewing, saving, setSaving, onPending }: {
  statement: Statement; currency: string; canReview: boolean; paused: boolean; setReviewing: (reviewing: boolean) => void;
  saving: boolean; setSaving: (saving: boolean) => void; onPending: (pending?: PendingConfirmation) => void;
}) {
  const [mapping, setMapping] = useState(() => suggestMapping(statement.headings));
  const [mode, setMode] = useState<"" | "signed" | "split" | "typed">(() => {
    const hasSplit = mapping.debit >= 0 || mapping.credit >= 0;
    if (hasSplit && mapping.amount >= 0) return "";
    if (hasSplit) return "split";
    if (mapping.amount < 0) return "";
    return mapping.type >= 0 ? "typed" : "signed";
  });
  const [direction, setDirection] = useState<"" | "positive-income" | "positive-expense">("");
  const [order, setOrder] = useState<"" | "dmy" | "mdy">("");
  const [format, setFormat] = useState<"" | "point" | "comma">("");
  const [fallbackCurrency, setFallbackCurrency] = useState("");
  const [requestedPage, setPage] = useState(0);
  const [review, setReview] = useState<{ rows: ImportRow[]; currency: string }>();
  const reviewTrigger = useRef<HTMLButtonElement>(null);

  const { dateOrder, inferredOrder, amountFormat, needsAmountChoice, statementCurrency, needsCurrency, mappingIssue } = useMemo(() => {
    const active = [
      mapping.date, mapping.description, mapping.category, mapping.currency,
      ...(mode === "split" ? [mapping.debit, mapping.credit] : [mapping.amount]),
      ...(mode === "typed" ? [mapping.type] : []),
    ].filter((column) => column >= 0);
    const mappingIssue = !mode || mapping.date < 0
      || (mode === "split" ? mapping.debit < 0 && mapping.credit < 0 : mapping.amount < 0)
      || (mode === "typed" && mapping.type < 0)
      ? "Choose an amount layout and map the date and amount fields it needs."
      : new Set(active).size !== active.length ? "Choose a different CSV column for each field." : "";

    const inferredOrder = inferDateOrder(statement.rows, mapping.date);
    const amountColumns = mode === "split" ? [mapping.debit, mapping.credit] : [mapping.amount];
    const needsAmountChoice = needsAmountFormat(statement.rows, amountColumns);
    return {
      inferredOrder,
      needsAmountChoice,
      dateOrder: order || (inferredOrder === "either" ? "dmy" : inferredOrder),
      amountFormat: format || (needsAmountChoice ? "" : "point"),
      needsCurrency: statement.rows.some((row) => !row[mapping.currency]?.trim()),
      statementCurrency: inferCurrency(statement.rows, mapping.currency),
      mappingIssue,
    } as const;
  }, [statement, mapping, mode, order, format]);

  const preview = useMemo(() => {
    if (mappingIssue || !mode || !dateOrder || !amountFormat || (mode === "signed" && !direction)
      || (needsCurrency && !fallbackCurrency)) return null;
    return previewStatement(statement, mapping, {
      mode, order: dateOrder, format: amountFormat, direction: direction || "positive-income",
      accountCurrency: currency, statementCurrency: fallbackCurrency,
    });
  }, [statement, mapping, mappingIssue, mode, dateOrder, amountFormat, direction, needsCurrency, fallbackCurrency, currency]);

  if (review) {
    return <ConfirmStatement rows={review.rows} currency={review.currency} rowPages={statement.rowPages} saving={saving} setSaving={setSaving} onPending={onPending}
      onBack={() => {
        setReview(undefined);
        setReviewing(false);
        requestAnimationFrame(() => reviewTrigger.current?.focus());
      }} />;
  }

  const pdf = Boolean(statement.rowPages);
  const overlong = preview?.rows.find((row) => [row.description, row.category].some((text) => text.length > MAX_IMPORT_DESCRIPTION));
  const reviewIssue = !preview ? ""
    : !pdf && preview.rows.length > MAX_IMPORT_ROWS ? `Split the CSV into files of up to ${MAX_IMPORT_ROWS} rows to save them.`
    : preview.validCount !== preview.rows.length ? "Resolve the row issues before reviewing what to save."
    : overlong ? `Shorten the description or category on ${statementLocation(overlong.line, statement.rowPages)} to ${MAX_IMPORT_DESCRIPTION} characters or fewer.`
    : "";

  return (
    <>
      {!pdf && <fieldset className="min-w-0 space-y-3">
        <legend className="text-balance text-base font-semibold">Column Mapping</legend>
        <p className="text-sm text-muted-foreground">Review the suggested columns. Use raw amounts from the CSV.</p>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <StatementChoice label="Amount layout" value={mode} onChange={(value) => {
            setMode(value);
            setDirection("");
            setFormat("");
            setPage(0);
          }}>
            <option value="">Choose a layout</option>
            <option value="signed">One signed amount</option>
            <option value="split">Separate debit and credit</option>
            <option value="typed">Amount and transaction type</option>
          </StatementChoice>
          {fields.filter(({ key }) => {
            if (key === "amount") return mode === "signed" || mode === "typed";
            if (key === "debit" || key === "credit") return mode === "split";
            if (key === "type") return mode === "typed";
            return true;
          }).map(({ key, label }) => (
            <StatementChoice key={key} label={label} value={String(mapping[key])} onChange={(value) => {
              setMapping((previous) => ({ ...previous, [key]: Number(value) }));
              if (key === "date") setOrder("");
              if (key === "amount" || key === "debit" || key === "credit") {
                setFormat("");
                setDirection("");
              }
              if (key === "currency") setFallbackCurrency("");
              setPage(0);
            }}>
              <option value="-1">{key === "date" || key === "amount" || key === "type" ? "Choose a column" : "No column"}</option>
              {statement.headings.map((heading, index) => (
                <option key={index} value={index} disabled={
                  (key === "amount" || key === "debit" || key === "credit")
                  && heading.toLowerCase().replace(/[^a-z]/g, "") === "formattedamount"
                }>
                  {heading || "Unnamed column"} ({index + 1})
                </option>
              ))}
            </StatementChoice>
          ))}
        </div>
      </fieldset>}
      {!pdf && <fieldset className="min-w-0 space-y-3">
        <legend className="text-balance text-base font-semibold">Statement Formats</legend>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <StatementChoice label="Date order" value={order} onChange={(value) => { setOrder(value); setPage(0); }}>
            <option value="">{{
              "": "Choose a date order",
              either: "Automatic from dates",
              dmy: "Automatic · Day first",
              mdy: "Automatic · Month first",
            }[inferredOrder]}</option>
            <option value="dmy">Day / month / year</option>
            <option value="mdy">Month / day / year</option>
          </StatementChoice>
          <StatementChoice label="Decimal separator" value={format} onChange={(value) => { setFormat(value); setPage(0); }}>
            <option value="">{needsAmountChoice ? "Choose a decimal separator" : "Automatic · Decimal point"}</option>
            <option value="point">Point (1,234.56)</option>
            <option value="comma">Comma (1.234,56)</option>
          </StatementChoice>
          {mode === "signed" && (
            <StatementChoice label="Positive amounts mean" value={direction} onChange={(value) => { setDirection(value); setPage(0); }}>
              <option value="">Choose an amount direction</option>
              <option value="positive-income">Money in</option>
              <option value="positive-expense">Money out</option>
            </StatementChoice>
          )}
          {needsCurrency && (
            <StatementChoice label="Currency for rows without a code" value={fallbackCurrency} onChange={(value) => {
              setFallbackCurrency(value);
              setPage(0);
            }}>
              <option value="">Choose the statement currency</option>
              {Currencies.map(({ value }) => <option key={value} value={value}>{value}</option>)}
            </StatementChoice>
          )}
        </div>
        {!needsCurrency && statementCurrency && <p className="text-sm text-muted-foreground">Statement currency {statementCurrency}</p>}
      </fieldset>}
      {!preview ? (
        <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">
          {mappingIssue || "Complete the statement formats above to see parsed transactions and totals."}
        </p>
      ) : (
        <>
          <PreviewRows preview={preview} currency={currency} page={requestedPage} setPage={setPage} rowPages={statement.rowPages} />
          {paused ? <p role="status" className="text-sm text-muted-foreground">{importPausedMessage}</p> :
            !canReview ? <p className="text-sm text-muted-foreground">Saving statements is available to pilot accounts.</p> :
            reviewIssue ? <p role="status" className="text-sm text-muted-foreground">{reviewIssue}</p> : (
            <Button ref={reviewTrigger} onClick={() => {
              const rows = preview.rows.flatMap(({ line, date, type, amount, description, category }) =>
                date && type && amount ? [{ line, date, type, amount: currency === "JPY" ? amount.split(".")[0] : amount, description, category }] : [],
              );
              setReview({ rows, currency });
              setReviewing(true);
            }}>Review Transactions</Button>
          )}
        </>
      )}
    </>
  );
}

function PreviewRows({ preview, currency, page, setPage, rowPages }: {
  preview: ReturnType<typeof previewStatement>;
  currency: string;
  page: number;
  setPage: (page: number) => void;
  rowPages?: number[];
}) {
  const { rows, totals, validCount } = preview;
  const format = statementAmountFormatter(currency);
  const first = page * PAGE_SIZE;
  const last = Math.min(first + PAGE_SIZE, rows.length);
  const invalidCount = rows.length - validCount;

  return (
    <section aria-label="Statement preview" className="min-w-0 space-y-3">
      <h2 className="text-balance text-base font-semibold">Statement Preview</h2>
      <p role="status" className="text-sm text-muted-foreground">
        {validCount.toLocaleString()} valid · {invalidCount.toLocaleString()} with issues
        {invalidCount > 0 && ". Totals include valid rows only."}
      </p>
      <dl className="grid gap-2 rounded-lg border bg-muted/30 p-3 sm:grid-cols-3 sm:gap-4 sm:p-4">
        {([
          ["Income", totals.income],
          ["Spending", totals.expense],
          ["Net change", totals.income - totals.expense],
        ] as const).map(([label, cents]) => (
          <div key={label} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 sm:block">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="currency font-semibold [overflow-wrap:anywhere]">{format(minorUnitsText(cents))}</dd>
          </div>
        ))}
      </dl>
      <div className="min-w-0 rounded-lg border">
        <Table aria-label="Parsed statement rows" role="table" className="block table-fixed sm:table">
          <TableHeader role="rowgroup" className="sr-only bg-muted/50 sm:not-sr-only">
            <TableRow role="row">
              <TableHead scope="col" className="w-16 px-2">{rowPages ? "PDF Page" : "CSV Line"}</TableHead>
              <TableHead scope="col" className="w-28 px-2">Date</TableHead>
              <TableHead scope="col" className="px-2">Description</TableHead>
              <TableHead scope="col" className="w-1/5 px-2">Category</TableHead>
              <TableHead scope="col" className="w-20 px-2">Type</TableHead>
              <TableHead scope="col" className="w-[24%] px-2 text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody role="rowgroup" className="block sm:table-row-group">
            {rows.slice(first, last).map((row) => (
              <Fragment key={row.line}>
                <TableRow role="row" className="grid grid-cols-2 gap-2 px-3 py-2 sm:table-row">
                  <PreviewCell label={rowPages ? "PDF Page" : "CSV Line"}>{rowPages ? rowPages[row.line - 2] : row.line}</PreviewCell>
                  <PreviewCell label="Date">{row.date ? <time dateTime={row.date}>{row.date}</time> : row.sourceDate || "—"}</PreviewCell>
                  <PreviewCell label="Description">{row.description || "—"}</PreviewCell>
                  <PreviewCell label="Category">{row.category || "—"}</PreviewCell>
                  <PreviewCell label="Type">{row.type ? <Badge variant={row.type} className="capitalize">{row.type}</Badge> : "—"}</PreviewCell>
                  <PreviewCell label="Amount" className="currency sm:text-right">
                    {row.amount ? format(row.amount) : [row.sourceAmount, row.sourceAmount && row.currency].filter(Boolean).join(" ") || "—"}
                  </PreviewCell>
                </TableRow>
                {row.errors.length > 0 && (
                  <TableRow role="row" className="block bg-muted/30 sm:table-row">
                    <TableCell role="cell" colSpan={6} className="block px-3 py-2 text-sm text-destructive sm:table-cell">
                      {statementLocation(row.line, rowPages)}. {row.errors.join(" ")}
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </div>
      {rows.length > PAGE_SIZE && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-sm tabular-nums text-muted-foreground">
            Showing {(first + 1).toLocaleString()}–{last.toLocaleString()} of {rows.length.toLocaleString()}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={first === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button size="sm" variant="outline" disabled={last === rows.length} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      )}
    </section>
  );
}

function PreviewCell({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <TableCell role="cell" className={`min-w-0 p-0 align-top [overflow-wrap:anywhere] sm:px-2 sm:py-2 ${className}`}>
      <span aria-hidden="true" className="block font-sans text-xs text-muted-foreground sm:hidden">{label}</span>
      {children}
    </TableCell>
  );
}
