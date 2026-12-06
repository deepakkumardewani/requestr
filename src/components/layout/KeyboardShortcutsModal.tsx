"use client";

import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { type KeyboardEvent, useEffect, useId, useState } from "react";
import { getShortcutGroups } from "@/app/settings/constants";
import { ShortcutRow } from "@/components/common/ShortcutRow";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import type { ShortcutActions } from "@/hooks/useKeyboardShortcuts";
import { isMac } from "@/lib/platform";
import { useUIStore } from "@/stores/useUIStore";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Global actions Enter may run; rows without an entry are reference-only. */
  actions?: ShortcutActions;
};

const optionId = (listId: string, actionKey: string) =>
  `${listId}-${actionKey}`;

/** Next active index for a navigation key, wrapping at both ends; null for other keys. */
function nextIndex(key: string, current: number, count: number): number | null {
  if (key === "ArrowDown") return (current + 1) % count;
  if (key === "ArrowUp") return (current - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

export function KeyboardShortcutsModal({ open, onOpenChange, actions }: Props) {
  const tCommon = useTranslations("common");
  const tTooltips = useTranslations("tooltips");
  const tShortcuts = useTranslations("shortcuts");
  const tChain = useTranslations("chain");
  const listId = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const hintsDismissed = useUIStore((state) => state.hintsDismissed);
  const setHintsDismissed = useUIStore((state) => state.setHintsDismissed);
  const onMac = isMac();
  const normalized = query.toLowerCase();

  const filteredGroups = getShortcutGroups(onMac)
    .map((group) => ({
      ...group,
      shortcuts: group.shortcuts.filter((s) =>
        tShortcuts(s.actionKey).toLowerCase().includes(normalized),
      ),
    }))
    .filter((group) => group.shortcuts.length > 0);

  const flatShortcuts = filteredGroups.flatMap((group) => group.shortcuts);
  const active = flatShortcuts[activeIndex];
  const hasRunnable = flatShortcuts.some((s) => actions?.[s.actionKey]);
  const activeId = active ? optionId(listId, active.actionKey) : undefined;

  useEffect(() => {
    if (!activeId) return;
    document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  // Close first so the action's own dialog or route owns focus afterwards.
  const runShortcut = (actionKey: string) => {
    const action = actions?.[actionKey];
    if (!action) return false;
    onOpenChange(false);
    action();
    return true;
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (flatShortcuts.length === 0) return;
    if (e.key === "Enter") {
      if (runShortcut(active.actionKey)) e.preventDefault();
      return;
    }
    const next = nextIndex(e.key, activeIndex, flatShortcuts.length);
    if (next === null) return;
    e.preventDefault();
    setActiveIndex(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] overflow-hidden flex flex-col gap-0 p-0 sm:max-w-lg">
        <DialogHeader className="px-4 pt-4 pb-3 border-b">
          <DialogTitle>{tCommon("keyboardShortcuts")}</DialogTitle>
        </DialogHeader>

        <div className="px-4 py-3 border-b">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              placeholder={tTooltips("searchShortcuts")}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleKeyDown}
              role="combobox"
              aria-expanded
              aria-autocomplete="list"
              aria-controls={listId}
              aria-activedescendant={activeId}
              className="pl-8 h-8 text-sm focus-visible:ring-2 focus-visible:ring-ring/50"
              autoFocus
            />
          </div>
        </div>

        <div
          id={listId}
          {...(filteredGroups.length > 0 && {
            role: "listbox",
            "aria-label": tShortcuts("listLabel"),
          })}
          className="overflow-y-auto flex-1 p-4 space-y-4"
        >
          {filteredGroups.length === 0 ? (
            <p className="text-center text-sm text-muted-foreground py-6">
              {tShortcuts("noMatch", { query })}
            </p>
          ) : (
            filteredGroups.map(({ id, labelKey, shortcuts }) => (
              <div
                key={id}
                role="group"
                aria-label={tShortcuts(labelKey)}
                className="rounded-lg border"
              >
                <div className="border-b bg-muted/40 px-4 py-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {tShortcuts(labelKey)}
                  </span>
                </div>
                {id === "chain" && (
                  <p className="px-4 py-2 text-xs text-muted-foreground border-b">
                    {tChain("handleSemanticsExplainer")}
                  </p>
                )}
                <div className="divide-y">
                  {shortcuts.map((shortcut) => (
                    <ShortcutRow
                      key={shortcut.actionKey}
                      shortcut={shortcut}
                      option={{
                        id: optionId(listId, shortcut.actionKey),
                        active: shortcut.actionKey === active?.actionKey,
                        runHint: actions?.[shortcut.actionKey]
                          ? tShortcuts("legendRun")
                          : undefined,
                        onRun: actions?.[shortcut.actionKey]
                          ? () => runShortcut(shortcut.actionKey)
                          : undefined,
                        onActivate: () =>
                          setActiveIndex(
                            flatShortcuts.findIndex(
                              (s) => s.actionKey === shortcut.actionKey,
                            ),
                          ),
                      }}
                      onMac={onMac}
                      label={tShortcuts(shortcut.actionKey)}
                      note={
                        shortcut.noteKey
                          ? tShortcuts(shortcut.noteKey)
                          : undefined
                      }
                    />
                  ))}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t px-4 py-2">
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
              {tShortcuts("legendNavigate")}
            </span>
            {hasRunnable && (
              <span className="flex items-center gap-1.5">
                <Kbd>↵</Kbd>
                {tShortcuts("legendRun")}
              </span>
            )}
            <span className="flex items-center gap-1.5">
              <Kbd>Esc</Kbd>
              {tShortcuts("legendClose")}
            </span>
          </div>
          {hintsDismissed && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setHintsDismissed(false)}
            >
              {tChain("footerShowTips")}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
