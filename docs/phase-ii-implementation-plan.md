# Phase II implementation plan

Phase II gives people monthly spending limits by expense category. Someone who sets a ₹500 grocery limit and spends ₹420 sees ₹80 left. After another ₹100 purchase, they see ₹20 over and can open the purchases behind the total. [Product roadmap](./product-roadmap.md#phase-2--set-monthly-category-limits) · [Technical design](./phase-ii-technical-design.md)

## Scope

- Add a Budgets screen with a month picker, spending and limit amounts, accessible progress, and links to the exact matching purchases.
- Support setting, editing, and removing one limit per account, expense category, and calendar month. An explicit **Copy to Next Month** fills eligible missing limits.
- Give categories stable IDs. Preserve transaction labels and icons, archive categories, and keep a recreated category separate from its predecessor. Make unmatched historical spending visible and traceable.
- Rehearse schema changes and rollback on a restored test database. Run a controlled Phase II pilot. The existing opt-in import pilot can run during development and remains a separate rollout decision. [Import pilot runbook](./statement-import-pilot.md)
- Scheduled bills, automatic rollover, savings goals, and multiple financial accounts belong to later roadmap work.

## Approved product decisions

- **Historical rows.** Show uncertain legacy expense rows in a **Needs Category Review** section, with a link to the matching transactions. Count them in monthly spending totals and leave them outside individual category totals until an evidence-backed repair. The first release provides inspection. Adding a correction interface would also need per-row edits, validation, permissions, and reconciliation tests.
- **Currency.** Saving the first limit locks the account currency using the same account setting as the first transaction. The limit form explains this before saving, and the lock persists after removing a limit.
- **Copy.** The action copies limits from the selected month to its immediate successor, skipping existing destination limits and archived categories. The confirmation previews the exact work and flags conflicts after server revalidation.

## Implementation sequence

| Order | Work and dependencies | Evidence to collect |
| --- | --- | --- |
| 1 | **Freeze the baseline.** Inspect a restored database for legacy category snapshots, transaction creation times, duplicate identities, and current date and currency behavior. Record the application entry points that write categories, transactions, or currency. Walk the ₹500 example on paper at phone and desktop sizes. | Reproducible baseline counts and exact totals, candidate and unresolved backfill counts, representative plans and timings, and a reviewed phone and desktop flow. |
| 2 | **Expand the database and ship identity-aware writes.** Add the category ID, nullable transaction reference, budget table and indexes. Ship an app version that can dual-write the stable ID and the existing snapshots through manual entry and both import formats. Keep the existing uniqueness during this stage. | Upgrade from synthesized Phase I data and from the restored copy. Prove the previous app can run on the expanded schema. Verify old and new confirmation replay, large imports, rollback, and cross-account constraints. |
| 3 | **Backfill and activate archive semantics.** Route all writes through the new app, drain old writers, run the restartable backfill, and reconcile. Enable the active-only unique index and enforce identity for new transactions. Archive by ID and give a same-name replacement a fresh ID. | Re-run the migration and interrupt a batch. Verify unchanged counts, amounts, and existing reports. Test create and archive races, same-name recreation, stale browser tabs, and the compatible rollback target. |
| 4 | **Implement budgets and purchase drill-down.** Add the guarded route, summary query, actions, and category or unresolved-expense transaction scope. Connect invalidation for manual writes, imports, deletions, and category changes. | Verify the ₹420, ₹520, and deletion sequence end to end. Reconcile every budget row to its filtered transaction list and export. Test stale edits, copy retries, empty months and mixed archived/active data with two accounts. |
| 5 | **Review the signed-in experience.** Verify keyboard and screen reader behavior, responsive layout, dark and light themes, error recovery, and Back navigation. Exercise the app at the same breakpoints as the Phase I UI plan. | Playwright results and a short manual accessibility report covering focus, announcements, labels, contrast, zoom, and reduced motion. [Shared UI acceptance checks](./pennywise-ui-ux-plan.md#acceptance-checks) |
| 6 | **Release to an opt-in pilot.** Run the full CI suite and the restored-database rehearsal. Activate the Budgets flag only after migration and smoke checks pass. Confirm the release operator, rollback target, and alert ownership. | Pilot users can create a limit, see overspending, explain it from purchases, and copy a limit. Monitor failures and exact-total discrepancies. Measure how many users who set a limit return to Budgets in the following calendar month. |

The migration workflow and the identity-aware deployment must land in that order. Budgets can be built against the expanded schema in a test environment while the production backfill is being validated. Review the [cutover and rollback procedure](./phase-ii-technical-design.md#deployment-and-rollback) before activating archive or exposing budget writes.

## Release criteria

- Existing Dashboard, Transactions, export, Import History, and statement confirmation regressions pass. Reconciliation finds zero unexplained differences in transaction counts, original snapshots, and exact financial totals.
- Two users with identical category names can only read and change their own records. A same-name replacement never inherits the original category’s spending or limit.
- The totals on the Budgets screen, filtered Transactions and Export CSV agree for the same month and stable identity. Unresolved expenses remain visible and reconcile to the monthly total.
- The release operator can disable Budgets and roll back the application to the verified compatible build while preserving budget rows and category history.
- Product pilot reporting records task completion, time to set and check a limit, copy conflicts, total discrepancies and following-month return. Review the results before wider access.
