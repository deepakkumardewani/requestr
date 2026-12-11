"use client";

import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { RELAY_COARSE_TOUCH_CLASS } from "@/lib/relay/constants";
import { useReleaseThreadPin } from "./ThreadScrollPin";

type DisclosureToggleProps = {
  open: boolean;
  /** Id of the region this button shows and hides. */
  controls: string;
  onToggle: () => void;
  children: ReactNode;
};

/**
 * The chevron-and-label button that folds a Relay block ("Thought for Ns",
 * "Worked for Ns"). The focus ring is inset and keyboard-only so the scroll
 * container around the message never clips it; the chevron sits flush on the
 * left rail, so only right padding is used.
 */
export function DisclosureToggle({
  open,
  controls,
  onToggle,
  children,
}: DisclosureToggleProps) {
  const releasePin = useReleaseThreadPin();
  // Opening grows the content under a pinned thread, which would scroll the
  // toggle away; release the pin first so the reader stays where they clicked.
  const handleClick = () => {
    if (!open) releasePin();
    onToggle();
  };
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={handleClick}
      className={`flex items-center gap-1 rounded-sm pr-1 text-xs text-muted-foreground transition-[color,opacity] duration-200 hover:text-foreground active:opacity-70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none ${RELAY_COARSE_TOUCH_CLASS}`}
    >
      <ChevronRightIcon
        aria-hidden
        className={`size-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
      />
      {children}
    </button>
  );
}
