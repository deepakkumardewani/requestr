"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import {
  clampRelayMaxSteps,
  RELAY_MAX_MAX_STEPS,
  RELAY_MIN_MAX_STEPS,
} from "@/lib/relay/constants";

type RelayMaxStepsInputProps = {
  id: string;
  value: number;
  disabled: boolean;
  onCommit: (value: number) => void;
};

/**
 * Edits as free text so a number can be retyped, and commits a clamped value on
 * blur or Enter; an empty or invalid entry reverts to the saved setting.
 */
export function RelayMaxStepsInput({
  id,
  value,
  disabled,
  onCommit,
}: RelayMaxStepsInputProps) {
  const [draft, setDraft] = useState<string | null>(null);

  function commit() {
    if (draft === null) return;
    const parsed = draft.trim() === "" ? value : clampRelayMaxSteps(draft);
    setDraft(null);
    if (parsed !== value) onCommit(parsed);
  }

  return (
    <Input
      id={id}
      type="number"
      inputMode="numeric"
      min={RELAY_MIN_MAX_STEPS}
      max={RELAY_MAX_MAX_STEPS}
      step={1}
      className="w-20 tabular-nums"
      data-testid="relay-max-steps-input"
      disabled={disabled}
      value={draft ?? String(value)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}
