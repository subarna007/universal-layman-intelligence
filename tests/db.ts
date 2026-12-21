import path from "node:path";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createLibsqlRepositories } from "@/db/repo-libsql";
import * as schema from "@/db/schema.sqlite";

/** Fresh in-memory SQLite database with the real migrations applied. */
export async function memoryRepos() {
  const client = createClient({ url: ":memory:" });
  await client.execute("PRAGMA foreign_keys = ON");
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../drizzle/sqlite") });
  return createLibsqlRepositories(db);
}
