# PennyWise phased product roadmap

Build PennyWise for individuals managing their own income, spending and savings. Each release should solve a personal finance problem and show the engineering judgment behind a production-ready product.

## In scope

- **Start with individual users.** The first release works with the existing personal transaction history and account currency.

- **Give the user control over duplicates.** Suggest matches, support bulk approval and let the user change individual choices. Require confirmation before writing transactions or skipping possible matches.

- **Release in increments.** Each phase has a working example, a test for a failure that could affect users and a measure of product value.

- **Phase 1 is smart transaction imports.** Individuals can import a CSV or a supported bank statement PDF, including a password-protected PDF. They can review extracted transactions, check possible duplicates, assign categories and find previous imports.

## What PennyWise already does

At local checkpoint `b4c3436` on `dev`, the [v0.2.0 app](../README.md) records income and expenses, groups spending by category, shows history and exports CSV files. The [write path](../app/%28dashboard%29/_actions/transactions.ts) updates transactions and daily and monthly totals together. The [CI workflow](../.github/workflows/ci-cd.yml) runs lint and tests with PostgreSQL before deploying master to Vercel. The checkpoint passed lint, type checking and ten tests. The local PostgreSQL integration test was skipped at that checkpoint. Since then, [Phase 1D deployed successfully](https://github.com/suryansh098/penny-wise/actions/runs/52158061060/attempts/2), and a synthetic password-protected PDF was saved and reconciled in production Import History on a pilot test account. Group pilot results are pending.

The [repository owner’s profile](https://github.com/suryansh098) highlights file processing, PostgreSQL and AWS serverless work. A statement importer makes that experience visible to a reviewer. A monthly spending plan gives people a reason to return after they import.

## Proposed release order

**Start with smart imports.** A person with a statement should be able to get a useful spending report in one session. The proposed follow-up releases use those transactions for monthly limits, upcoming bills and comparisons. Support for separate financial accounts follows as a larger change.

| Release | User outcome | What to demonstrate |
| --- | --- | --- |
| 1A · Preview (complete) | Check how PennyWise reads a CSV | Resolved date and amount formats with no writes |
| 1B · Confirm (complete) | Keep real purchases and exclude duplicate entries | Retry and rollback tests in PostgreSQL |
| 1C · History (implementation complete) | Trace a report back to its import | Reconciled totals on synthetic statements |
| 1D · PDF import (complete) | Import a supported PDF, including one that requires a password | Matching totals for unlocked and password-protected PDFs |
| 2 · Budgets | See how much is left by category | A migration that preserves historical totals |
| 3 · Scheduled bills | See upcoming payments and match posted ones | A bill counted once even across two tabs |
| 4 · Monthly review | Explain changes in spending | Timed queries and totals traced to purchases |
| 5 · Accounts | Move money without inflating expenses | Consistent balances on both sides of a transfer |

### Phase 1 · Smart transaction imports

**Outcome.** A user can go from a CSV or a supported PDF bank statement to a verified spending report without typing every transaction. [Actual Budget’s CSV import](https://actualbudget.org/docs/transactions/importing/) provides a reference for field mapping, debit and credit columns, and duplicate matching. Phases 1A through 1C established the CSV flow. Phase 1D extends that flow to PDFs.

**Import limits.** Save up to 300 transactions per CSV import and 1,500 per supported PDF import. A PostgreSQL integration test verifies that a 300-transaction monthly CSV saves in a single batch.

#### 1A · Preview a statement (complete)

- [x] Offer CSV through **Import Statement** on Transactions and keep **Export CSV** available. Make import available even when the table is empty. Offer a synthetic example. Parse locally within size and row limits and show actionable errors before saving anything.
- [x] Suggest mappings for common headings such as Date, Narration, Description, Debit and Credit. Support one signed amount or separate inflow and outflow columns, plus PennyWise’s own amount and type fields. Use the raw amount, ignore formatted display values and retain exact decimals.
- [x] Preview the parsed dates, categories and totals. Require a choice when the date order, currency or amount direction is unclear. Flag currency conflicts and impossible values. Test a first-time user, a malformed file and both bank layouts. Cancelling must leave no records.

#### 1B · Review and save (complete)

- [x] Map known categories by name and transaction type. Allow bulk assignment or creation for unmatched rows, saving new categories only on confirmation. Let the user exclude their own transfers. Recompute totals from selected rows.
- [x] Check for matches within the file and against the signed-in user’s records. Compare date, direction, exact amount and description. Show the reason for each suggestion. Each saved entry can match at most one incoming row in a batch.
- [x] Let users approve suggestions in bulk or choose **Keep both** for individual purchases. Show the number of rows to add, match and exclude, with the resulting totals. Require explicit confirmation before saving. If another import changes a proposed match, refresh the affected decisions before committing.

**Duplicate review example.** A user has already logged one ₹350 café purchase. The statement lists two real ₹350 purchases at that café on the same day. Suggest matching one row to the existing entry and adding the second. After the user confirms, the two purchases should total ₹700. Retrying the confirmation must leave that total unchanged.

- [x] Validate selected rows again on the server and recheck for changes since preview. Reuse the manual entry rules within one database transaction. Write the import, selected transactions and grouped daily and monthly changes together. Do not call the current single-entry action in a loop because each call commits independently.
- [x] Limit batch size using measured processing time and request size. Keep raw files in the browser and keep transaction values and descriptions out of logs. Enforce user ownership on every read and write.
- [x] Keep a batch record with a unique key per user and confirmation. Return the saved result when the same request arrives again. Reject reuse of a key with different contents. Treat a fresh upload as a new review. Test two simultaneous submissions and a lost response followed by a retry.

#### 1C · Find and verify imports (implementation complete)

- [x] Show import history with the import date, statement period, original counts, exclusions and totals. Link each batch to its remaining transactions. Preserve manual entries without a batch. Refresh the dashboard and offer **View imported transactions** even when the dates fall outside the current filter.
- [x] Reconcile the full import flow with synthetic statements. Verify the pause control, including that manual entry and import history remain available when saving is paused.
- [ ] Run the small opt-in group pilot and record completion, corrections, and time to a usable report. Keep manual entry available and pause imports if totals differ without explanation. Follow the [pilot runbook](./statement-import-pilot.md).

**Release check.** Import 100 synthetic rows with two genuine identical purchases. Both should remain. Retry after a simulated lost response and verify that the count stays at 100. Interrupt a new batch halfway and verify zero partial writes. Compare the dashboard, history and export totals. Measure time to first usable report against manual entry.

#### Example of the proposed import

A new user selects INR and previews a ₹50,000 salary, two ₹250 café purchases and a ₹5,000 transfer to their own savings account. They keep both purchases, assign categories and exclude the transfer. The preview shows ₹50,000 income, ₹500 spending and a ₹49,500 net change. This is the change for the period, independent of any opening balance.

The browser sends normalized fields for matching and selected rows for confirmation. The server rechecks ownership, dates, categories, amounts and currency. If the currency changed during review, stop and refresh the preview. The first successful import locks currency just like manual entry.

**Release sequence.** Test 1A with sample files and label it as preview only. Enable 1B for test users after PostgreSQL rollback, retry and isolation checks pass. Keep manual entry available. Expand access after 1C shows that users can verify their totals and that no unexplained differences remain.

#### 1D · Import PDF bank statements (complete)

**Outcome.** Users can open, review and import a text-based PDF bank statement, including one that requires a password. The reference Axis Bank statement defines the supported layout. Automated tests use synthetic statements in that layout. OCR and additional layouts are follow-up work.

- [x] Offer PDF alongside CSV through **Import statement** on Transactions. Parse locally. Extract dates, descriptions and debit or credit amounts across pages. Keep page references for flagged rows and exclude headers, summaries and balances from the transaction list. Explain when a file is scanned, its layout is unsupported or rows cannot be read reliably.
- [x] Prompt for a password only when the PDF requires one to open. Let users correct a wrong password without selecting the file again. Use the password only for the local unlock attempt. Keep the password, original PDF and decrypted document out of server requests, logs, analytics and persistent storage. Clear the session when the user cancels or replaces the file.
- [x] Accept PDFs up to 5 MB, 40 pages and 1,500 transactions. Show an error when a limit is exceeded. A PostgreSQL integration test verifies that a 1,020-transaction PDF import saves in one batch.
- [x] Pass extracted transactions to the existing category, duplicate, exclusion and confirmation flow. Users review dates, amounts and totals before saving. Reuse import history and check for overlaps across PDF and CSV imports.

**Release check.** Import synthetic unlocked and password-protected versions of the same statement and verify that both produce the expected dates, descriptions, amounts and totals. Verify wrong-password retry, cancellation with zero writes, clear errors for unsupported and oversized files, and overlap detection between PDF and CSV. Reconcile the saved totals across history, dashboard and export.

### Phase 2 · Set monthly category limits

**Outcome.** Someone who sets a 500 grocery limit and spends 420 sees 80 left. A further 100 expense shows 20 over, with a link to the purchases. [YNAB targets](https://www.ynab.com/features/goal-tracking) illustrate progress tracking. [Actual’s envelope approach](https://actualbudget.org/docs/budgeting/) also handles rollover and allocation, which add decisions to a first release.

- [ ] Give categories stable IDs. The [current schema](../prisma/schema.prisma) saves names and icons on transactions. Preserve those snapshots, backfill only clear matches, and leave uncertain historical rows visible for review. Archive categories in use.
- [ ] Store one limit per user, expense category and calendar month. Start with an explicit copy to next month and no automatic rollover. Calculate spending from transactions. Show progress in text as well as color.

**Release check.** Test overspending, deletion, same-name category recreation, month boundaries and access by another user. Compare totals before and after migration. Measure whether users return to review their limits the following month.

### Phase 3 · Review upcoming bills and income

**Outcome.** People see rent, subscriptions and payday on a calendar. [Actual supports manual approval and automatic posting](https://actualbudget.org/docs/schedules/). Start with approval so an estimate cannot silently change the recorded balance.

- [ ] Add monthly schedules with a due date, expected amount, category and pause option. Show upcoming items separately from posted transactions. Let users confirm, skip or match an existing imported row.
- [ ] Identify each occurrence by schedule and due date. Reuse the transaction write path. For a bill due on the 31st, use the last day of short months and return to the 31st when available.

**Release check.** Confirm twice from separate tabs, match a bill already imported and test February in a leap year. Each bill should affect totals once. Track how often people confirm or match upcoming items.

### Phase 4 · Explain what changed this month

**Outcome.** A monthly review identifies which categories changed most, explains the difference with individual purchases and shows how much remains after upcoming bills.

- [ ] Compare equivalent date ranges, show planned and posted amounts separately, and link totals to filtered transactions. Label the projection as an estimate based on recorded data. Do not present it as a bank balance.
- [ ] Benchmark [transaction history](../app/api/transactions-history/route.ts), which currently returns every match. If larger imports slow it down, move filtering and pagination to the server and preserve full filtered exports.

**Release check.** Reconcile every change to its source rows. Test no prior activity, partial months and a bill that changes from upcoming to paid. Publish measured response times at 1,000 and 50,000 synthetic rows with the test environment and query plans.

### Phase 5 · Track accounts and transfers

**Outcome.** Users can reconcile separate cash and bank accounts. Moving 200 between two accounts changes their individual balances while combined income and spending stay unchanged. [Actual’s transfers](https://actualbudget.org/docs/transactions/transfers/) provide a useful reference.

- [ ] Assign existing transactions to a default account and reconcile opening balances. Scope imports to an account. Link both sides of a transfer and update them together. Start with one currency across accounts.

**Release check.** Verify migration totals and transfer edits, deletion and retries. Test that transfers change both account balances and leave overall spending unchanged. Measure whether pilot users can reconcile two accounts without manual adjustments.

## How to release and demonstrate each phase

- [x] Run pull request type checking, a production build with test configuration, and Phase 1 browser and database tests. Coverage includes keyboard navigation, a phone viewport, and isolation between two users. Keep this coverage as later phases add their own main tasks.
- [x] Rehearse the Phase 1 schema upgrade against synthetic pre-upgrade data. Verify that existing counts and totals survive, simulate a failed import to check rollback, and verify that the pause guard blocks writes from older app versions.
- [ ] Rehearse future schema changes on a restored test database before rollout. Compare counts and totals, test rollback and keep the previous app compatible. Start with a small pilot. Disable new writes on any unexplained mismatch and reconcile affected records before reopening.
- [x] Log statement import outcomes and timings without transaction details.
- [ ] Name an owner and response for each alert. Compare pilot task completion and errors with the previous release before widening access.
- [ ] For the portfolio, publish a short demo with synthetic data, one design decision and its rejected alternative, a reproducible failure test and measured results. Start in Next.js and PostgreSQL. Add a background worker only when measured file sizes or processing times justify it.

## Prioritized follow-up ideas

1. **Saved import mappings and categorization rules.** Add preview and undo when pilot users repeat the same corrections across statements.

2. **Savings goals and rollover.** Add target dates and carryover once people use monthly limits across multiple months.

3. **Bank connections.** Check local bank coverage, consent, cost and support for changed or removed transactions before committing. [Plaid’s transaction documentation](https://plaid.com/docs/transactions/) describes subscription pricing and separately billed refreshes. Use repeat CSV usage to judge whether automation would be worthwhile.
