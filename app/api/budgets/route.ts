import { currentUser } from "@clerk/nextjs/server";
import { canUseBudgets, categoryCutoverReady } from "@/lib/budget-access";
import { getBudgets } from "@/lib/budgets";
import prisma from "@/lib/prisma";
import { BudgetMonthSchema } from "@/schema/budget";

export async function GET(request: Request) {
  const started = performance.now();
  let status = 503;
  const respond = (data: unknown, code = 200) => {
    status = code;
    return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
  };

  try {
    const user = await currentUser();
    if (!user) return respond({ error: "Sign in again to view budgets." }, 401);
    if (!canUseBudgets(user.id)) return respond({ error: "Budgets are available to pilot accounts." }, 403);
    const months = new URL(request.url).searchParams.getAll("month");
    const month = BudgetMonthSchema.safeParse(months.length === 1 ? months[0] : null);
    if (!month.success) return respond({ error: "Choose a valid month." }, 400);
    if (!await categoryCutoverReady(prisma)) return respond({ error: "Budgets are temporarily unavailable." }, 503);
    return respond(await getBudgets(user.id, month.data));
  } catch {
    return respond({ error: "Could not load budgets. Try again." }, 503);
  } finally {
    const event = { event: "budget_read", status, durationMs: Math.round(performance.now() - started) };
    if (status >= 500) console.error(event);
    else console.info(event);
  }
}
