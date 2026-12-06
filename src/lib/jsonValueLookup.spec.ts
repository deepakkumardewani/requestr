import { describe, expect, it } from "vitest";
import {
  buildJsonPath,
  findEntryAtOffset,
  indexJsonValues,
  lastKeySegment,
  valueToClipboardText,
} from "./jsonValueLookup";

const DOC = JSON.stringify(
  {
    accessToken: "abc.def",
    "a-b": 1,
    users: [{ id: 7, tags: ["x"] }],
    empty: null,
  },
  null,
  2,
);

function pathAt(needle: string, delta = 0): string | null {
  const entries = indexJsonValues(DOC);
  const entry = findEntryAtOffset(DOC, entries, DOC.indexOf(needle) + delta);
  return entry ? buildJsonPath(entry.segments) : null;
}

describe("buildJsonPath", () => {
  it("builds dotted, indexed and bracket-quoted paths", () => {
    expect(buildJsonPath([])).toBe("$");
    expect(buildJsonPath(["accessToken"])).toBe("$.accessToken");
    expect(buildJsonPath(["users", 0, "id"])).toBe("$.users[0].id");
    expect(buildJsonPath(["a-b"])).toBe('$["a-b"]');
    expect(buildJsonPath(["with \"quote\""])).toBe('$["with \\"quote\\""]');
    expect(buildJsonPath(["1st"])).toBe('$["1st"]');
  });
});

describe("valueToClipboardText", () => {
  it("unquotes strings and stringifies the rest", () => {
    expect(valueToClipboardText('"abc"')).toBe("abc");
    expect(valueToClipboardText("12")).toBe("12");
    expect(valueToClipboardText("null")).toBe("null");
    expect(valueToClipboardText('{"a":[1]}')).toBe(
      JSON.stringify({ a: [1] }, null, 2),
    );
  });
});

describe("lastKeySegment", () => {
  it("skips trailing indexes", () => {
    expect(lastKeySegment(["users", 0])).toBe("users");
    expect(lastKeySegment([0])).toBeNull();
  });
});

describe("indexJsonValues + findEntryAtOffset", () => {
  it("resolves the value under a key or value", () => {
    expect(pathAt('"accessToken"')).toBe("$.accessToken");
    expect(pathAt("abc.def")).toBe("$.accessToken");
    expect(pathAt('"a-b"')).toBe('$["a-b"]');
    expect(pathAt('"id"')).toBe("$.users[0].id");
    expect(pathAt('"x"')).toBe("$.users[0].tags[0]");
    expect(pathAt("null")).toBe("$.empty");
  });

  it("targets the key on a line when clicking indentation", () => {
    expect(pathAt('"accessToken"', -1)).toBe("$.accessToken");
  });

  it("resolves a container line to the container", () => {
    expect(pathAt('"users"')).toBe("$.users");
    expect(pathAt("{")).toBe("$");
  });

  it("returns no entries for malformed JSON", () => {
    expect(indexJsonValues("{ nope")).toEqual([]);
  });

  it("records value source ranges", () => {
    const entries = indexJsonValues(DOC);
    const token = entries.find((e) => e.segments[0] === "accessToken");
    expect(token && DOC.slice(token.valueFrom, token.to)).toBe('"abc.def"');
  });
});
