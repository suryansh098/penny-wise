# PennyWise

A budget tracker: log income and expenses by category, then see balances, category breakdowns and month-by-month history on a dashboard.

**Current version** `0.2.0`

**Stack:** Next.js 15 (App Router, server actions) · React 19 · TypeScript · Prisma · PostgreSQL · Clerk auth · TanStack Query/Table · Recharts · Tailwind + shadcn/ui

## How it works

- Balances and category totals use the selected calendar dates. History uses daily and monthly totals that update with each transaction.
- Amounts use exact decimals. The account currency selected during onboarding locks after the first transaction.
- Clerk sign-in keeps transaction reports, categories, and settings scoped to each account.
- CSV exports include every matching transaction across all table pages.

## Run it locally

```bash
cp .env.example .env   # add your Clerk keys and Postgres URLs
npm ci --legacy-peer-deps
npx prisma db push      # create tables in a new database
npx prisma db execute --schema prisma/schema.prisma --file prisma/upgrade-statement-import.sql
npm run dev
```

You need a Postgres database (local, Neon or Vercel Postgres all work) and a free Clerk application.

For an existing database from an earlier version, see the [database upgrade guide](docs/database-upgrade.md).

## Project layout

```
app/(dashboard)/   dashboard, transactions, manage pages + server actions
app/api/           read endpoints for stats and history
app/wizard/        first-run currency setup
prisma/            schema
schema/            Zod schemas shared by forms and actions
```
