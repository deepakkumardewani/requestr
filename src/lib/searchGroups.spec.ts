import { describe, expect, it } from "vitest";
import type { RequestModel } from "@/types";
import {
  ORPHAN_GROUP_ID,
  ORPHAN_GROUP_NAME,
  groupRequestsByCollection,
} from "./searchGroups";

const req = (id: string, name: string, url: string, collectionId: string) =>
  ({ id, name, url, collectionId }) as unknown as RequestModel;

const collections = [
  { id: "c1", name: "Users API" },
  { id: "c2", name: "Billing" },
];

describe("groupRequestsByCollection", () => {
  it("returns no groups for empty input", () => {
    expect(groupRequestsByCollection([], collections, "")).toEqual([]);
    expect(groupRequestsByCollection([], [], "x")).toEqual([]);
  });

  it("matches request name case-insensitively", () => {
    const r = req("1", "Get Invoice", "http://a/b", "c2");
    const result = groupRequestsByCollection([r], collections, "INVOICE");
    expect(result).toEqual([{ collectionId: "c2", name: "Billing", requests: [r] }]);
  });

  it("matches request url case-insensitively", () => {
    const r = req("1", "one", "https://Example.com/Path", "c1");
    expect(groupRequestsByCollection([r], collections, "example.COM")[0].requests).toEqual([r]);
  });

  it("matches on collection name and includes all its requests", () => {
    const a = req("1", "a", "u1", "c1");
    const b = req("2", "b", "u2", "c1");
    const c = req("3", "c", "u3", "c2");
    const result = groupRequestsByCollection([a, b, c], collections, "users");
    expect(result).toHaveLength(1);
    expect(result[0].requests).toEqual([a, b]);
  });

  it("excludes requests that do not match", () => {
    const r = req("1", "a", "u", "c1");
    expect(groupRequestsByCollection([r], collections, "zzz")).toEqual([]);
  });

  it("returns every request for an empty term", () => {
    const a = req("1", "a", "u", "c1");
    const b = req("2", "b", "u", "c2");
    expect(groupRequestsByCollection([a, b], collections, "").map((g) => g.collectionId)).toEqual(["c1", "c2"]);
  });

  it("orders groups by collection order, not request order", () => {
    const b = req("2", "b", "u", "c2");
    const a = req("1", "a", "u", "c1");
    expect(groupRequestsByCollection([b, a], collections, "").map((g) => g.collectionId)).toEqual(["c1", "c2"]);
  });

  it("preserves request order within a group", () => {
    const first = req("1", "x1", "u", "c1");
    const second = req("2", "x2", "u", "c1");
    expect(groupRequestsByCollection([first, second], collections, "x")[0].requests).toEqual([first, second]);
  });

  it("puts requests with unknown collection in a trailing orphan group", () => {
    const known = req("1", "a", "u", "c1");
    const orphan = req("2", "a", "u", "gone");
    const result = groupRequestsByCollection([orphan, known], collections, "a");
    expect(result.map((g) => g.collectionId)).toEqual(["c1", ORPHAN_GROUP_ID]);
    expect(result[1]).toEqual({ collectionId: ORPHAN_GROUP_ID, name: ORPHAN_GROUP_NAME, requests: [orphan] });
  });

  it("matches orphans by url and by the fallback group name", () => {
    const orphan = req("1", "zzz", "qqq", "gone");
    expect(groupRequestsByCollection([orphan], collections, "qqq")).toHaveLength(1);
    expect(groupRequestsByCollection([orphan], collections, "uncategorized")).toHaveLength(1);
  });
});
