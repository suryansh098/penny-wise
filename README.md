<h1 align="center">PennyWise</h1>

<p align="center">
  <strong>Track your income, see where you spend, and review the month at a glance.</strong>
</p>

<p align="center">
  <a href="https://penny-wise-beta.vercel.app/">Live App</a> ·
  <a href="#features">Features</a> ·
  <a href="#getting-started">Getting Started</a> ·
  <a href="docs/product-roadmap.md">Roadmap</a>
</p>

<p align="center">
  <img src="docs/images/pennywise-november-2026-overview.jpg" alt="PennyWise dashboard in dark mode with financial totals, category breakdowns, and a history chart" width="900">
</p>

## Features

- **Review your month.** See income, expenses, and balance for a selected date range. Compare category totals and explore daily or monthly history.
- **Record transactions.** Log income and expenses by category. PennyWise stores amounts as exact decimals and locks the account currency after the first transaction.
- **Import bank statements.** Preview CSV files or supported Axis Bank PDFs, including password-protected statements. Pilot accounts can review duplicate suggestions, assign categories, confirm imports, and see the saved batches in Import History.
- **Export filtered transactions.** Filter by date, category, or type and export every matching row across all table pages.
- **Use your preferred theme.** Switch between light, dark, and system themes. Clerk sign-in keeps transactions, categories, and settings scoped to your account.

## Getting started

You’ll need **Node.js 22.15 or later**, **PostgreSQL**, and a **Clerk application**.

**1. Clone the project and install dependencies**

```bash
git clone https://github.com/suryansh098/penny-wise.git
cd penny-wise
npm ci --legacy-peer-deps
cp .env.example .env
```

**2. Configure your environment**

Fill in your Clerk keys and PostgreSQL connection URLs in `.env`. The variable names are in [`.env.example`](.env.example).

**3. Initialize a fresh database and start the app**

```bash
npx prisma db push
node prisma/deploy-statement-import.mjs .env
npm run dev
```

Open [localhost:3000](http://localhost:3000) and sign in to set your first account currency. To try statement preview with synthetic data, go to **Transactions → Import Statement → Try Sample**.

For an existing database, follow the [database upgrade guide](docs/database-upgrade.md). For import saving and pilot access, see the [statement import runbook](docs/statement-import-pilot.md).

## Development

| Command | Runs |
| --- | --- |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript checks |
| `npm test` | Node tests |
| `npm run test:browser` | Playwright browser tests |
| `npm run build` | Production build |

For PostgreSQL integration tests, set `PENNYWISE_TEST_DATABASE_URL` to a disposable local database initialized by the commands above. Run the Node tests before activating budgets. For the Budgets browser test, apply the category activation SQL to the disposable database and set `PENNYWISE_BUDGET_PILOT_USER_IDS=browser-test-account`. Browser tests use Chromium. [CI workflow](.github/workflows/ci-cd.yml)

**Built with** Next.js 15, React 19, TypeScript, Prisma, PostgreSQL, Clerk, TanStack Query and Table, Recharts, Tailwind CSS, and shadcn/ui.

<details>
<summary>Project layout</summary>

| Path | Contents |
| --- | --- |
| `app/(dashboard)/` | Overview, Transactions, Manage, and transaction actions |
| `app/api/` | Reports, categories, settings, and statement import endpoints |
| `app/wizard/` | Account currency setup |
| `components/` | Shared UI and table controls |
| `prisma/` | Database schema and upgrade scripts |
| `schema/` | Zod validation schemas |
| `tests/` | Node, PostgreSQL, and browser tests |

</details>

## Roadmap

Statement import is available today. The next planned phases add **monthly category limits**, **scheduled bills**, **monthly review**, and **accounts and transfers**. [Product roadmap](docs/product-roadmap.md) · [UI and UX plan](docs/pennywise-ui-ux-plan.md)
