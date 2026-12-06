import type { Shortcut } from "@/app/settings/constants";
import { ShortcutKeys } from "@/components/common/ShortcutKeys";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

/** Present only when the row is an option in a keyboard-driven listbox. */
type ShortcutRowOption = {
  /** DOM id the listbox points `aria-activedescendant` at. */
  id: string;
  active: boolean;
  /** Verb shown after the ↵ glyph; omitted when Enter would do nothing on this row. */
  runHint?: string;
  onActivate: () => void;
  /** Runs the row's action (same close-then-run path as Enter); omit for reference-only rows. */
  onRun?: () => void;
};

type ShortcutRowProps = {
  shortcut: Shortcut;
  onMac: boolean;
  /** Text shown for the action; callers pass the localized label. */
  label: string;
  /** Optional caveat (e.g. browser conflicts) rendered under the row. */
  note?: string;
  /** Tighter vertical padding for surfaces that must fit many rows on screen. */
  dense?: boolean;
  option?: ShortcutRowOption;
};

export function ShortcutRow({
  shortcut,
  onMac,
  label,
  note,
  dense = false,
  option,
}: ShortcutRowProps) {
  return (
    <div
      id={option?.id}
      {...(option && { role: "option", "aria-selected": option.active })}
      onMouseMove={option && !option.active ? option.onActivate : undefined}
      onClick={option?.onRun}
      className={cn(
        "relative",
        option &&
          "scroll-my-4 cursor-default before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:origin-center before:scale-y-0 before:bg-primary before:transition-transform before:duration-200 before:ease-out aria-selected:bg-accent aria-selected:before:scale-y-100 motion-reduce:before:transition-none aria-selected:[&_kbd]:bg-background aria-selected:[&_kbd]:shadow-xs",
        option?.onRun &&
          "cursor-pointer transition-opacity duration-150 ease-out active:opacity-70 motion-reduce:transition-none",
      )}
    >
      <div
        className={`flex items-center justify-between gap-3 px-4 ${
          dense ? "py-1" : "py-2.5"
        }`}
      >
        <span className="text-sm">{label}</span>
        <div className="flex items-center gap-3">
          {option?.active && option.runHint ? (
            <span
              data-testid="shortcut-run-hint"
              className="flex items-center gap-1.5 border-r pr-3 text-xs text-muted-foreground animate-in fade-in-0 duration-150 motion-reduce:animate-none"
            >
              <Kbd aria-hidden>↵</Kbd>
              {option.runHint}
            </span>
          ) : null}
          <ShortcutKeys shortcut={shortcut} onMac={onMac} />
        </div>
      </div>
      {note ? (
        <p
          className={`px-4 text-xs text-muted-foreground ${
            dense ? "pb-1.5" : "-mt-1.5 pb-2.5"
          }`}
          data-testid="shortcut-note"
        >
          {note}
        </p>
      ) : null}
    </div>
  );
}
