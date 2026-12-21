import { afterEach } from "vitest";
import { resetEnvCache } from "@/lib/env";

// Deterministic defaults for every test; individual tests may override.
process.env.DATABASE_URL = "file::memory:";
process.env.TRUST_PROXY_HEADERS = "true";

afterEach(() => {
  resetEnvCache();
});
