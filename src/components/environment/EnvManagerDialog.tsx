"use client";

import { Layers, MoreHorizontal, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { ConfirmDeleteDialog } from "@/components/common/ConfirmDeleteDialog";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";
import { useUIStore } from "@/stores/useUIStore";
import { EnvActionItems } from "./EnvActionsMenu";
import { EnvExportDialog } from "./EnvExportDialog";
import { EnvListPanel } from "./EnvListPanel";
import { EnvVariableTable } from "./EnvVariableTable";
import { useEnvActions } from "./useEnvActions";

export function EnvManagerDialog() {
  const t = useTranslations("environment");
  const { envManagerOpen, envManagerFocusEnvId, setEnvManagerOpen } =
    useUIStore();
  const { environments, activeEnvId } = useEnvironmentsStore();

  const [selectedEnvId, setSelectedEnvId] = useState<string | null>(null);

  // Sync selection when dialog opens
  useEffect(() => {
    if (envManagerOpen) {
      setSelectedEnvId(
        envManagerFocusEnvId ?? activeEnvId ?? environments[0]?.id ?? null,
      );
    }
  }, [envManagerOpen]);

  const selectedEnv = environments.find((e) => e.id === selectedEnvId) ?? null;

  return (
    <Dialog
      open={envManagerOpen}
      onOpenChange={(open) => !open && setEnvManagerOpen(false)}
    >
      <DialogContent
        data-testid="env-manager-dialog"
        className="h-[580px] max-w-4xl sm:max-w-4xl gap-0 overflow-hidden p-0"
        showCloseButton
      >
        {/* Visually hidden title for a11y */}
        <DialogTitle className="sr-only">{t("manageTitle")}</DialogTitle>

        <div className="flex h-full min-w-0 flex-col sm:flex-row">
          <EnvListPanel
            selectedEnvId={selectedEnvId}
            onSelect={setSelectedEnvId}
          />

          {selectedEnv ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {/* Env name — inline editable */}
              <EnvHeader env={selectedEnv} onSelect={setSelectedEnvId} />
              <EnvVariableTable env={selectedEnv} />
            </div>
          ) : (
            <EmptyState />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

type EnvHeaderProps = {
  env: { id: string; name: string };
  onSelect: (id: string) => void;
};

function EnvHeader({ env, onSelect }: EnvHeaderProps) {
  const t = useTranslations("environment");
  const { updateEnv, environments, activeEnvId } = useEnvironmentsStore();
  const { duplicate, activate, remove } = useEnvActions({
    selectedEnvId: env.id,
    onSelect,
  });
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [editing, setEditing] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const renameRequestedRef = useRef(false);
  const [draft, setDraft] = useState(env.name);

  // Keep draft in sync when env changes (e.g. renamed from list panel)
  useEffect(() => {
    if (!editing) setDraft(env.name);
  }, [env.name, editing]);

  // Focus and select the name as soon as the input mounts (pencil or menu).
  useEffect(() => {
    if (!editing) return;
    nameInputRef.current?.focus();
    nameInputRef.current?.select();
  }, [editing]);

  function startEditing() {
    renameRequestedRef.current = true;
    setDraft(env.name);
    setEditing(true);
  }

  function commit() {
    renameRequestedRef.current = false;
    updateEnv(env.id, { name: draft.trim() || t("defaultName") });
    setEditing(false);
  }

  return (
    <div className="group flex items-center gap-2 border-b px-4 py-2.5 pr-12">
      {editing ? (
        <input
          ref={nameInputRef}
          data-testid="env-name-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              renameRequestedRef.current = false;
              setEditing(false);
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-sm font-medium outline-none"
        />
      ) : (
        <button
          type="button"
          data-testid="env-name-display"
          className="flex min-w-0 items-center gap-1.5 text-left text-sm font-medium"
          onClick={startEditing}
        >
          <span className="truncate">{env.name}</span>
          <Pencil className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-40" />
        </button>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger
          data-testid="env-header-more-btn"
          aria-label={t("moreActions")}
          className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <MoreHorizontal className="h-4 w-4" />
        </DropdownMenuTrigger>
        {/* Hand focus to the name input when the menu closes into a rename, so the menu's focus-return does not steal it back. */}
        <DropdownMenuContent
          align="end"
          finalFocus={() => !renameRequestedRef.current}
        >
          <EnvActionItems
            variant="dropdown"
            isActive={activeEnvId === env.id}
            onRename={startEditing}
            onDuplicate={() => duplicate(env.id)}
            onExport={() => setExporting(true)}
            onSetActive={() => activate(env.id)}
            onDelete={() => setDeleting(true)}
          />
        </DropdownMenuContent>
      </DropdownMenu>

      <EnvExportDialog
        env={
          exporting ? (environments.find((e) => e.id === env.id) ?? null) : null
        }
        onClose={() => setExporting(false)}
      />
      <ConfirmDeleteDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t("deleteTitle")}
        description={t("deleteDescription", { name: env.name })}
        confirmLabel={t("deleteConfirm")}
        onConfirm={() => {
          remove(env.id);
          setDeleting(false);
        }}
      />
    </div>
  );
}

function EmptyState() {
  const t = useTranslations("environment");
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted-foreground">
      <Layers className="h-8 w-8 opacity-30" />
      <p className="text-xs">{t("addToGetStarted")}</p>
    </div>
  );
}
