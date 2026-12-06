"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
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
import { downloadEnvironment } from "@/lib/environmentExport";
import { cn } from "@/lib/utils";
import type { EnvironmentModel } from "@/types";

type EnvExportDialogProps = {
  env: EnvironmentModel | null;
  onClose: () => void;
};

export function EnvExportDialog({ env, onClose }: EnvExportDialogProps) {
  const t = useTranslations("environment");
  const tc = useTranslations("common");
  const checkboxId = useId();
  const [includeSecrets, setIncludeSecrets] = useState(false);

  // Always start masked: opting in is per export, never remembered.
  useEffect(() => {
    if (env) setIncludeSecrets(false);
  }, [env]);

  const secretCount =
    env?.variables.filter(
      (v) => v.isSecret && (v.initialValue || v.currentValue),
    ).length ?? 0;
  const warn = includeSecrets && secretCount > 0;

  function handleExport() {
    if (!env) return;
    downloadEnvironment(env, { includeSecrets });
    toast.success(t("exportedToast", { name: env.name }));
    onClose();
  }

  return (
    <Dialog open={env !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="env-export-dialog" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("exportTitle")}</DialogTitle>
          <DialogDescription>
            {t("exportDescription", { name: env?.name ?? "" })}
          </DialogDescription>
        </DialogHeader>
        <div
          className={cn(
            "flex items-start gap-2.5 rounded-md border p-3 transition-colors",
            warn && "border-destructive/50 bg-destructive/5",
          )}
        >
          <Checkbox
            id={checkboxId}
            data-testid="env-export-include-secrets"
            checked={includeSecrets}
            onCheckedChange={(checked) => setIncludeSecrets(checked === true)}
            className="mt-0.5"
          />
          <label htmlFor={checkboxId} className="cursor-pointer text-sm">
            <span className="font-medium">{t("includeSecrets")}</span>
            <span
              data-testid="env-export-hint"
              className={cn(
                "mt-0.5 block text-xs",
                warn ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {warn
                ? t("includeSecretsWarning", { count: secretCount })
                : t("includeSecretsHint")}
            </span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>
            {tc("cancel")}
          </Button>
          <Button
            size="sm"
            data-testid="env-export-confirm"
            onClick={handleExport}
          >
            {t("exportConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
