import { describe, expect, it } from "vitest";
import { resolveDatabaseUrl } from "@/db/client";

describe("resolveDatabaseUrl (Vercel SQLite safeguard)", () => {
  it("leaves local development alone", () => {
    expect(resolveDatabaseUrl("file:./data/app.db", false)).toBe("file:./data/app.db");
    expect(resolveDatabaseUrl(undefined, false)).toBe("file:./data/app.db");
  });

  it("moves read-only SQLite paths to /tmp on Vercel", () => {
    expect(resolveDatabaseUrl(undefined, true)).toBe("file:/tmp/app.db");
    expect(resolveDatabaseUrl("", true)).toBe("file:/tmp/app.db");
    expect(resolveDatabaseUrl("file:./data/app.db", true)).toBe("file:/tmp/app.db");
    expect(resolveDatabaseUrl("file:/var/task/data/app.db", true)).toBe("file:/tmp/app.db");
  });

  it("keeps /tmp files and remote databases on Vercel", () => {
    expect(resolveDatabaseUrl("file:/tmp/custom.db", true)).toBe("file:/tmp/custom.db");
    expect(resolveDatabaseUrl("libsql://db-org.turso.io", true)).toBe("libsql://db-org.turso.io");
    expect(resolveDatabaseUrl("postgres://u:p@host/db", true)).toBe("postgres://u:p@host/db");
  });
});
