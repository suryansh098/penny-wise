# Statement Import Pilot

Use disposable test accounts and synthetic statements first. Start the opt-in group after the synthetic reconciliation passes. Add consenting participants’ Clerk user IDs to `PENNYWISE_IMPORT_PILOT_USER_IDS` on the pilot deployment.

## Reconcile a synthetic import

Run `npm test` with `PENNYWISE_TEST_DATABASE_URL` pointing to a disposable local PostgreSQL database after applying the Prisma schema and `prisma/upgrade-statement-import.sql`. The 100-row check keeps both identical purchases, drops the first confirmation response, retries, and compares the batch result, dashboard totals and exported CSV. The rollback check forces an aggregate failure and verifies that no batch, transactions, new categories or daily totals were saved.

The local PostgreSQL 18.3 rehearsal measured 40 ms from review through the dashboard report, including the confirmation retry. The same rows took 320 ms through 100 sequential manual writes and the dashboard report. These server-side timings exclude time entering or reviewing rows.

In the browser, open Transactions and choose Import Statement, then Try Sample. Keep both café purchases and exclude the savings transfer. In an empty INR account the dashboard for June 2024 should show ₹50,000 income, ₹700 spending and a ₹49,300 net change. Compare those figures with Import History and Export CSV from the saved batch. Remove one imported café purchase and confirm that the dashboard, export and remaining count reflect the deletion while the original import totals still show ₹700.

## Run the opt-in pilot

Give each participant the same short synthetic statement and two empty test accounts with the same currency and categories. Ask them to reach a dashboard report whose income, spending and net change agree with the statement after the intended exclusions. Use CSV import in one account and manual entry in the other. Alternate which task comes first.

Record only an anonymous session number, task order, elapsed time in seconds, completion, correction counts and any mismatch. Time from the first import or manual-entry action until the participant reaches and verifies the report. Count mapping, duplicate, exclusion and category choices the participant changes after their initial selection. Record post-save corrections separately. Report completed attempts over total attempts, median time for completed tasks, correction counts and discrepancy count. Keep transaction details, raw CSVs and participant IDs out of the measurement notes.

## Pause on a discrepancy

If a dashboard, export or history total differs without explanation, the pilot deployment owner runs this on the PostgreSQL database used by the pilot deployment. Wait for the update to commit and verify it changes one row.

```sql
UPDATE "StatementImportControl" SET "paused" = TRUE WHERE "id" = 1;
```

The pause applies to every deployment connected to that database as soon as the update commits. The update waits for transactions that already passed the pause check. Once it commits, the guard rejects new batches even from older deployments. The current API still returns results for confirmations that already committed.

Rehearse on the pilot deployment with synthetic data before inviting participants. After pausing, verify that a new confirmation is blocked and that manual entry and history still work. If older deployment URLs still serve the pilot, verify they also fail to create a batch. Repeat on each database used by the pilot.

Compare the original batch totals with the remaining transactions and account for deletions and manual entries. After resolving the discrepancy and passing the synthetic checks, set `"paused" = FALSE` on the same row and verify that a fresh synthetic confirmation succeeds.
