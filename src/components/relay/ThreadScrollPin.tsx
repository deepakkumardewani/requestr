"use client";

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
} from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";

/** Releases the thread's follow-the-bottom pin; null outside a thread. */
const ReleasePinContext = createContext<(() => void) | null>(null);

/** Returns a function that stops the thread following new content (no-op outside a thread). */
export function useReleaseThreadPin(): () => void {
  const release = useContext(ReleasePinContext);
  return release ?? (() => {});
}

type ThreadScrollPinProps = {
  /** Id of the newest user message; a change means the user just sent. */
  lastUserId: string | undefined;
  children: ReactNode;
};

/**
 * Lives inside the thread's scroll container. Exposes the pin release to
 * disclosure toggles (opening a block must not drag the view to the bottom),
 * and re-pins to the bottom whenever the user sends, so a send always follows.
 */
export function ThreadScrollPin({
  lastUserId,
  children,
}: ThreadScrollPinProps) {
  const { stopScroll, scrollToBottom } = useStickToBottomContext();
  // The first value is a thread load, which the container already handles.
  const seenUserId = useRef(lastUserId);
  useEffect(() => {
    if (seenUserId.current === lastUserId) return;
    seenUserId.current = lastUserId;
    if (lastUserId) void scrollToBottom();
  }, [lastUserId, scrollToBottom]);
  return (
    <ReleasePinContext.Provider value={stopScroll}>
      {children}
    </ReleasePinContext.Provider>
  );
}
