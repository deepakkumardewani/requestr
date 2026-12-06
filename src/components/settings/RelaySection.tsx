"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { DESTRUCTIVE_BUTTON_CONTRAST_CLASS } from "@/app/settings/constants";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  RELAY_DEFAULT_MAX_STEPS,
  RELAY_MAX_MAX_STEPS,
  RELAY_MIN_MAX_STEPS,
  RELAY_WORKSPACE_ID,
} from "@/lib/relay/constants";
import {
  getPermissionOption,
  isRelayPermissionMode,
  RELAY_PERMISSION_OPTIONS,
} from "@/lib/relay/permission";
import { clearAll } from "@/lib/relay/threadDb";
import { useRelayPermissionStore } from "@/stores/useRelayPermissionStore";
import { useRelayStore } from "@/stores/useRelayStore";
import { RelayMaxStepsInput } from "./RelayMaxStepsInput";

const EXPLAINER_ITEMS = ["sees", "hidden", "stored"] as const;

type SettingRowProps = {
  id: string;
  label: string;
  description: string;
  children: React.ReactNode;
};

function SettingRow({ id, label, description, children }: SettingRowProps) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <Label htmlFor={id} className="text-sm">
          {label}
        </Label>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  );
}

export function RelaySection() {
  const t = useTranslations("relay.settings");
  const tRoot = useTranslations("relay");
  const enabled = useRelayStore((s) => s.enabled);
  const shareValues = useRelayStore((s) => s.shareValues);
  const setEnabled = useRelayStore((s) => s.setEnabled);
  const setShareValues = useRelayStore((s) => s.setShareValues);
  const maxSteps = useRelayStore((s) => s.maxSteps);
  const setMaxSteps = useRelayStore((s) => s.setMaxSteps);
  const permissionMode = useRelayPermissionStore((s) => s.mode);
  const setPermissionMode = useRelayPermissionStore((s) => s.setMode);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const permissionOption = getPermissionOption(permissionMode);
  const permissionCaution =
    permissionOption.tone === "caution"
      ? tRoot("permission.badge.caution")
      : null;

  async function handleClear() {
    try {
      await clearAll(RELAY_WORKSPACE_ID);
    } catch (error) {
      console.error("[relay] clearing history failed", { error });
      toast.error(t("clearHistory.error"));
      return;
    }
    // The open dock must not keep showing a thread that no longer exists.
    useRelayStore.getState().setActiveThreadId(null);
    setConfirmOpen(false);
    toast.success(t("clearHistory.success"));
  }

  return (
    <div
      className="max-w-lg space-y-6"
      data-testid="relay-settings"
      data-relay-enabled={enabled}
    >
      <div>
        <h2 className="text-base font-semibold">{t("title")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("description")}</p>
      </div>

      <div className="space-y-4 rounded-lg border p-4">
        <SettingRow
          id="relay-enabled"
          label={t("enabled.label")}
          description={t("enabled.description")}
        >
          <Switch
            id="relay-enabled"
            data-testid="relay-enabled-switch"
            checked={enabled}
            onCheckedChange={(value) => {
              setEnabled(value);
              track("setting_changed", {
                setting_id: "relay_enabled",
                value_kind: "bool",
              });
            }}
          />
        </SettingRow>

        <SettingRow
          id="relay-permission"
          label={tRoot("permission.settingsLabel")}
          description={[
            tRoot(permissionOption.descriptionKey),
            permissionCaution,
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <Select
            disabled={!enabled}
            value={permissionMode}
            onValueChange={(value) => {
              if (isRelayPermissionMode(value)) setPermissionMode(value);
            }}
          >
            <SelectTrigger
              id="relay-permission"
              className="w-44"
              data-testid="relay-permission-select"
            >
              <SelectValue>{tRoot(permissionOption.labelKey)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {RELAY_PERMISSION_OPTIONS.map((option) => (
                <SelectItem key={option.mode} value={option.mode}>
                  {tRoot(option.labelKey)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>

        <SettingRow
          id="relay-share-values"
          label={t("shareValues.label")}
          description={t("shareValues.description")}
        >
          <Switch
            id="relay-share-values"
            data-testid="relay-share-values-switch"
            checked={shareValues}
            disabled={!enabled}
            onCheckedChange={setShareValues}
          />
        </SettingRow>

        <SettingRow
          id="relay-max-steps"
          label={t("maxSteps.label")}
          description={t("maxSteps.description", {
            min: RELAY_MIN_MAX_STEPS,
            max: RELAY_MAX_MAX_STEPS,
            default: RELAY_DEFAULT_MAX_STEPS,
          })}
        >
          <RelayMaxStepsInput
            id="relay-max-steps"
            value={maxSteps}
            disabled={!enabled}
            onCommit={setMaxSteps}
          />
        </SettingRow>

        <SettingRow
          id="relay-clear-history"
          label={t("clearHistory.label")}
          description={t("clearHistory.description")}
        >
          <Button
            id="relay-clear-history"
            variant="destructive"
            size="sm"
            className={DESTRUCTIVE_BUTTON_CONTRAST_CLASS}
            data-testid="relay-clear-history-btn"
            onClick={() => setConfirmOpen(true)}
          >
            {t("clearHistory.button")}
          </Button>
        </SettingRow>
      </div>

      <div className="rounded-lg border p-4" data-testid="relay-explainer">
        <h3 className="text-sm font-medium">{t("explainer.title")}</h3>
        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
          {EXPLAINER_ITEMS.map((item) => (
            <li key={item}>{t(`explainer.${item}`)}</li>
          ))}
        </ul>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("clearHistory.confirmTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t("clearHistory.confirmDescription")}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              {t("clearHistory.cancel")}
            </Button>
            <Button
              variant="destructive"
              data-testid="relay-clear-history-confirm"
              onClick={() => void handleClear()}
            >
              {t("clearHistory.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
