import type { LookupAddress } from "node:dns";
import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * Server-side SSRF guard for routes that fetch a user-supplied URL.
 *
 * Every address a hostname resolves to must be public; the same check runs
 * inside the socket `lookup` hook (see `createGuardedLookup`) so the connection
 * is pinned to the address that was validated, closing the DNS-rebinding gap.
 */

const ALLOWED_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);

type Subnet = readonly [network: string, prefix: number];

const BLOCKED_IPV4_SUBNETS: readonly Subnet[] = [
  ["0.0.0.0", 8], // "this" network / unspecified
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local (cloud metadata)
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
];

const BLOCKED_IPV6_SUBNETS: readonly Subnet[] = [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["64:ff9b::", 96], // NAT64 can reach internal IPv4
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
];

function buildBlockList(): BlockList {
  const list = new BlockList();
  for (const [network, prefix] of BLOCKED_IPV4_SUBNETS) {
    list.addSubnet(network, prefix, "ipv4");
  }
  for (const [network, prefix] of BLOCKED_IPV6_SUBNETS) {
    list.addSubnet(network, prefix, "ipv6");
  }
  return list;
}

const BLOCK_LIST = buildBlockList();
const IPV4_MAPPED_PREFIX = "::ffff:";

/** `::ffff:7f00:1` / `::ffff:127.0.0.1` → `127.0.0.1`; anything else unchanged. */
function unwrapIpv4Mapped(address: string): string {
  const lower = address.toLowerCase();
  if (!lower.startsWith(IPV4_MAPPED_PREFIX)) return address;
  const tail = lower.slice(IPV4_MAPPED_PREFIX.length);
  if (isIP(tail) === 4) return tail;
  const groups = tail.split(":");
  if (groups.length !== 2) return address;
  const [high, low] = groups.map((group) => Number.parseInt(group, 16));
  if (Number.isNaN(high) || Number.isNaN(low)) return address;
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
}

/** True when the IP is private, loopback, link-local, CGNAT, multicast, unspecified or not an IP. */
export function isBlockedAddress(address: string): boolean {
  const normalized = unwrapIpv4Mapped(address);
  const family = isIP(normalized);
  if (family === 4) return BLOCK_LIST.check(normalized, "ipv4");
  if (family === 6) return BLOCK_LIST.check(normalized, "ipv6");
  return true;
}

export type SsrfRejectionCode = "INVALID_URL" | "BLOCKED_HOST";

export class SsrfRejection extends Error {
  readonly code: SsrfRejectionCode;

  constructor(code: SsrfRejectionCode, message: string) {
    super(message);
    this.name = "SsrfRejection";
    this.code = code;
  }
}

/** `[::1]` → `::1`, so IPv6 literals can be checked with `isIP`. */
export function bareHostname(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "");
}

/** Parses and shape-checks a user URL: http(s) only, no embedded credentials. Throws `SsrfRejection`. */
export function parsePublicHttpUrl(raw: string, base?: URL): URL {
  let url: URL;
  try {
    url = new URL(raw.trim(), base);
  } catch {
    throw new SsrfRejection(
      "INVALID_URL",
      "That doesn't look like a valid URL.",
    );
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new SsrfRejection(
      "INVALID_URL",
      "Only http and https URLs can be imported.",
    );
  }
  if (url.username || url.password) {
    throw new SsrfRejection(
      "INVALID_URL",
      "URLs with embedded credentials aren't allowed.",
    );
  }
  const host = bareHostname(url);
  if (isIP(host) && isBlockedAddress(host)) {
    throw blockedHost(host);
  }
  return url;
}

function blockedHost(host: string): SsrfRejection {
  return new SsrfRejection(
    "BLOCKED_HOST",
    `${host} points to a private or internal network address, which can't be fetched.`,
  );
}

export type ResolveAll = (
  hostname: string,
) => Promise<readonly LookupAddress[]>;

export const resolveAll: ResolveAll = (hostname) =>
  dnsLookup(hostname, { all: true, verbatim: true });

/** Resolves a hostname and rejects if ANY address is blocked. Returns the vetted addresses. */
export async function resolvePublicAddresses(
  hostname: string,
  resolve: ResolveAll = resolveAll,
): Promise<readonly LookupAddress[]> {
  if (isIP(hostname)) {
    if (isBlockedAddress(hostname)) throw blockedHost(hostname);
    return [{ address: hostname, family: isIP(hostname) }];
  }
  const addresses = await resolve(hostname);
  if (addresses.length === 0) {
    throw new SsrfRejection(
      "BLOCKED_HOST",
      `${hostname} did not resolve to any address.`,
    );
  }
  if (addresses.some((entry) => isBlockedAddress(entry.address))) {
    throw blockedHost(hostname);
  }
  return addresses;
}

type LookupOptions = { all?: boolean; family?: number | string };
type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/**
 * A `net.connect`-compatible `lookup` that only ever hands vetted public
 * addresses to the socket. Node calls it with `{ all: true }` when
 * `autoSelectFamily` is on, and expects `(err, address, family)` otherwise.
 */
export function createGuardedLookup(resolve: ResolveAll = resolveAll) {
  return (
    hostname: string,
    options: LookupOptions,
    callback: LookupCallback,
  ): void => {
    resolvePublicAddresses(hostname, resolve).then(
      (addresses) => {
        if (options.all) {
          callback(null, [...addresses]);
          return;
        }
        const wantedFamily = Number(options.family) || 0;
        const chosen =
          addresses.find((entry) => entry.family === wantedFamily) ??
          addresses[0];
        callback(null, chosen.address, chosen.family);
      },
      (error: unknown) => {
        callback(error instanceof Error ? error : new Error(String(error)), "");
      },
    );
  };
}
