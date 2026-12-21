import { describe, expect, it } from "vitest";
import { isPublicAddress, safeFetch, validateUrl, type Resolver } from "@/lib/ingest/ssrf";

const ports = new Set([80, 443]);
const resolveTo =
  (...addresses: string[]): Resolver =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1",
    "127.1.2.3",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "0.1.2.3",
    "192.0.0.8",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "64:ff9b::7f00:1",
    "2002:7f00:1::",
    "not-an-ip",
  ])("blocks %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(["8.8.8.8", "1.1.1.1", "142.250.72.14", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("allows %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });
});

describe("validateUrl", () => {
  it("allows a public host", async () => {
    const t = await validateUrl("https://example.com/a", { allowedPorts: ports, resolver: resolveTo("93.184.215.14") });
    expect(t.address).toBe("93.184.215.14");
    expect(t.family).toBe(4);
  });

  it.each([
    "http://localhost/",
    "http://foo.localhost/",
    "http://printer.local/",
    "http://metadata.google.internal/",
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://2130706433/", // decimal form of 127.0.0.1 — WHATWG URL normalises it
    "http://0x7f.0.0.1/",
    "http://[::ffff:7f00:1]/",
  ])("blocks internal target %s", async (url) => {
    await expect(validateUrl(url, { allowedPorts: ports, resolver: resolveTo("93.184.215.14") })).rejects.toMatchObject({
      code: "BLOCKED_URL",
    });
  });

  it("blocks a hostname that resolves to a private address (DNS-based SSRF)", async () => {
    await expect(validateUrl("https://evil.example/", { allowedPorts: ports, resolver: resolveTo("10.0.0.7") })).rejects.toMatchObject({
      code: "BLOCKED_URL",
    });
  });

  it("blocks when ANY resolved address is private", async () => {
    await expect(
      validateUrl("https://mixed.example/", { allowedPorts: ports, resolver: resolveTo("93.184.215.14", "127.0.0.1") }),
    ).rejects.toMatchObject({ code: "BLOCKED_URL" });
  });

  it("blocks disallowed ports, schemes and credentials", async () => {
    const r = resolveTo("93.184.215.14");
    await expect(validateUrl("https://example.com:8443/", { allowedPorts: ports, resolver: r })).rejects.toMatchObject({ code: "BLOCKED_URL" });
    await expect(validateUrl("http://example.com:22/", { allowedPorts: ports, resolver: r })).rejects.toMatchObject({ code: "BLOCKED_URL" });
    await expect(validateUrl("gopher://example.com/", { allowedPorts: ports, resolver: r })).rejects.toMatchObject({ code: "BLOCKED_URL" });
    await expect(validateUrl("https://a:b@example.com/", { allowedPorts: ports, resolver: r })).rejects.toMatchObject({ code: "BLOCKED_URL" });
  });

  it("reports unresolvable hosts without leaking details", async () => {
    const failing: Resolver = async () => {
      throw new Error("ENOTFOUND");
    };
    await expect(validateUrl("https://nope.example/", { allowedPorts: ports, resolver: failing })).rejects.toMatchObject({
      code: "UPSTREAM_FETCH_FAILED",
    });
  });
});

describe("safeFetch", () => {
  it("refuses to connect to a private target before any request is made", async () => {
    await expect(
      safeFetch("http://internal.example/", {
        allowedPorts: ports,
        timeoutMs: 2000,
        maxBytes: 1024,
        resolver: resolveTo("192.168.0.10"),
      }),
    ).rejects.toMatchObject({ code: "BLOCKED_URL" });
  });
});
