import { describe, expect, it } from "vitest";
import { createFakeStoreAccess } from "../storeAccess";
import { requestNotFound, resolveRequestId } from "./notFound";

const request = (id: string, name: string) =>
  ({ id, name, collectionId: "c1", method: "GET", url: "" }) as never;

const { access: store } = createFakeStoreAccess({
  requests: [
    request("3c8d5f2c-1111-4aaa-8bbb-000000000001", "Login"),
    request("9a7b1e00-2222-4aaa-8bbb-000000000002", "Get user"),
    request("9a7b1e11-3333-4aaa-8bbb-000000000003", "Get products"),
  ],
});

describe("requestNotFound", () => {
  it("[invalid] lists real names and ids and says where to get a valid id", () => {
    const message = requestNotFound(store, "login");
    expect(message).toContain("request not found: login");
    expect(message).toContain("Login (3c8d5f2c-1111-4aaa-8bbb-000000000001)");
    expect(message).toContain("search_workspace");
  });

  it("[invalid] still names the recovery when nothing is close", () => {
    const message = requestNotFound(store, "zzzzzz");
    expect(message).not.toContain("Close matches");
    expect(message).toContain("get_collection");
  });
});

describe("resolveRequestId", () => {
  it("[success] resolves a unique id prefix and an exact unique name", () => {
    expect(resolveRequestId(store, "3c8d5f2c")).toBe("3c8d5f2c-1111-4aaa-8bbb-000000000001");
    expect(resolveRequestId(store, "get user")).toBe("9a7b1e00-2222-4aaa-8bbb-000000000002");
  });

  it("[invalid] refuses an ambiguous prefix, a short prefix and a stranger", () => {
    expect(resolveRequestId(store, "9a7b1e")).toBeNull();
    expect(resolveRequestId(store, "3c8")).toBeNull();
    expect(resolveRequestId(store, "nope")).toBeNull();
  });
});
