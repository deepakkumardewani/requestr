"use client";

import { RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { track } from "@/lib/analytics/adapter";
import {
  type ConsentReason,
  readConsentEnv,
  resolveConsent,
} from "@/lib/analytics/consent";
import { useReplayTour } from "@/lib/tour/useReplayTour";
import { useAnalyticsStore } from "@/stores/useAnalyticsStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import {
  MAX_CHAIN_CONCURRENCY,
  MIN_CHAIN_CONCURRENCY,
} from "@/stores/useUIStore";

type SettingsStore = ReturnType<typeof useSettingsStore.getState>;

const LOCALE_OPTIONS = [
  { value: "en", label: "English" },
  { value: "fr", label: "Français" },
  { value: "ja", label: "日本語" },
] as const;

type Props = {
  showHealthMonitor: boolean;
  showCodeGen: boolean;
  setSetting: SettingsStore["setSetting"];
  chainConcurrency: number;
  onChainConcurrencyChange: (concurrency: number) => void;
};

type FeatureRowProps = {
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
  disabled?: boolean;
};

/** Reasons the user (not the build) turned analytics off outside the toggle. */
const FORCED_OFF_MESSAGE_KEYS = {
  dnt: "general.analyticsForcedDnt",
  gpc: "general.analyticsForcedGpc",
} as const;

/** Browser signals are unavailable during SSR, so they are read after mount. */
function useConsentReason(toggleEnabled: boolean): ConsentReason | null {
  const [reason, setReason] = useState<ConsentReason | null>(null);
  useEffect(() => {
    setReason(resolveConsent(readConsentEnv(toggleEnabled)).reason);
  }, [toggleEnabled]);
  return reason;
}

function AnalyticsRow() {
  const t = useTranslations("settings");
  const enabled = useAnalyticsStore((s) => s.enabled);
  const setEnabled = useAnalyticsStore((s) => s.setEnabled);
  const reason = useConsentReason(enabled);
  const forcedKey =
    reason === "dnt" || reason === "gpc"
      ? FORCED_OFF_MESSAGE_KEYS[reason]
      : null;

  return (
    <div className="space-y-2">
      <FeatureRow
        label={t("general.analytics")}
        description={t("general.analyticsDescription")}
        checked={enabled && !forcedKey}
        disabled={forcedKey !== null}
        onCheckedChange={setEnabled}
      />
      {forcedKey && (
        <p
          className="text-xs text-muted-foreground"
          data-testid="analytics-consent-note"
        >
          {t(forcedKey)}
        </p>
      )}
    </div>
  );
}

function FeatureRow({
  label,
  description,
  checked,
  onCheckedChange,
  disabled,
}: FeatureRowProps) {
  return (
    <div className="flex items-center justify-between">
      <div>
        <Label className="text-sm">{label}</Label>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}

export function GeneralSection({
  showHealthMonitor,
  showCodeGen,
  setSetting,
  chainConcurrency,
  onChainConcurrencyChange,
}: Props) {
  const t = useTranslations("settings");
  const replayTour = useReplayTour();
  const locale = useSettingsStore((s) => s.locale);
  const autoLayoutOnOpen = useSettingsStore((s) => s.autoLayoutOnOpen);
  const confirmCloseUnsavedTabs = useSettingsStore(
    (s) => s.confirmCloseUnsavedTabs,
  );

  return (
    <div className="max-w-lg space-y-6">
      <h2 className="text-base font-semibold">{t("general.title")}</h2>

      <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
        <div>
          <Label className="text-sm">{t("language.title")}</Label>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("language.description")}
          </p>
        </div>
        <Select
          value={locale}
          onValueChange={(value) => {
            if (value === locale) return;
            setSetting(
              "locale",
              value as (typeof LOCALE_OPTIONS)[number]["value"],
            );
            track("setting_changed", {
              setting_id: "locale",
              value_kind: "enum",
            });
          }}
        >
          <SelectTrigger
            className="w-40"
            data-testid="language-select"
            aria-label={t("language.title")}
          >
            <SelectValue>
              {LOCALE_OPTIONS.find((o) => o.value === locale)?.label}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {LOCALE_OPTIONS.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-lg border p-4">
        <h3 className="text-sm font-medium">{t("general.features")}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("general.featuresDescription")}
        </p>
        <div className="mt-3 space-y-3">
          <FeatureRow
            label={t("general.healthIndicators")}
            description={t("general.healthIndicatorsDescription")}
            checked={showHealthMonitor}
            onCheckedChange={(v) => setSetting("showHealthMonitor", v)}
          />
          <FeatureRow
            label={t("general.codeGenPanel")}
            description={t("general.codeGenPanelDescription")}
            checked={showCodeGen}
            onCheckedChange={(v) => setSetting("showCodeGen", v)}
          />
        </div>
      </div>

      <div className="rounded-lg border p-4">
        <h3 className="text-sm font-medium">{t("general.chainExecution")}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("general.chainExecutionDescription")}
        </p>
        <div className="mt-3 flex items-center justify-between">
          <Label htmlFor="chain-concurrency" className="text-sm">
            {t("general.chainConcurrency")}
          </Label>
          <Input
            id="chain-concurrency"
            data-testid="chain-concurrency-input"
            type="number"
            min={MIN_CHAIN_CONCURRENCY}
            max={MAX_CHAIN_CONCURRENCY}
            value={chainConcurrency}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              if (Number.isFinite(parsed)) onChainConcurrencyChange(parsed);
            }}
            className="w-20"
          />
        </div>
        <div className="mt-3">
          <FeatureRow
            label={t("general.autoLayoutOnOpen")}
            description={t("general.autoLayoutOnOpenDescription")}
            checked={autoLayoutOnOpen}
            onCheckedChange={(v) => setSetting("autoLayoutOnOpen", v)}
          />
        </div>
      </div>

      <div className="rounded-lg border p-4">
        <h3 className="text-sm font-medium">{t("general.tabs")}</h3>
        <div className="mt-3">
          <FeatureRow
            label={t("general.confirmCloseUnsavedTabs")}
            description={t("general.confirmCloseUnsavedTabsDescription")}
            checked={confirmCloseUnsavedTabs}
            onCheckedChange={(v) => setSetting("confirmCloseUnsavedTabs", v)}
          />
        </div>
      </div>

      <div className="rounded-lg border p-4">
        <h3 className="text-sm font-medium">{t("general.privacy")}</h3>
        <div className="mt-3">
          <AnalyticsRow />
        </div>
      </div>

      <div className="rounded-lg border p-4">
        <h3 className="text-sm font-medium">{t("general.help")}</h3>
        <div className="mt-3 flex items-center justify-between gap-4">
          <div>
            <Label className="text-sm">{t("general.restartTour")}</Label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t("general.restartTourDescription")}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            onClick={replayTour}
            data-testid="restart-tour-btn"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t("general.restartTour")}
          </Button>
        </div>
      </div>
    </div>
  );
}
