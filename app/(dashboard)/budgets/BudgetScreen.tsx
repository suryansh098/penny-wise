"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import QueryError from "@/components/QueryError";
import type { BudgetSummary } from "@/lib/budgets";
import { budgetMonthRange, calendarDate, shiftBudgetMonth } from "@/lib/dates";
import { GetFormatterForCurrency, statementAmountFormatter } from "@/lib/helpers";
import { fetchJson, HttpError, invalidateFinancialQueries } from "@/lib/queries";
import { BudgetMonthSchema } from "@/schema/budget";
import { copyBudgetLimits, removeBudgetLimit, saveBudgetLimit } from "./actions";

const monthHref = (month: string) => `/budgets?month=${month}`;
const monthLabel = (month: string) => new Intl.DateTimeFormat("en", {
  month: "long", year: "numeric", timeZone: "UTC",
}).format(budgetMonthRange(month).gte);

function useBudgetSummary(month?: string) {
  return useQuery({
    queryKey: ["budgets", month],
    queryFn: ({ signal }) => fetchJson<BudgetSummary | null>(`/api/budgets?month=${month}`, signal),
    enabled: Boolean(month),
    retry: (count, error) => !(error instanceof HttpError && error.status < 500) && count < 1,
  });
}

export default function BudgetScreen({ month, invalid }: { month?: string; invalid: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!month && !invalid) router.replace(monthHref(calendarDate(new Date()).slice(0, 7)), { scroll: false });
  }, [invalid, month, router]);
  const budget = useBudgetSummary(month);

  return (
    <div className="workspace-container space-y-5 py-8 sm:py-10">
      <h1 className="page-heading">Budgets</h1>
      {month && <MonthPicker key={month} month={month} />}
      {invalid ? (
        <div className="space-y-3" role="alert">
          <p>Choose a valid budget month.</p>
          <Button asChild variant="outline"><Link href="/budgets">Open Current Month</Link></Button>
        </div>
      ) : budget.isError ? (
        budget.error instanceof HttpError && budget.error.status === 401 ?
          <Button asChild><Link href="/sign-in">Sign In Again</Link></Button> :
          <QueryError message="Could not load budgets." retry={budget.refetch} />
      ) : budget.isPending ? (
        <div role="status" className="space-y-3">
          <span className="sr-only">Loading budgets…</span>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : budget.data ? (
        <BudgetRows key={budget.data.month} summary={budget.data} />
      ) : (
        <div className="space-y-3">
          <p>Set up your account currency to start budgeting.</p>
          <Button asChild><Link href="/wizard">Set Up Currency</Link></Button>
        </div>
      )}
    </div>
  );
}

function MonthPicker({ month }: { month: string }) {
  const router = useRouter();
  const previous = shiftBudgetMonth(month, -1);
  const next = shiftBudgetMonth(month, 1);
  const navigate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const date = BudgetMonthSchema.safeParse(new FormData(event.currentTarget).get("month"));
    if (date.success) router.push(monthHref(date.data), { scroll: false });
  };
  return (
    <section className="space-y-2" aria-label="Budget period">
      <h2 className="section-heading">{monthLabel(month)}</h2>
      <div className="flex flex-wrap items-end gap-2">
        <Button asChild={Boolean(previous)} disabled={!previous} variant="outline" size="icon" className="size-11" aria-label="Previous month">
          {previous ? <Link href={monthHref(previous)} scroll={false}><ChevronLeft aria-hidden="true" /></Link> : <ChevronLeft aria-hidden="true" />}
        </Button>
        <form className="flex items-end gap-2" onSubmit={navigate}>
          <div className="space-y-1">
            <Label htmlFor="budget-month">Month</Label>
            <Input id="budget-month" name="month" type="month" min="1000-01" max="9999-12" pattern="[1-9][0-9]{3}-(0[1-9]|1[0-2])"
              placeholder="YYYY-MM" autoComplete="off" defaultValue={month} className="h-11 min-w-0 text-base" required />
          </div>
          <Button type="submit" variant="outline" className="h-11">Go</Button>
        </form>
        <Button asChild={Boolean(next)} disabled={!next} variant="outline" size="icon" className="size-11" aria-label="Next month">
          {next ? <Link href={monthHref(next)} scroll={false}><ChevronRight aria-hidden="true" /></Link> : <ChevronRight aria-hidden="true" />}
        </Button>
      </div>
    </section>
  );
}

