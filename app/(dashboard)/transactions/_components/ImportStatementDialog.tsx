"use client";

import { Fragment, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Upload } from "lucide-react";
import QueryError from "@/components/QueryError";
import { Button } from "@/components/ui/button";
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
import { GetFormatterForCurrency } from "@/lib/helpers";
import { fetchJson } from "@/lib/queries";
import {
  inferCurrency,
  inferDateOrder,
  minorUnitsText,
  needsAmountFormat,
  parseStatementCsv,
  previewStatement,
  readStatementCsv,
  suggestMapping,
  type Mapping,
  type Statement,
} from "@/lib/statement-import";

const PAGE_SIZE = 10;

export default function ImportStatementDialog() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm">
          <Upload aria-hidden="true" />
          Import CSV
        </Button>
      </DialogTrigger>
      <DialogContent
        className="min-w-0 max-w-[52rem] p-4 sm:p-6"
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className="pr-12 text-left">
          <DialogTitle className="text-balance">Import CSV Preview</DialogTitle>
          <DialogDescription>Review how PennyWise reads your statement. Files stay in this browser and no transactions are saved.</DialogDescription>
        </DialogHeader>
        <StatementUpload />
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StatementUpload() {
  const settings = useQuery({
    queryKey: ["userSettings"],
    queryFn: ({ signal }) => fetchJson<{ currency: string } | null>("/api/user-settings", signal),
  });
  const fileId = useId();
  const hintId = useId();
  const readVersion = useRef(0);
  const [upload, setUpload] = useState<{ statement: Statement; name: string; version: number }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function loadFile(file: File) {
    const version = ++readVersion.current;
    setUpload(undefined);
    setLoading(true);
    setError("");
    try {
      const statement = await readStatementCsv(file);
      if (version === readVersion.current) setUpload({ statement, name: file.name, version });
    } catch (cause) {
      if (version === readVersion.current) {
        setError(cause instanceof Error && cause.name === "Error"
          ? cause.message : "Could not read this file. Choose the CSV again.");
      }
    } finally {
      if (version === readVersion.current) setLoading(false);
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
      <section aria-label="Statement file" className="space-y-3 rounded-lg border bg-muted/30 p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-52 space-y-2">
            <Label htmlFor={fileId}>Statement CSV</Label>
            <Input
              id={fileId}
              name="statement"
              type="file"
              accept=".csv,text/csv"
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
            setLoading(false);
            const statement = parseStatementCsv([
              "Date,Description,Category,Debit,Credit,Currency",
              `2024-06-01,Salary,Salary,,50000,${currency}`,
              `2024-06-02,Café lunch,Dining,250,,${currency}`,
              `2024-06-03,Market,Groceries,450,,${currency}`,
            ].join("\n"));
            setUpload({ statement, name: "Sample statement", version });
          }}>
            Try Sample
          </Button>
        </div>
        <p id={hintId} className="text-sm text-muted-foreground">
          Comma-separated UTF-8 with headers. Up to 1&nbsp;MB and 1,000 transactions. Account currency {currency}.
        </p>
        {settings.isRefetchError && (
          <QueryError message={`Could not refresh account currency. The preview is using your last known currency (${currency}).`} retry={settings.refetch} />
        )}
        {loading && <p role="status" className="text-sm">Reading CSV…</p>}
        {error && <p id={`${fileId}-error`} role="alert" className="text-sm font-medium text-destructive">{error}</p>}
        {upload && (
          <p role="status" className="text-sm [overflow-wrap:anywhere]">
            <span className="font-medium">{upload.name}</span>
            {" · "}{upload.statement.rows.length.toLocaleString()} rows loaded
          </p>
        )}
      </section>
      {upload && <StatementReview key={`${upload.version}-${currency}`} statement={upload.statement} currency={currency} />}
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

function StatementReview({ statement, currency }: { statement: Statement; currency: string }) {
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

  return (
    <>
      <fieldset className="min-w-0 space-y-3">
        <legend className="text-balance text-base font-semibold">Column Mapping</legend>
        <p className="text-sm text-muted-foreground">Review the suggested columns. Use raw amounts from the CSV.</p>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Choice label="Amount layout" value={mode} onChange={(value) => {
            setMode(value);
            setDirection("");
            setFormat("");
            setPage(0);
          }}>
            <option value="">Choose a layout</option>
            <option value="signed">One signed amount</option>
            <option value="split">Separate debit and credit</option>
            <option value="typed">Amount and transaction type</option>
          </Choice>
          {fields.filter(({ key }) => {
            if (key === "amount") return mode === "signed" || mode === "typed";
            if (key === "debit" || key === "credit") return mode === "split";
            if (key === "type") return mode === "typed";
            return true;
          }).map(({ key, label }) => (
            <Choice key={key} label={label} value={String(mapping[key])} onChange={(value) => {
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
            </Choice>
          ))}
        </div>
      </fieldset>
      <fieldset className="min-w-0 space-y-3">
        <legend className="text-balance text-base font-semibold">Statement Formats</legend>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <Choice label="Date order" value={order} onChange={(value) => { setOrder(value); setPage(0); }}>
            <option value="">{{
              "": "Choose a date order",
              either: "Automatic from dates",
              dmy: "Automatic · Day first",
              mdy: "Automatic · Month first",
            }[inferredOrder]}</option>
            <option value="dmy">Day / month / year</option>
            <option value="mdy">Month / day / year</option>
          </Choice>
          <Choice label="Decimal separator" value={format} onChange={(value) => { setFormat(value); setPage(0); }}>
            <option value="">{needsAmountChoice ? "Choose a decimal separator" : "Automatic · Decimal point"}</option>
            <option value="point">Point (1,234.56)</option>
            <option value="comma">Comma (1.234,56)</option>
          </Choice>
          {mode === "signed" && (
            <Choice label="Positive amounts mean" value={direction} onChange={(value) => { setDirection(value); setPage(0); }}>
              <option value="">Choose an amount direction</option>
              <option value="positive-income">Money in</option>
              <option value="positive-expense">Money out</option>
            </Choice>
          )}
          {needsCurrency && (
            <Choice label="Currency for rows without a code" value={fallbackCurrency} onChange={(value) => {
              setFallbackCurrency(value);
              setPage(0);
            }}>
              <option value="">Choose the statement currency</option>
              {Currencies.map(({ value }) => <option key={value} value={value}>{value}</option>)}
            </Choice>
          )}
        </div>
        {!needsCurrency && statementCurrency && <p className="text-sm text-muted-foreground">Statement currency {statementCurrency}</p>}
      </fieldset>
      {!preview ? (
        <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">
          {mappingIssue || "Complete the statement formats above to see parsed transactions and totals."}
        </p>
      ) : (
        <PreviewRows preview={preview} currency={currency} page={requestedPage} setPage={setPage} />
      )}
    </>
  );
}

function Choice<T extends string>({ label, value, onChange, children }: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id} className="leading-snug">{label}</Label>
      <select
        id={id}
        name={label.toLowerCase().replace(/[^a-z]+/g, "-")}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value as T)}
        className="h-11 w-full min-w-0 cursor-pointer rounded-md border border-input bg-background px-2 text-base text-foreground hover:border-muted-foreground focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
      >
        {children}
      </select>
    </div>
  );
}

