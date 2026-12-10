"use client";

import {
  BrainIcon,
  CheckIcon,
  GaugeIcon,
  type LucideIcon,
  ZapIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  RELAY_PRESETS,
  RELAY_TOUCH_TARGET_STYLE,
  type RelayPreset,
} from "@/lib/relay/constants";
import { isRadioNavKey, nextRadioIndex } from "@/lib/relay/permission";
import { cn } from "@/lib/utils";
import { useRelayStore } from "@/stores/useRelayStore";

const ICONS: Record<RelayPreset, LucideIcon> = {
  fast: ZapIcon,
  balanced: GaugeIcon,
  deep: BrainIcon,
};

const RECOMMENDED_PRESET: RelayPreset = "balanced";

type ReasoningPickerProps = { touchTargets?: boolean };

/** Composer chip after the shield: shows the answer-quality preset and opens the three-way choice. */
export function ReasoningPicker({
  touchTargets = false,
}: ReasoningPickerProps) {
  const t = useTranslations("relay");
  const preset = useRelayStore((s) => s.preset);
  const setPreset = useRelayStore((s) => s.setPreset);
  const [open, setOpen] = useState(false);
  const Icon = ICONS[preset];
  const name = t(`reasoning.option.${preset}.label`);
  const tooltip = t("reasoning.triggerTooltip", { name });

  function choose(next: RelayPreset) {
    setPreset(next);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              type="button"
              aria-label={tooltip}
              data-preset={preset}
              data-testid="relay-reasoning-trigger"
              className={cn(
                buttonVariants({ variant: "ghost", size: "sm" }),
                "h-9 shrink-0 gap-1.5 px-2.5 text-muted-foreground transition-[background-color,color,scale] duration-150 active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100",
              )}
              style={touchTargets ? RELAY_TOUCH_TARGET_STYLE : undefined}
            />
          }
        >
          <Icon
            key={`icon-${preset}`}
            aria-hidden
            className="size-4 animate-in fade-in zoom-in-90 duration-200 ease-out motion-reduce:animate-none"
          />
          <span
            key={`label-${preset}`}
            data-testid="relay-reasoning-label"
            className={cn(
              "animate-in fade-in slide-in-from-bottom-0.5 text-xs font-medium duration-200 ease-out motion-reduce:animate-none",
              // Pointer docks have 36px buttons and room for the label; touch sheets collapse when tight.
              touchTargets ? "hidden @min-[20rem]/composer:inline" : "inline",
            )}
          >
            {name}
          </span>
        </TooltipTrigger>
        <TooltipContent>{tooltip}</TooltipContent>
      </Tooltip>
      <PopoverContent
        side="top"
        align="start"
        className="w-72 max-w-(--available-width) gap-2"
        data-testid="relay-reasoning-popover"
      >
        <PopoverTitle className="px-1 text-sm">
          {t("reasoning.title")}
        </PopoverTitle>
        <PresetRadioGroup preset={preset} open={open} onChoose={choose} />
      </PopoverContent>
    </Popover>
  );
}

type GroupProps = {
  preset: RelayPreset;
  open: boolean;
  onChoose: (preset: RelayPreset) => void;
};

/** Hand-built radiogroup, same keyboard model as the approval picker. */
function PresetRadioGroup({ preset, open, onChoose }: GroupProps) {
  const t = useTranslations("relay");
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [focused, setFocused] = useState(preset);

  useEffect(() => {
    if (open) setFocused(preset);
  }, [open, preset]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!isRadioNavKey(event.key)) return;
    event.preventDefault();
    const index = RELAY_PRESETS.indexOf(focused);
    const next = nextRadioIndex(event.key, index, RELAY_PRESETS.length);
    setFocused(RELAY_PRESETS[next]);
    rowRefs.current[next]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label={t("reasoning.groupLabel")}
      data-testid="relay-reasoning-group"
      className="flex flex-col gap-1"
      onKeyDown={handleKeyDown}
    >
      {RELAY_PRESETS.map((value, index) => (
        <PresetRow
          key={value}
          ref={(node) => {
            rowRefs.current[index] = node;
          }}
          value={value}
          checked={value === preset}
          tabStop={value === focused}
          onChoose={onChoose}
        />
      ))}
    </div>
  );
}

type RowProps = {
  value: RelayPreset;
  checked: boolean;
  tabStop: boolean;
  onChoose: (preset: RelayPreset) => void;
  ref: (node: HTMLButtonElement | null) => void;
};

function PresetRow({ value, checked, tabStop, onChoose, ref }: RowProps) {
  const t = useTranslations("relay");
  const Icon = ICONS[value];
  return (
    <button
      ref={ref}
      type="button"
      role="radio"
      aria-checked={checked}
      tabIndex={tabStop ? 0 : -1}
      data-testid={`relay-reasoning-option-${value}`}
      className={cn(
        "flex w-full items-start gap-2 rounded-md border border-transparent p-2 text-left outline-none transition-[background-color,border-color,scale] duration-150 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100",
        checked && "border-border bg-accent/60",
      )}
      onClick={() => onChoose(value)}
      onKeyDown={(event) => {
        if (event.key === " " || event.key === "Enter") {
          event.preventDefault();
          onChoose(value);
        }
      }}
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
          {t(`reasoning.option.${value}.label`)}
          {value === RECOMMENDED_PRESET ? (
            <span
              data-testid="relay-reasoning-recommended"
              className="text-xs font-normal text-muted-foreground"
            >
              {t("reasoning.recommended")}
            </span>
          ) : null}
        </span>
        <span className="block text-xs text-muted-foreground">
          {t(`reasoning.option.${value}.description`)}
        </span>
      </span>
      <CheckIcon
        aria-hidden
        className={cn("mt-0.5 size-4 shrink-0", !checked && "invisible")}
      />
    </button>
  );
}