type CategoryBudget = BudgetSummary["categories"][number];

function purchaseHref(month: string, categoryId?: string) {
  const { from, to } = budgetMonthRange(month);
  return `/transactions?${new URLSearchParams({
    from, to, budgetMonth: month, ...(categoryId ? { categoryId } : { uncategorized: "1" }),
  })}`;
}

function BudgetRows({ summary }: { summary: BudgetSummary }) {
  const { month, categories, currency, totalSpent, unresolved } = summary;
  const format = statementAmountFormatter(currency);
  const active = categories.filter(({ archived }) => !archived);
  const archived = categories.filter(({ archived }) => archived);
  const next = shiftBudgetMonth(month, 1);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-medium tabular-nums">{format(totalSpent)} spent this month</p>
        {next && <CopyLimits summary={summary} next={next} />}
      </div>
      <section aria-labelledby="expense-limits" className="space-y-2">
        <h2 id="expense-limits" className="section-heading">Expense Categories</h2>
        {active.length ? <ul className="grid gap-3">
          {active.map((category) => <BudgetRow key={category.id} category={category} summary={summary} />)}
        </ul> : <div className="space-y-3 rounded-lg border p-4">
          <p>Create an expense category to set your first limit.</p>
          <Button asChild variant="outline"><Link href="/manage">Manage Categories</Link></Button>
        </div>}
      </section>
      {archived.length > 0 && <section aria-labelledby="archived-limits" className="space-y-2">
        <h2 id="archived-limits" className="section-heading">Archived Categories</h2>
        <ul className="grid gap-3">
          {archived.map((category) => <BudgetRow key={category.id} category={category} summary={summary} />)}
        </ul>
      </section>}
      {unresolved.count > 0 && <section className="space-y-2 rounded-lg border p-4" aria-labelledby="unresolved-limits">
        <h2 id="unresolved-limits" className="section-heading">Needs Category Review</h2>
        <p className="text-sm text-muted-foreground tabular-nums">
          {format(unresolved.spent)} across {unresolved.count} {unresolved.count === 1 ? "expense" : "expenses"} without a confirmed category.
        </p>
        <Button asChild variant="outline" className="min-h-11"><Link href={purchaseHref(month)}>Review Transactions</Link></Button>
      </section>}
    </>
  );
}

function BudgetRow({ category, summary }: { category: CategoryBudget; summary: BudgetSummary }) {
  const { id, icon, name, archived, spent, limit, remaining } = category;
  const format = statementAmountFormatter(summary.currency);
  const over = remaining?.startsWith("-");
  const status = remaining === null ? "No limit" : over ? `${format(remaining.slice(1) as `${number}`)} over`
    : remaining === "0.00" ? "At limit" : `${format(remaining)} left`;
  const ratio = limit ? Math.min(100, Number(spent) / Number(limit) * 100) : 0;
  const title = useRef<HTMLHeadingElement>(null);
  return (
    <li className="grid min-w-0 gap-3 rounded-lg border bg-card p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto] lg:items-center">
      <h3 ref={title} tabIndex={-1} className="flex min-w-0 flex-wrap items-center gap-2 font-semibold outline-offset-4">
        <span aria-hidden="true">{icon}</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
        {archived && <Badge variant="secondary">Archived</Badge>}
      </h3>
      <div className="min-w-0 space-y-2 text-sm tabular-nums">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className="[overflow-wrap:anywhere]">{format(spent)} spent{limit ? ` of ${format(limit)}` : ""}</span>
          <span className={over ? "font-semibold text-destructive" : "font-medium"}>{status}</span>
        </div>
        {limit && <Progress value={ratio} aria-label={`${name} budget progress`} aria-valuetext={`${format(spent)} of ${format(limit)}. ${status}.`}
          className="h-2" indicator={over ? "bg-destructive" : undefined} />}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" className="min-h-11"><Link href={purchaseHref(summary.month, id)} aria-label={`View Purchases for ${name}`}>View Purchases</Link></Button>
        {!archived && <LimitDialog key={summary.month} category={category} summary={summary} />}
        {category.revision && <RemoveLimit category={category} month={summary.month} focusAfterRemove={() => title.current?.focus()} />}
      </div>
    </li>
  );
}

