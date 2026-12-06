import { describe, expect, it } from "vitest";
import type { RequestModel } from "@/types";
import { groupRequestsByMethod } from "./groupRequestsByMethod";

function req(id: string, method: string): RequestModel {
  return { id, method } as unknown as RequestModel;
}

describe("groupRequestsByMethod", () => {
  it("returns no groups for no requests", () => {
    expect(groupRequestsByMethod([])).toEqual([]);
  });

  it("orders groups GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS, other", () => {
    const input = [
      req("1", "OPTIONS"),
      req("2", "TRACE"),
      req("3", "DELETE"),
      req("4", "GET"),
      req("5", "HEAD"),
      req("6", "PATCH"),
      req("7", "PUT"),
      req("8", "POST"),
    ];
    expect(groupRequestsByMethod(input).map((g) => g.key)).toEqual([
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "HEAD",
      "OPTIONS",
      "other",
    ]);
  });

  it("omits empty groups and keeps input order within a group", () => {
    const groups = groupRequestsByMethod([
      req("a", "POST"),
      req("b", "GET"),
      req("c", "POST"),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["GET", "POST"]);
    expect(groups[1].requests.map((r) => r.id)).toEqual(["a", "c"]);
  });

  it("is case-insensitive and buckets unknown or missing methods as other", () => {
    const groups = groupRequestsByMethod([
      req("a", "get"),
      req("b", ""),
      req("c", "CONNECT"),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["GET", "other"]);
    expect(groups[1].requests.map((r) => r.id)).toEqual(["b", "c"]);
  });

  it("does not mutate its input", () => {
    const input = [req("a", "POST"), req("b", "GET")];
    groupRequestsByMethod(input);
    expect(input.map((r) => r.id)).toEqual(["a", "b"]);
  });
});
