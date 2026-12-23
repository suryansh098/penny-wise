# Exact-money database upgrade

Restore the current PennyWise database into a fresh local PostgreSQL database and run the upgrade on that copy. Use the direct connection URL for the dump. Keep the dump outside the repository.

```bash
pg_dump --format=custom --no-owner --no-acl --file="$PENNYWISE_DUMP" "$SOURCE_DATABASE_URL"
pg_restore --exit-on-error --no-owner --no-acl --dbname="$RESTORE_DATABASE_URL" "$PENNYWISE_DUMP"
psql "$RESTORE_DATABASE_URL" -X -f prisma/upgrade-exact-money.sql
```

The upgrade checks legacy amounts and summaries, rebuilds the summaries with exact decimals, and verifies counts and totals before committing. Transaction dates stay as stored. Accounts with transactions keep their saved currency and become currency-locked.

Keep the original dump until the updated application has been verified against the restored copy. To roll back, restore that dump into a fresh database and use the previous application version.

For a fresh database with no data to carry forward, run `npx prisma db push` to create the current schema.

## Local checks

Use Node.js 22.15 or later. Install with `npm ci --legacy-peer-deps`, then run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`. Set `PENNYWISE_TEST_DATABASE_URL` to a disposable local database with the current schema to include PostgreSQL integration tests.
