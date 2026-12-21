import { defineConfig } from "drizzle-kit";

const url = process.env.DATABASE_URL ?? "file:./data/app.db";
const isPostgres = url.startsWith("postgres://") || url.startsWith("postgresql://");

export default isPostgres
  ? defineConfig({ dialect: "postgresql", schema: "./src/db/schema.pg.ts", out: "./drizzle/pg", dbCredentials: { url } })
  : defineConfig({
      dialect: "turso",
      schema: "./src/db/schema.sqlite.ts",
      out: "./drizzle/sqlite",
      dbCredentials: { url, authToken: process.env.DATABASE_AUTH_TOKEN },
    });
