import { currentUser } from "@clerk/nextjs/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import prisma from "@/lib/prisma";
import { BudgetMonthSchema } from "@/schema/budget";
import { expenseScope, transactionRange } from "@/schema/transaction-scope";
import TransactionRange from "./_components/TransactionRange";
import TransactionTable from "./_components/TransactionTable";

export default async function TransactionsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = new URLSearchParams();
  for (const [key, values] of Object.entries(await searchParams)) {
    for (const value of Array.isArray(values) ? values : values === undefined ? [] : [values]) params.append(key, value);
  }
  const scope = expenseScope(params);
  const from = params.get("from");
  const to = params.get("to");
  const budgetMonth = BudgetMonthSchema.safeParse(params.get("budgetMonth"));
  let label: string | undefined;
  if (scope && from && to && transactionRange(params).success) {
    const user = await currentUser();
    if (!user) redirect("/sign-in");
    if (scope.categoryId) {
      const category = await prisma.category.findUnique({
        where: { id: scope.categoryId, userId: user.id, type: "expense" },
        select: { name: true, archivedAt: true },
      });
      if (category) label = category.archivedAt ? `${category.name} (archived)` : category.name;
    } else {
      label = "Needs Category Review";
    }
  }

  return (
    <div className="workspace-container space-y-4 py-8 sm:py-10">
      <h1 className="page-heading">Transactions</h1>
      {scope === undefined ? <TransactionRange /> : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {budgetMonth.success && (
              <Button asChild variant="outline"><Link href={`/budgets?month=${budgetMonth.data}`}>Back to Budgets</Link></Button>
            )}
            <Button asChild variant="ghost"><Link href="/transactions">Clear Budget Filter</Link></Button>
          </div>
          {scope && from && to && label ? (
            <>
              <p className="break-words text-sm text-muted-foreground">{label} · Expenses · {from} to {to}</p>
              <TransactionTable key={`${from}:${to}:${scope.categoryId}`} from={from} to={to} expenseFilter={scope} />
            </>
          ) : <p role="alert">This budget filter is unavailable.</p>}
        </>
      )}
    </div>
  );
}
