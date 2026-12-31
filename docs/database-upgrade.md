# Exact-money database upgrade

Restore the current PennyWise database into a fresh local PostgreSQL database and run the upgrade on that copy. Use the direct connection URL for the dump. Keep the dump outside the repository.

```bash
pg_dump --format=custom --no-owner --no-acl --file="$PENNYWISE_DUMP" "$SOURCE_DATABASE_URL"
pg_restore --exit-on-error --no-owner --no-acl --dbname="$RESTORE_DATABASE_URL" "$PENNYWISE_DUMP"
psql "$RESTORE_DATABASE_URL" -X -f prisma/upgrade-exact-money.sql
```

The upgrade checks legacy amounts and summaries, rebuilds the summaries with exact decimals, and verifies counts and totals before committing. Transaction dates stay as stored. Accounts with transactions keep their saved currency and become currency-locked.

Keep the original dump until the updated application has been verified against the restored copy. To roll back, restore that dump into a fresh database and use the previous application version.

For a fresh database with no data to carry forward, run `npx prisma db push` to create the current schema, then run `node prisma/deploy-statement-import.mjs .env` to install and verify the statement-import and category guards.

## Local checks

Use Node.js 22.15 or later. Install with `npm ci --legacy-peer-deps`, then run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`. Set `PENNYWISE_TEST_DATABASE_URL` to a disposable local database initialized by both commands above to include PostgreSQL integration tests. Run the Node suite before category activation. To run the Budgets browser test, apply the activation SQL to the disposable database, then run `PENNYWISE_BUDGET_PILOT_USER_IDS=browser-test-account npm run test:browser` with the same database settings. The deployment test uses a local role that can create and drop a temporary database.

## Statement imports

For a database that already uses exact money, Phase 1B adds an import batch table and a nullable batch reference on transactions. Rehearse the additive upgrade on a restored test database by setting both Postgres URLs to the test database and running the commands below. Existing transactions keep their amounts and have an empty batch reference.

```bash
npx prisma db execute --schema prisma/schema.prisma --file prisma/upgrade-statement-import.sql
node prisma/deploy-statement-import.mjs .env
```

Before deploying, the production workflow verifies that the direct and pooled URLs point to the same PostgreSQL database and schema. It applies the upgrade only when the schema or pause guard needs it, then verifies both over the application connection. If the upgrade cannot lock the transaction or import batch table, it stops immediately. Retry the deployment after the active work finishes. Routine deployments with the current schema and guard skip the upgrade. If neither URL is available from Vercel, set the direct URL for the application’s production database as the GitHub Production environment secret `PENNYWISE_MIGRATION_DATABASE_URL`.

Set `PENNYWISE_IMPORT_PILOT_USER_IDS` to the comma-separated Clerk user IDs of the pilot participants. Leave it empty to keep all accounts on preview only. Use the `statement_import` events in server logs to track database operation, status, error code, and duration. The release operator can use these fields to distinguish review failures, failed writes, and failed retries.

To exercise a test deployment, record a ₹350 expense for “Café lunch” on June 2, 2024, then open **Transactions → Import Statement → Try Sample** with INR selected. Approve the saved match, keep the second café purchase, assign categories, and exclude the savings transfer. Confirm and check that the two café purchases total ₹700. Run the disposable PostgreSQL tests above to check concurrent confirmation, retry and rollback.

Saving is capped at 300 CSV rows or 1,500 PDF rows and a 512 KiB normalized JSON request. Two local PostgreSQL 16 runs reviewed 100 synthetic rows in 6–8 ms and confirmed them in 15–21 ms with a 67,774-byte confirmation. These timings exclude browser and network time. The CSV itself stays in the browser.

## Category identity and budgets

Follow the [Phase II deployment and rollback design](./phase-ii-technical-design.md#deployment-and-rollback). Start on a restored disposable copy and record ledger counts, exact totals, snapshots and batch membership before making changes. The production workflow uses the existing direct/pooled connection check and applies the additive SQL before it changes application traffic. Keep the budget allowlist empty during expansion.

Use the compatibility build for manual entry and both import formats before proceeding. After retiring old writer URLs and draining in-flight requests, set `PENNYWISE_MIGRATION_DATABASE_URL` to the verified direct URL and run the backfill. It leaves uncertain legacy rows unlinked and can be restarted after a lock timeout. Compare the same cohort before and after, and smoke-test a new manual transaction and fresh CSV/PDF confirmation before cutover.

```bash
node prisma/backfill-category-ids.mjs
```

After reconciling, activate the active-category index and new-write guard with the same direct URL. The deploy verifier builds the transaction index concurrently and validates the foreign key separately. Measure the short schema changes and the cutover on a production-sized restore. Cutover pauses category and transaction writes while it checks for eligible unlinked rows.

```bash
psql "$PENNYWISE_MIGRATION_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f prisma/activate-category-budgets.sql
```

Run the deploy verifier again against the same target. Its pre-cutover Prisma diff permits the single staged legacy index. The verifier checks the SQL guard state after cutover. Confirm archive, name reuse, saved import replay, and the absence of new unlinked rows. The unvalidated identity check preserves unresolved rows and requires a category ID on new inserts and updates. For the Budgets pilot, set `PENNYWISE_BUDGET_PILOT_USER_IDS` to the comma-separated opted-in IDs after those checks. To stop new budget writes, clear it across the serving deployments and verify the API and actions reject access. After activation, roll back only to the identity-aware compatibility build and retain the rows and expanded schema.

### Local rehearsal

The Phase II upgrade was rehearsed on a PostgreSQL 18.3 restore with 51,000 synthetic expenses across two accounts. The backfill linked 50,898 rows and retained 102 deliberately mismatched rows for review. Transaction counts, decimal totals, and snapshot checksums matched the pre-upgrade data. The deploy verifier passed before and after activation.

| Synthetic account size | Monthly spending query | Filtered purchases query |
| --- | ---: | ---: |
| 1,000 transactions | 0.065 ms | 0.027 ms |
| 50,000 transactions | 0.659 ms | 0.041 ms |

These are single warm-cache PostgreSQL execution measurements from `EXPLAIN (ANALYZE, BUFFERS)`. The monthly query used the account/date index. The purchase query used the account/type/category/date index. The measurements cover these SQL statements. Collect full-route and import timings on staging before applying the pilot release gate.

After splitting the transaction index build and foreign-key validation out of the column change, a second restore of the same ledger spent about 1 ms in the transaction column and foreign-key setup block. Cutover took about 52 ms with no competing writers. These timings are from the synthetic restore and exclude production lock contention.
