import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const config = parseEnv(readFileSync(process.argv[2], "utf8"));
const runtimeUrl = config.POSTGRES_PRISMA_URL?.trim();
const migrationUrl = config.POSTGRES_URL_NON_POOLING?.trim() || runtimeUrl
  || process.env.PENNYWISE_MIGRATION_DATABASE_URL?.trim();

if (!migrationUrl) {
  throw new Error("Provide a Vercel database URL or set PENNYWISE_MIGRATION_DATABASE_URL.");
}

function prisma(url, ...args) {
  const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", ...args], {
    env: { ...process.env, POSTGRES_PRISMA_URL: url, POSTGRES_URL_NON_POOLING: url },
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const schema = "prisma/schema.prisma";
prisma(migrationUrl, "db", "execute", "--schema", schema, "--file", "prisma/upgrade-statement-import.sql");
prisma(runtimeUrl || migrationUrl, "migrate", "diff", "--from-schema-datasource", schema,
  "--to-schema-datamodel", schema, "--exit-code");
