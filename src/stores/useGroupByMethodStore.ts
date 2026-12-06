"use client";

import { create } from "zustand";

export const GROUP_BY_METHOD_STORAGE_KEY = "rq_group_by_method";

function readGroupedIds(): string[] {
  try {
    const stored = localStorage.getItem(GROUP_BY_METHOD_STORAGE_KEY);
    const parsed: unknown = stored ? JSON.parse(stored) : [];
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function writeGroupedIds(ids: string[]) {
  try {
    localStorage.setItem(GROUP_BY_METHOD_STORAGE_KEY, JSON.stringify(ids));
  } catch (error) {
    console.warn("Failed to persist group-by-method preference", error);
  }
}

type GroupByMethodState = {
  /** Collection ids whose requests are shown grouped by HTTP method. */
  groupedCollectionIds: string[];
};

type GroupByMethodActions = {
  isGrouped: (collectionId: string) => boolean;
  setGrouped: (collectionId: string, grouped: boolean) => void;
  toggle: (collectionId: string) => void;
};

export const useGroupByMethodStore = create<
  GroupByMethodState & GroupByMethodActions
>((set, get) => ({
  groupedCollectionIds: readGroupedIds(),

  isGrouped(collectionId) {
    return get().groupedCollectionIds.includes(collectionId);
  },

  setGrouped(collectionId, grouped) {
    set((state) => {
      const has = state.groupedCollectionIds.includes(collectionId);
      if (has === grouped) return state;
      const groupedCollectionIds = grouped
        ? [...state.groupedCollectionIds, collectionId]
        : state.groupedCollectionIds.filter((id) => id !== collectionId);
      writeGroupedIds(groupedCollectionIds);
      return { groupedCollectionIds };
    });
  },

  toggle(collectionId) {
    get().setGrouped(collectionId, !get().isGrouped(collectionId));
  },
}));
