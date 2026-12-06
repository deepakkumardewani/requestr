/** @vitest-environment happy-dom */

import { afterEach, describe, expect, it } from "vitest";
import {
  GROUP_BY_METHOD_STORAGE_KEY,
  useGroupByMethodStore,
} from "./useGroupByMethodStore";

afterEach(() => {
  localStorage.clear();
  useGroupByMethodStore.setState({ groupedCollectionIds: [] });
});

describe("useGroupByMethodStore", () => {
  it("is off for every collection by default", () => {
    expect(useGroupByMethodStore.getState().isGrouped("c1")).toBe(false);
  });

  it("toggles per collection and persists the ids", () => {
    const { toggle, isGrouped } = useGroupByMethodStore.getState();
    toggle("c1");
    expect(isGrouped("c1")).toBe(true);
    expect(isGrouped("c2")).toBe(false);
    expect(localStorage.getItem(GROUP_BY_METHOD_STORAGE_KEY)).toBe('["c1"]');
    toggle("c1");
    expect(isGrouped("c1")).toBe(false);
    expect(localStorage.getItem(GROUP_BY_METHOD_STORAGE_KEY)).toBe("[]");
  });

  it("setGrouped is idempotent", () => {
    const { setGrouped } = useGroupByMethodStore.getState();
    setGrouped("c1", true);
    setGrouped("c1", true);
    expect(useGroupByMethodStore.getState().groupedCollectionIds).toEqual([
      "c1",
    ]);
  });
});