function PreviewRows({ preview, currency, page, setPage }: {
  preview: ReturnType<typeof previewStatement>;
  currency: string;
  page: number;
  setPage: (page: number) => void;
}) {
  const { rows, totals, validCount } = preview;
  const { locale } = GetFormatterForCurrency(currency);
  const formatter = new Intl.NumberFormat(locale, { style: "currency", currency });
  function format(amount: `${number}`) {
    const [whole, fraction] = amount.split(".");
    // Format the integer separately so large totals keep every cent across browsers.
    const integer = whole === "-0" ? -0 : BigInt(whole);
    return formatter.formatToParts(integer).map((part) => part.type === "fraction" ? fraction : part.value).join("");
  }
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
              <TableHead scope="col" className="w-16 px-2">CSV Line</TableHead>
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
                  <PreviewCell label="CSV Line">{row.line}</PreviewCell>
                  <PreviewCell label="Date">{row.date ? <time dateTime={row.date}>{row.date}</time> : row.sourceDate || "—"}</PreviewCell>
                  <PreviewCell label="Description">{row.description || "—"}</PreviewCell>
                  <PreviewCell label="Category">{row.category || "—"}</PreviewCell>
                  <PreviewCell label="Type"><span className="capitalize">{row.type || "—"}</span></PreviewCell>
                  <PreviewCell label="Amount" className="currency sm:text-right">
                    {row.amount ? format(row.amount) : [row.sourceAmount, row.sourceAmount && row.currency].filter(Boolean).join(" ") || "—"}
                  </PreviewCell>
                </TableRow>
                {row.errors.length > 0 && (
                  <TableRow role="row" className="block bg-muted/30 sm:table-row">
                    <TableCell role="cell" colSpan={6} className="block px-3 py-2 text-sm text-destructive sm:table-cell">
                      CSV line {row.line}. {row.errors.join(" ")}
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
