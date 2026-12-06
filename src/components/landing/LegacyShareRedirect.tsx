"use client";

import { useEffect } from "react";
import { APP_PATH } from "./data/links";

const SHARE_QUERY_KEY = "s";

/**
 * Share links used to point at `/?s=…#key`; the receiver now lives at the app route.
 * The key sits in the hash, which the server never sees, so the hop must be client-side.
 */
export function LegacyShareRedirect() {
  useEffect(() => {
    const { search, hash } = window.location;
    if (!new URLSearchParams(search).has(SHARE_QUERY_KEY)) return;
    window.location.replace(`${APP_PATH}${search}${hash}`);
  }, []);
  return null;
}
