# Exact-money database upgrade

Restore the current PennyWise database into a fresh local PostgreSQL database and run the upgrade on that copy. Use the direct connection URL for the dump. Keep the dump outside the repository.

```bash
pg_dump --format=custom --no-owner --no-acl --file="$PENNYWISE_DUMP" "$SOURCE_DATABASE_URL"
pg_restore --exit-on-error --no-owner --no-acl --dbname="$RESTORE_DATABASE_URL" "$PENNYWISE_DUMP"
psql "$RESTORE_DATABASE_URL" -X -f prisma/upgrade-exact-money.sql
```

The upgrade checks legacy amounts and summaries, rebuilds the summaries with exact decimals, and verifies counts and totals before committing. Transaction dates stay as stored. Accounts with transactions keep their saved currency and become currency-locked.

Keep the original dump until the updated application has been verified against the restored copy. To roll back, restore that dump into a fresh database and use the previous application version.

For a fresh database with no data to carry forward, run `npx prisma db push` to create the current schema, then apply the statement-import SQL below to install the pause control.

## Local checks

Use Node.js 22.15 or later. Install with `npm ci --legacy-peer-deps`, then run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`. Set `PENNYWISE_TEST_DATABASE_URL` to a disposable local database with the current schema and the statement-import SQL applied to include PostgreSQL integration tests. The deployment test uses a local role that can create and drop a temporary database.

## Statement imports

For a database that already uses exact money, Phase 1B adds an import batch table and a nullable batch reference on transactions. Rehearse the additive upgrade on a restored test database by setting both Postgres URLs to the test database and running the commands below. Existing transactions keep their amounts and have an empty batch reference.

```bash
npx prisma db execute --schema prisma/schema.prisma --file prisma/upgrade-statement-import.sql
npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code
```

Before deploying, the workflow uses `vercel env run` to pass the production database credentials directly to the migration process. The workflow verifies that the direct and pooled URLs point to the same PostgreSQL database and schema. It applies the upgrade only when the schema or pause guard needs it, then verifies both over the application connection. If the upgrade cannot lock the transaction or import batch table, it stops immediately. Retry the deployment after the active work finishes. Routine deployments with the current schema and guard skip the upgrade. If neither URL is available from Vercel, set the direct URL for the application’s production database as the GitHub Production environment secret `PENNYWISE_MIGRATION_DATABASE_URL`.

Set `PENNYWISE_IMPORT_PILOT_USER_IDS` to the comma-separated Clerk user IDs of the pilot participants. Leave it empty to keep all accounts on preview only. Use the `statement_import` events in server logs to track database operation, status, error code, and duration. The release operator can use these fields to distinguish review failures, failed writes, and failed retries.

To exercise a test deployment, record a ₹350 expense for “Café lunch” on June 2, 2024, then open **Transactions → Import Statement → Try Sample** with INR selected. Approve the saved match, keep the second café purchase, assign categories, and exclude the savings transfer. Confirm and check that the two café purchases total ₹700. Run the disposable PostgreSQL tests above to check concurrent confirmation, retry and rollback.

Saving is capped at 300 CSV rows or 1,500 PDF rows and a 512 KiB normalized JSON request. Two local PostgreSQL 16 runs reviewed 100 synthetic rows in 6–8 ms and confirmed them in 15–21 ms with a 67,774-byte confirmation. These timings exclude browser and network time. The CSV itself stays in the browser.
