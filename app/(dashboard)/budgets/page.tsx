import { currentUser } from "@clerk/nextjs/server";
import { notFound, redirect } from "next/navigation";
import { canUseBudgets } from "@/lib/budget-access";
import { BudgetMonthSchema } from "@/schema/budget";
import BudgetScreen from "./BudgetScreen";

export default async function BudgetsPage({ searchParams }: {
  searchParams: Promise<{ month?: string | string[] }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  if (!canUseBudgets(user.id)) notFound();
  const { month } = await searchParams;
  const parsed = BudgetMonthSchema.safeParse(month);
  return <BudgetScreen month={parsed.data} invalid={month !== undefined && !parsed.success} />;
}
