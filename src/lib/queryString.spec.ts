import { describe, expect, it } from "vitest";
import {
  dropQueryKeys,
  encodeQueryPart,
  extractQuery,
  parseQueryPairs,
  resolveUrlTemplate,
  type QueryPair,
  serializeDisplayQuery,
} from "./queryString";

const ROUND_TRIP_VALUES = [
  "{{USERNAME}}",
  "{{",
  "{{US",
  "{{USERNAME}",
  "}}",
  "x{{A}}y{{B}}",
  "a&b",
  "a=b",
  "a+b",
  "100%",
  "#x",
  "hello world",
  "héllo ✓ 日本",
  '{"a":1}',
  "",
];

describe("encodeQueryPart", () => {
  it("keeps complete {{VAR}} templates readable", () => {
    expect(encodeQueryPart("{{USERNAME}}")).toBe("{{USERNAME}}");
    expect(encodeQueryPart("Bearer {{TOKEN}}")).toBe("Bearer%20{{TOKEN}}");
  });

  it("keeps partial templates readable while typing", () => {
    expect(encodeQueryPart("{{")).toBe("{{");
    expect(encodeQueryPart("{{US")).toBe("{{US");
    expect(encodeQueryPart("{{USERNAME}")).toBe("{{USERNAME}");
  });

  it("still encodes query delimiters and other reserved characters", () => {
    expect(encodeQueryPart("a&b=c+d #e %")).toBe("a%26b%3Dc%2Bd%20%23e%20%25");
  });
});

describe("extractQuery", () => {
  it("returns the text between ? and #", () => {
    expect(extractQuery("https://h/p?a=1&b=2#frag")).toBe("a=1&b=2");
    expect(extractQuery("https://h/p")).toBe("");
  });
});

describe("parseQueryPairs", () => {
  it("parses template hosts that new URL() rejects", () => {
    expect(parseQueryPairs("https://{{HOST}}/a?x={{V}}&y=2")).toEqual([
      { key: "x", value: "{{V}}" },
      { key: "y", value: "2" },
    ]);
  });

  it("decodes legacy percent-encoded templates", () => {
    expect(parseQueryPairs("/a?test=%7B%7BUSERNAME%7D%7D")).toEqual([
      { key: "test", value: "{{USERNAME}}" },
    ]);
  });
});

describe("serializeDisplayQuery ↔ parseQueryPairs round trip", () => {
  it.each(ROUND_TRIP_VALUES)("preserves value %j", (value) => {
    const pairs: QueryPair[] = [{ key: "k", value }];
    const url = `https://h/p?${serializeDisplayQuery(pairs)}`;
    expect(parseQueryPairs(url)).toEqual(pairs);
  });

  it.each(ROUND_TRIP_VALUES.filter(Boolean))("preserves key %j", (key) => {
    const pairs: QueryPair[] = [{ key, value: "v" }];
    const url = `/p?${serializeDisplayQuery(pairs)}`;
    expect(parseQueryPairs(url)).toEqual(pairs);
  });

  it("preserves order and duplicate keys across many pairs", () => {
    const pairs: QueryPair[] = ROUND_TRIP_VALUES.map((value, i) => ({
      key: i % 2 === 0 ? "dup" : `k${i}`,
      value,
    }));
    const url = `/p?${serializeDisplayQuery(pairs)}`;
    expect(parseQueryPairs(url)).toEqual(pairs);
  });

  it("shows the template verbatim in the URL", () => {
    expect(serializeDisplayQuery([{ key: "test", value: "{{USERNAME}}" }])).toBe(
      "test={{USERNAME}}",
    );
  });
});

describe("dropQueryKeys", () => {
  it("drops owned keys and keeps other segments verbatim", () => {
    expect(dropQueryKeys("a=1&b=x%20y&a=2&c", new Set(["a"]))).toBe(
      "b=x%20y&c",
    );
  });

  it("matches encoded keys by their decoded form", () => {
    expect(dropQueryKeys("my%20key=1&z=2", new Set(["my key"]))).toBe("z=2");
  });

  it("returns empty string for an empty query", () => {
    expect(dropQueryKeys("", new Set(["a"]))).toBe("");
  });
});

describe("resolveUrlTemplate", () => {
  const values: Record<string, string> = {
    BASE: "https://x.test",
    USERNAME: "a b&c={d}",
  };
  const resolve = (text: string) =>
    text.replace(/\{\{([\w.]+)\}\}/g, (match, key: string) => values[key] ?? match);

  it("encodes a resolved query value exactly once", () => {
    expect(resolveUrlTemplate("{{BASE}}/a?test={{USERNAME}}", resolve)).toBe(
      "https://x.test/a?test=a%20b%26c%3D%7Bd%7D",
    );
  });

  it("keeps template-free segments and the hash verbatim", () => {
    expect(
      resolveUrlTemplate("{{BASE}}/a?q=a+b&p=%20&u={{USERNAME}}#top", resolve),
    ).toBe("https://x.test/a?q=a+b&p=%20&u=a%20b%26c%3D%7Bd%7D#top");
  });

  it("leaves unresolved templates raw so they can be detected", () => {
    expect(resolveUrlTemplate("{{BASE}}?x={{MISSING}}", resolve)).toBe(
      "https://x.test?x={{MISSING}}",
    );
  });

  it("is a no-op on an already-resolved, encoded URL", () => {
    const once = resolveUrlTemplate("{{BASE}}?test={{USERNAME}}", resolve);
    expect(resolveUrlTemplate(once, resolve)).toBe(once);
  });

  it("resolves a bare segment template verbatim", () => {
    const raw = (text: string) => text.replace("{{Q}}", "a=1&b=2");
    expect(resolveUrlTemplate("https://x.test?{{Q}}", raw)).toBe(
      "https://x.test?a=1&b=2",
    );
  });
});
