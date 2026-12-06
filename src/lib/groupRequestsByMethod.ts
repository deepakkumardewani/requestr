import type { RequestModel } from "@/types";

/** Fixed display order; anything outside it lands in the trailing "other" bucket. */
export const METHOD_GROUP_ORDER = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
] as const;

export const OTHER_METHOD_GROUP = "other";

export type MethodGroupKey =
  | (typeof METHOD_GROUP_ORDER)[number]
  | typeof OTHER_METHOD_GROUP;

export type MethodGroup = {
  key: MethodGroupKey;
  requests: RequestModel[];
};

const KNOWN_METHODS: ReadonlySet<string> = new Set(METHOD_GROUP_ORDER);

function groupKeyFor(request: RequestModel): MethodGroupKey {
  const method = String(request.method ?? "").toUpperCase();
  return KNOWN_METHODS.has(method)
    ? (method as MethodGroupKey)
    : OTHER_METHOD_GROUP;
}

/**
 * Splits requests into method buckets in the fixed display order, dropping
 * empty buckets. Display-only: relative order inside a bucket is the input
 * order, and the input array is never mutated.
 */
export function groupRequestsByMethod(requests: RequestModel[]): MethodGroup[] {
  const buckets = new Map<MethodGroupKey, RequestModel[]>();
  for (const request of requests) {
    const key = groupKeyFor(request);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(request);
    else buckets.set(key, [request]);
  }
  const order: MethodGroupKey[] = [...METHOD_GROUP_ORDER, OTHER_METHOD_GROUP];
  return order.flatMap((key) => {
    const bucket = buckets.get(key);
    return bucket ? [{ key, requests: bucket }] : [];
  });
}
