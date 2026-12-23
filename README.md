# PennyWise

A budget tracker: log income and expenses by category, then see balances, category breakdowns and month-by-month history on a dashboard.

**Stack:** Next.js 15 (App Router, server actions) · React 19 · TypeScript · Prisma · PostgreSQL · Clerk auth · TanStack Query/Table · Recharts · Tailwind + shadcn/ui

## How it works

- **Server actions validate every write with Zod** before it reaches the database.
- **Dashboard reads come from rollup tables.** Creating or deleting a transaction updates `MonthHistory` and `YearHistory` in the same Prisma `$transaction`, so charts never re-scan the full transaction table.
- **All data is scoped to the signed-in user.** Every page, API route and server action checks the Clerk session, and every query filters by `userId`.
- **The onboarding wizard** asks for a currency first, and all amounts are formatted in it.
- **Exports:** the transactions table can be downloaded as CSV.

## Run it locally

```bash
cp .env.example .env   # add your Clerk keys and Postgres URLs
npm install
npx prisma db push      # create the tables
npm run dev
```

You need a Postgres database (local, Neon or Vercel Postgres all work) and a free Clerk application.

## Project layout

```
app/(dashboard)/   dashboard, transactions, manage pages + server actions
app/api/           read endpoints for stats and history
app/wizard/        first-run currency setup
prisma/            schema
schema/            Zod schemas shared by forms and actions
```

## Known limitations

- Amounts are stored as floats. A production version would store integer minor units (pence/cents) to avoid rounding errors.