function LimitDialog({ category, summary }: { category: CategoryBudget; summary: BudgetSummary }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const dialogTitle = useRef<HTMLHeadingElement>(null);
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [initial, setInitial] = useState({ amount: "", revision: null as string | null, currency: summary.currency });
  const dirty = open && amount !== initial.amount;
  const mutation = useMutation({
    mutationFn: () => {
      const locale = GetFormatterForCurrency(initial.currency).locale;
      const decimal = new Intl.NumberFormat(locale).formatToParts(1.1).find(({ type }) => type === "decimal")?.value;
      const normalized = decimal && decimal !== "." && !amount.includes(".") ? amount.replace(decimal, ".") : amount;
      return saveBudgetLimit({ month: summary.month, categoryId: category.id, amount: normalized,
        currency: initial.currency, expectedRevision: initial.revision });
    },
    onSuccess: async (result) => {
      if ("error" in result) {
        if (result.code === "conflict" || result.code === "retry") await invalidateFinancialQueries(client);
        return;
      }
      setOpen(false);
      toast.success("Limit saved");
      await invalidateFinancialQueries(client);
    },
    onError: () => invalidateFinancialQueries(client),
  });
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const result = mutation.data && "error" in mutation.data ? mutation.data : undefined;
  useEffect(() => {
    if (result?.field && !mutation.isPending) input.current?.focus();
  }, [mutation.isPending, result]);
  const stale = mutation.isError || result?.code === "retry" || result?.code === "conflict";
  const label = category.limit ? "Edit Limit" : "Set Limit";
  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (mutation.isPending || (!next && dirty && !window.confirm("Discard changes to this limit?"))) return;
      if (next) {
        const value = category.limit ? (summary.currency === "JPY" ? category.limit.split(".")[0] : category.limit) : "";
        setInitial({ amount: value, revision: category.revision, currency: summary.currency });
        setAmount(value);
        mutation.reset();
      }
      setOpen(next);
    }}>
      <DialogTrigger asChild><Button variant="outline" className="min-h-11" aria-label={`${label} for ${category.name}`}>{label}</Button></DialogTrigger>
      <DialogContent onOpenAutoFocus={(event) => {
        if (window.matchMedia("(pointer: coarse)").matches) {
          event.preventDefault();
          dialogTitle.current?.focus();
        }
      }}>
        <DialogHeader>
          <DialogTitle ref={dialogTitle} tabIndex={-1} className="[overflow-wrap:anywhere]">{label} for {category.name}</DialogTitle>
          <DialogDescription>{monthLabel(summary.month)}. {!summary.currencyLocked && "Saving your first limit locks your account currency."}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!mutation.isPending && !stale) mutation.mutate(); }}>
          <div className="space-y-2">
            <Label htmlFor={id}>Monthly Limit ({initial.currency})</Label>
            <Input ref={input} id={id} name="amount" type="text" inputMode={initial.currency === "JPY" ? "numeric" : "decimal"}
              value={amount} onChange={(event) => { setAmount(event.target.value); if (result?.field) mutation.reset(); }}
              autoComplete="off" maxLength={32} disabled={mutation.isPending} placeholder={initial.currency === "JPY" ? "500…" : "500.00…"}
              aria-invalid={Boolean(result?.field)} aria-describedby={result?.field ? `${id}-error` : undefined} className="h-11 text-base" />
            {(result || mutation.isError) && <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
              {result?.error ?? "Could not verify the change."} {stale && "Reopen this form to review the latest limit."}
            </p>}
          </div>
          <DialogFooter>
            <Button type="submit" className="min-h-11" disabled={mutation.isPending || stale} aria-busy={mutation.isPending}>
              {mutation.isPending ? "Saving…" : "Save Limit"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveLimit({ category, month, focusAfterRemove }: {
  category: CategoryBudget; month: string; focusAfterRemove: () => void;
}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState(category.revision);
  const remove = useMutation({
    mutationFn: () => removeBudgetLimit({ month, categoryId: category.id, expectedRevision: revision }),
    onSuccess: async (result) => {
      if ("error" in result) {
        await invalidateFinancialQueries(client);
        return;
      }
      setOpen(false);
      toast.success("Limit removed");
      await invalidateFinancialQueries(client);
      requestAnimationFrame(focusAfterRemove);
    },
    onError: () => invalidateFinancialQueries(client),
  });
  const failure = remove.data && "error" in remove.data ? remove.data.error : undefined;
  return (
    <AlertDialog open={open} onOpenChange={(next) => {
      if (remove.isPending) return;
      if (next) { setRevision(category.revision); remove.reset(); }
      setOpen(next);
    }}>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" className="min-h-11" aria-label={`Remove Limit for ${category.name}`}>Remove Limit</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove the limit for {category.name}?</AlertDialogTitle>
          <AlertDialogDescription>Remove this limit for {monthLabel(month)}. Your purchases remain in Transactions.</AlertDialogDescription>
        </AlertDialogHeader>
        {(failure || remove.isError) && <p role="alert" className="text-sm text-destructive">{failure ?? "Could not verify the change."} Reopen to check the latest limit.</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
          <Button variant="destructive" onClick={() => remove.mutate()} disabled={remove.isPending || Boolean(failure) || remove.isError}>
            {remove.isPending ? "Removing…" : "Remove Limit"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function CopyLimits({ summary, next }: { summary: BudgetSummary; next: string }) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const destination = useBudgetSummary(open ? next : undefined);
  const [preview, setPreview] = useState<{ eligible: CategoryBudget[]; skipped: number }>();
  useEffect(() => {
    if (!open || preview || !destination.data || destination.isFetching) return;
    const targetLimits = new Set(destination.data.categories.filter(({ limit }) => limit !== null).map(({ id }) => id));
    const source = summary.categories.filter(({ revision }) => revision !== null);
    const eligible = source.filter(({ archived, id }) => !archived && !targetLimits.has(id));
    setPreview({ eligible, skipped: source.length - eligible.length });
  }, [open, preview, destination.data, destination.isFetching, summary.categories]);

  const copy = useMutation({
    mutationFn: () => copyBudgetLimits({ month: summary.month,
      sources: preview?.eligible.map(({ id, revision }) => ({ categoryId: id, revision })) ?? [] }),
    onSuccess: async (result) => {
      if (!("error" in result)) {
        setOpen(false);
        const count = result.inserted ?? 0;
        toast.success(count ? `Copied ${count} ${count === 1 ? "limit" : "limits"}` : "No limits copied",
          { description: result.skipped ? `${result.skipped} skipped because eligibility changed.` : undefined });
      }
      await invalidateFinancialQueries(client);
    },
    onError: () => invalidateFinancialQueries(client),
  });
  const failure = copy.data && "error" in copy.data ? copy.data.error : undefined;
  const format = statementAmountFormatter(summary.currency);
  return (
    <AlertDialog open={open} onOpenChange={(show) => {
      if (copy.isPending) return;
      if (show) {
        copy.reset();
        setPreview(undefined);
      }
      setOpen(show);
    }}>
      <AlertDialogTrigger asChild><Button variant="outline" className="min-h-11">Copy to Next Month</Button></AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Copy Limits to {monthLabel(next)}</AlertDialogTitle>
          <AlertDialogDescription>
            Copy from {monthLabel(summary.month)}. Existing destination limits and archived categories are skipped.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {preview ? <>
          <p className="text-sm">{preview.eligible.length ? `${preview.eligible.length} to copy.` : "No eligible limits to copy."} {preview.skipped} skipped.</p>
          {preview.eligible.length > 0 && <ul className="max-h-48 space-y-1 overflow-y-auto overscroll-contain text-sm">
            {preview.eligible.map(({ id, name, limit }) => <li key={id} className="break-words">{name} · {limit && format(limit)}</li>)}
          </ul>}
        </> : destination.isError ? <QueryError message="Could not check next month." retry={destination.refetch} />
          : <p role="status">Checking next month…</p>}
        {(failure || copy.isError) && <p role="alert" className="text-sm text-destructive">{failure ?? "Could not verify the copy."} Reopen to review the updated limits.</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={copy.isPending}>Cancel</AlertDialogCancel>
          <Button onClick={() => copy.mutate()} disabled={!preview?.eligible.length || copy.isPending || Boolean(failure) || copy.isError}>
            {copy.isPending ? "Copying…" : "Copy Limits"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
