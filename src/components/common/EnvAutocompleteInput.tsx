"use client";

import {
  forwardRef,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  EnvSuggestionList,
  envOptionId,
} from "@/components/common/EnvSuggestionList";
import { Input } from "@/components/ui/input";
import { useEnvVariableOptions } from "@/hooks/useEnvVariableOptions";
import {
  applyEnvCompletion,
  type EnvTrigger,
  filterEnvOptions,
  findEnvTrigger,
} from "@/lib/envAutocomplete";
import { cn } from "@/lib/utils";

type EnvAutocompleteInputProps = React.ComponentProps<typeof Input>;

function caretOf(input: HTMLInputElement): number {
  return input.selectionStart ?? input.value.length;
}

/**
 * `<Input>` with `{{VAR}}` completion at the caret: ↑/↓ move, Enter/Tab accept,
 * Esc closes, mouse picks. Shares its core with the CodeMirror editors via
 * `@/lib/envAutocomplete`.
 */
export const EnvAutocompleteInput = forwardRef<
  HTMLInputElement,
  EnvAutocompleteInputProps
>(function EnvAutocompleteInput(
  { value, onChange, className, onKeyDown, onBlur, onSelect, ...props },
  forwardedRef,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(forwardedRef, () => inputRef.current as HTMLInputElement);

  const listId = useId();
  const envOptions = useEnvVariableOptions();
  const [trigger, setTrigger] = useState<EnvTrigger | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const suggestions = trigger
    ? filterEnvOptions(envOptions, trigger.prefix)
    : [];
  const isOpen = suggestions.length > 0;

  function syncTrigger(input: HTMLInputElement) {
    const next = findEnvTrigger(input.value, caretOf(input));
    if (next?.prefix !== trigger?.prefix) setActiveIndex(0);
    setTrigger(next);
  }

  function close() {
    setTrigger(null);
  }

  function applySelection(name: string) {
    const input = inputRef.current;
    if (!input || !trigger) return;
    const next = applyEnvCompletion(input.value, trigger, name);
    onChange?.({
      target: { value: next.value },
      currentTarget: { value: next.value },
    } as React.ChangeEvent<HTMLInputElement>);
    close();
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(next.caret, next.caret);
    });
  }

  function handleListKey(e: React.KeyboardEvent<HTMLInputElement>): boolean {
    const count = suggestions.length;
    switch (e.key) {
      case "ArrowDown":
        setActiveIndex((i) => (i + 1) % count);
        break;
      case "ArrowUp":
        setActiveIndex((i) => (i - 1 + count) % count);
        break;
      case "Enter":
      case "Tab":
        applySelection(suggestions[activeIndex]?.key ?? suggestions[0].key);
        break;
      case "Escape":
        // Close only the list, not the panel/dialog hosting the input.
        e.stopPropagation();
        close();
        break;
      default:
        return false;
    }
    e.preventDefault();
    return true;
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (isOpen && handleListKey(e)) return;
    onKeyDown?.(e);
  }

  return (
    <div className="relative flex-1">
      <Input
        ref={inputRef}
        value={value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-activedescendant={
          isOpen ? envOptionId(listId, activeIndex) : undefined
        }
        onChange={(e) => {
          // Sync before notifying the parent — avoids a batching race.
          syncTrigger(e.target);
          onChange?.(e);
        }}
        onSelect={(e) => {
          syncTrigger(e.currentTarget);
          onSelect?.(e);
        }}
        onKeyDown={handleKeyDown}
        onBlur={(e) => {
          close();
          onBlur?.(e);
        }}
        className={cn("h-8 w-full font-mono text-xs", className)}
        {...props}
      />
      {isOpen ? (
        <EnvSuggestionList
          id={listId}
          anchorRef={inputRef}
          options={suggestions}
          activeIndex={activeIndex}
          onHover={setActiveIndex}
          onPick={applySelection}
        />
      ) : null}
    </div>
  );
});
