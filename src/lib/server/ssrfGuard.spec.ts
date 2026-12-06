import type { LookupAddress } from "node:dns";
import { describe, expect, it } from "vitest";
import {
  createGuardedLookup,
  isBlockedAddress,
  parsePublicHttpUrl,
  type ResolveAll,
  resolvePublicAddresses,
  SsrfRejection,
} from "./ssrfGuard";

const resolveTo =
  (...addresses: LookupAddress[]): ResolveAll =>
  async () =>
    addresses;

const v4 = (address: string): LookupAddress => ({ address, family: 4 });
const v6 = (address: string): LookupAddress => ({ address, family: 6 });

function rejectionCode(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof SsrfRejection ? error.code : "unexpected";
  }
  return undefined;
}

describe("isBlockedAddress", () => {
  it.each([
    ["0.0.0.0", "unspecified"],
    ["0.1.2.3", "0/8"],
    ["10.0.0.1", "10/8"],
    ["10.255.255.255", "10/8 upper edge"],
    ["100.64.0.1", "CGNAT lower"],
    ["100.127.255.254", "CGNAT upper"],
    ["127.0.0.1", "loopback"],
    ["127.10.20.30", "loopback /8"],
    ["169.254.169.254", "cloud metadata"],
    ["172.16.0.1", "172.16/12 lower"],
    ["172.31.255.255", "172.16/12 upper"],
    ["192.168.1.10", "192.168/16"],
    ["224.0.0.251", "multicast"],
    ["255.255.255.255", "broadcast"],
    ["::", "v6 unspecified"],
    ["::1", "v6 loopback"],
    ["fc00::1", "unique local fc"],
    ["fd12:3456::1", "unique local fd"],
    ["fe80::1", "v6 link-local"],
    ["ff02::1", "v6 multicast"],
    ["::ffff:127.0.0.1", "IPv4-mapped dotted loopback"],
    ["::ffff:7f00:1", "IPv4-mapped hex loopback"],
    ["::ffff:a9fe:a9fe", "IPv4-mapped metadata"],
    ["::FFFF:10.0.0.1", "IPv4-mapped upper-case private"],
    ["64:ff9b::a00:1", "NAT64 to private"],
    ["not-an-ip", "garbage"],
  ])("blocks %s (%s)", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each([
    "8.8.8.8",
    "93.184.216.34",
    "100.63.255.255",
    "100.128.0.1",
    "172.15.255.255",
    "172.32.0.1",
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8",
  ])("allows public %s", (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });
});

describe("parsePublicHttpUrl", () => {
  it("accepts a public https URL", () => {
    expect(parsePublicHttpUrl(" https://dummyjson.com/openapi.json ").href).toBe(
      "https://dummyjson.com/openapi.json",
    );
  });

  it.each([
    ["not a url", "INVALID_URL"],
    ["ftp://example.com/spec.json", "INVALID_URL"],
    ["file:///etc/passwd", "INVALID_URL"],
    ["javascript:alert(1)", "INVALID_URL"],
    ["https://user:pass@example.com/spec.json", "INVALID_URL"],
    ["https://token@example.com/spec.json", "INVALID_URL"],
    ["http://127.0.0.1:4659/", "BLOCKED_HOST"],
    ["http://169.254.169.254/latest/meta-data", "BLOCKED_HOST"],
    ["http://[::1]/", "BLOCKED_HOST"],
    ["http://[::ffff:127.0.0.1]/", "BLOCKED_HOST"],
    ["http://0x7f.1/", "BLOCKED_HOST"],
    ["http://2130706433/", "BLOCKED_HOST"],
  ])("rejects %s with %s", (raw, code) => {
    expect(rejectionCode(() => parsePublicHttpUrl(raw))).toBe(code);
  });

  it("resolves a relative redirect against its base", () => {
    const base = new URL("https://example.com/a/b");
    expect(parsePublicHttpUrl("/spec.yaml", base).href).toBe(
      "https://example.com/spec.yaml",
    );
  });
});

describe("resolvePublicAddresses", () => {
  it("returns every address when all are public", async () => {
    const resolved = await resolvePublicAddresses(
      "api.test",
      resolveTo(v4("93.184.216.34"), v6("2606:4700::1")),
    );
    expect(resolved).toHaveLength(2);
  });

  it("rejects when ANY resolved address is private", async () => {
    await expect(
      resolvePublicAddresses(
        "rebind.test",
        resolveTo(v4("93.184.216.34"), v4("10.0.0.5")),
      ),
    ).rejects.toMatchObject({ code: "BLOCKED_HOST" });
  });

  it("rejects a hostname resolving to a mapped IPv6 loopback", async () => {
    await expect(
      resolvePublicAddresses("mapped.test", resolveTo(v6("::ffff:7f00:1"))),
    ).rejects.toMatchObject({ code: "BLOCKED_HOST" });
  });

  it("rejects a hostname with no addresses", async () => {
    await expect(
      resolvePublicAddresses("empty.test", resolveTo()),
    ).rejects.toBeInstanceOf(SsrfRejection);
  });
});

describe("createGuardedLookup", () => {
  type Outcome = { error: Error | null; address: unknown; family?: number };

  function runLookup(
    resolve: ResolveAll,
    options: { all?: boolean; family?: number },
  ): Promise<Outcome> {
    const lookup = createGuardedLookup(resolve);
    return new Promise((done) => {
      lookup("api.test", options, (error, address, family) =>
        done({ error, address, family }),
      );
    });
  }

  it("returns the vetted address list when Node asks for all", async () => {
    const outcome = await runLookup(
      resolveTo(v4("93.184.216.34"), v6("2606:4700::1")),
      { all: true },
    );
    expect(outcome.error).toBeNull();
    expect(outcome.address).toEqual([
      v4("93.184.216.34"),
      v6("2606:4700::1"),
    ]);
  });

  it("returns a single address of the requested family", async () => {
    const outcome = await runLookup(
      resolveTo(v4("93.184.216.34"), v6("2606:4700::1")),
      { family: 6 },
    );
    expect(outcome).toEqual({
      error: null,
      address: "2606:4700::1",
      family: 6,
    });
  });

  it("fails the socket when the answer contains a private address", async () => {
    const outcome = await runLookup(resolveTo(v4("127.0.0.1")), { all: true });
    expect(outcome.error).toBeInstanceOf(SsrfRejection);
  });
});
