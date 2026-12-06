"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toEnvVarName, upsertEnvVariable } from "@/lib/envVarName";
import { lastKeySegment } from "@/lib/jsonValueLookup";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";
import type { JsonValueTarget } from "./jsonValueActions";

const ENV_VAR_NAME_PATTERN = /^[\w.]+$/;

type SetEnvVariableDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: JsonValueTarget | null;
  /** Text to store, already unquoted/stringified by the caller. */
  value: string;
};

export function SetEnvVariableDialog({
  open,
  onOpenChange,
  target,
  value,
}: SetEnvVariableDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="set-env-dialog">
        {target && (
          <SetEnvVariableForm
            target={target}
            value={value}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type FormProps = {
  target: JsonValueTarget;
  value: string;
  onDone: () => void;
};

/** Mounted only while the dialog is open, so every open starts from fresh defaults. */
function SetEnvVariableForm({ target, value, onDone }: FormProps) {
  const t = useTranslations("response.envVar");
  const environments = useEnvironmentsStore((s) => s.environments);
  const activeEnvId = useEnvironmentsStore((s) => s.activeEnvId);
  const updateEnv = useEnvironmentsStore((s) => s.updateEnv);

  const [name, setName] = useState(() =>
    toEnvVarName(lastKeySegment(target.segments) ?? ""),
  );
  const [envId, setEnvId] = useState(
    () =>
      environments.find((e) => e.id === activeEnvId)?.id ??
      environments[0]?.id ??
      "",
  );
  const [isSecret, setIsSecret] = useState(false);

  const env = environments.find((e) => e.id === envId);
  const trimmedName = name.trim();
  const isNameValid = ENV_VAR_NAME_PATTERN.test(trimmedName);
  const willOverwrite = Boolean(
    env?.variables.some((v) => v.key === trimmedName),
  );
  const canSave = Boolean(env) && isNameValid;

  function handleSave() {
    if (!env || !isNameValid) return;
    updateEnv(env.id, {
      variables: upsertEnvVariable(env.variables, {
        key: trimmedName,
        value,
        isSecret,
      }),
    });
    toast.success(t("saved", { name: trimmedName, env: env.name }));
    onDone();
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        handleSave();
      }}
    >
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>
          {t("description", { path: target.path })}
        </DialogDescription>
      </DialogHeader>

      {environments.length === 0 ? (
        <p
          className="text-xs text-muted-foreground"
          data-testid="set-env-no-environments"
        >
          {t("noEnvironments")}
        </p>
      ) : (
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="set-env-name">{t("name")}</Label>
            <Input
              id="set-env-name"
              data-testid="set-env-name"
              className="font-mono"
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={!isNameValid}
              autoFocus
            />
            {!isNameValid && (
              <p className="text-xs text-destructive">{t("invalidName")}</p>
            )}
          </div>

          <div className="grid gap-1.5">
            <Label>{t("environment")}</Label>
            <Select
              value={envId}
              onValueChange={(next) => next && setEnvId(next)}
            >
              <SelectTrigger
                className="w-full"
                data-testid="set-env-target"
                aria-label={t("environment")}
              >
                <SelectValue>
                  {env &&
                    (env.id === activeEnvId
                      ? t("active", { name: env.name })
                      : env.name)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {environments.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.id === activeEnvId
                      ? t("active", { name: option.name })
                      : option.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="set-env-secret"
              data-testid="set-env-secret"
              checked={isSecret}
              onCheckedChange={(checked) => setIsSecret(checked === true)}
            />
            <Label htmlFor="set-env-secret" className="text-xs font-normal">
              {t("secret")}
            </Label>
          </div>

          {willOverwrite && env && (
            <p
              role="alert"
              data-testid="set-env-overwrite-warning"
              className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400"
            >
              {t("overwrite", { name: trimmedName, env: env.name })}
            </p>
          )}
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {t("cancel")}
        </Button>
        <Button type="submit" disabled={!canSave} data-testid="set-env-save">
          {t("save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
