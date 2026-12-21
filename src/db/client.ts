import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { getEnv } from "@/lib/env";
import type { Repositories } from "./repository";

/**
 * Lazily opens the database and runs migrations once per process.
 *
 * - `file:` / `libsql:` / `https:` URLs → libSQL (local SQLite or Turso).
 * - `postgres://` URLs → PostgreSQL via postgres-js.
 */
let ready: Promise<Repositories> | undefined;

const VERCEL_SQLITE_URL = "file:/tmp/app.db";

/**
 * Vercel's deployment filesystem (/var/task) is read-only; only /tmp is
 * writable. A local SQLite file outside /tmp would throw SQLITE_READONLY, so
 * redirect it to /tmp (a per-instance cache). Remote libSQL/Turso and Postgres
 * URLs are left untouched.
 */
export function resolveDatabaseUrl(url: string | undefined, onVercel: boolean): string {
  const configured = url?.trim() || "file:./data/app.db";
  if (!onVercel || !configured.startsWith("file:")) return configured;
  const filePath = configured.slice("file:".length);
  const inTmp = filePath === "/tmp" || filePath.startsWith("/tmp/");
  return inTmp ? configured : VERCEL_SQLITE_URL;
}

export function isPostgresUrl(url: string): boolean {
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

async function open(): Promise<Repositories> {
  const env = getEnv();
  const url = resolveDatabaseUrl(env.DATABASE_URL, Boolean(process.env.VERCEL));
  if (url !== env.DATABASE_URL) {
    console.warn(`[db] ${env.DATABASE_URL} is not writable on Vercel; using ${url}. Set a Turso or Postgres DATABASE_URL to keep data.`);
  }
  const migrationsRoot = path.join(process.cwd(), "drizzle");

  if (isPostgresUrl(url)) {
    const [{ drizzle }, { migrate }, { default: postgres }, schema, { createPgRepositories }] = await Promise.all([
      import("drizzle-orm/postgres-js"),
      import("drizzle-orm/postgres-js/migrator"),
      import("postgres"),
      import("./schema.pg"),
      import("./repo-pg"),
    ]);
    const client = postgres(url, { max: 10, prepare: false });
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: path.join(migrationsRoot, "pg") });
    return createPgRepositories(db);
  }

  if (url.startsWith("file:")) {
    const filePath = url.slice("file:".length);
    mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  }
  const [{ createClient }, { drizzle }, { migrate }, schema, { createLibsqlRepositories }] = await Promise.all([
    import("@libsql/client"),
    import("drizzle-orm/libsql"),
    import("drizzle-orm/libsql/migrator"),
    import("./schema.sqlite"),
    import("./repo-libsql"),
  ]);
  const client = createClient({ url, authToken: env.DATABASE_AUTH_TOKEN });
  if (url.startsWith("file:")) {
    await client.execute("PRAGMA journal_mode = WAL");
    await client.execute("PRAGMA foreign_keys = ON");
    await client.execute("PRAGMA busy_timeout = 5000");
  }
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.join(migrationsRoot, "sqlite") });
  return createLibsqlRepositories(db);
}

export function getRepositories(): Promise<Repositories> {
  if (!ready) {
    ready = open().catch((e: unknown) => {
      ready = undefined; // allow a retry on the next request
      throw e;
    });
  }
  return ready;
}

/** Test hook: inject in-memory or fake repositories. */
export function setRepositoriesForTests(repos: Repositories | undefined): void {
  ready = repos ? Promise.resolve(repos) : undefined;
}
