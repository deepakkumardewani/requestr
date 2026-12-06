"use client";

import { Copy, Download, Pencil, Power, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ComponentType, ReactNode } from "react";
import {
  ContextMenuItem,
  ContextMenuSeparator,
} from "@/components/ui/context-menu";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

export type EnvMenuHandlers = {
  onRename: () => void;
  onDuplicate: () => void;
  onExport: () => void;
  onSetActive: () => void;
  onDelete: () => void;
};

type EnvActionItemsProps = EnvMenuHandlers & {
  variant: "dropdown" | "context";
  isActive: boolean;
};

type ItemProps = {
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  "data-testid"?: string;
};

/** The five per-environment actions, rendered for either menu primitive. */
export function EnvActionItems({
  variant,
  isActive,
  onRename,
  onDuplicate,
  onExport,
  onSetActive,
  onDelete,
}: EnvActionItemsProps) {
  const t = useTranslations();
  const Item = (
    variant === "dropdown" ? DropdownMenuItem : ContextMenuItem
  ) as ComponentType<ItemProps>;
  const Separator = (
    variant === "dropdown" ? DropdownMenuSeparator : ContextMenuSeparator
  ) as ComponentType;
  // Menu clicks must not select the row underneath.
  const run = (action: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    action();
  };

  return (
    <>
      <Item data-testid="env-item-rename-btn" onClick={run(onRename)}>
        <Pencil className="mr-2 h-3.5 w-3.5" />
        {t("common.rename")}
      </Item>
      <Item data-testid="env-item-duplicate-btn" onClick={run(onDuplicate)}>
        <Copy className="mr-2 h-3.5 w-3.5" />
        {t("environment.duplicate")}
      </Item>
      <Item data-testid="env-item-export-btn" onClick={run(onExport)}>
        <Download className="mr-2 h-3.5 w-3.5" />
        {t("environment.export")}
      </Item>
      <Item
        data-testid="env-item-activate-btn"
        disabled={isActive}
        onClick={run(onSetActive)}
      >
        <Power className="mr-2 h-3.5 w-3.5" />
        {isActive ? t("environment.active") : t("environment.setActive")}
      </Item>
      <Separator />
      <Item
        data-testid="env-item-delete-btn"
        className="text-destructive focus:text-destructive"
        onClick={run(onDelete)}
      >
        <Trash2 className="mr-2 h-3.5 w-3.5" />
        {t("common.delete")}
      </Item>
    </>
  );
}
