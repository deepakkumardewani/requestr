"use client";

import { LayoutTemplate } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { METHOD_BADGE_CLASSES } from "@/lib/constants";
import { REQUEST_TEMPLATES, templateToTabState } from "@/lib/requestTemplates";
import { useTabsStore } from "@/stores/useTabsStore";

type TemplateGalleryModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function TemplateGalleryModal({
  open,
  onOpenChange,
}: TemplateGalleryModalProps) {
  const openTab = useTabsStore((s) => s.openTab);

  function handleSelectTemplate(templateId: string) {
    const template = REQUEST_TEMPLATES.find((t) => t.id === templateId);
    if (!template) return;
    openTab(templateToTabState(template));
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <LayoutTemplate className="h-4 w-4" />
            New from Template
          </DialogTitle>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3 pt-2">
          {REQUEST_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              className="group flex flex-col gap-2 rounded-lg border bg-card p-4 text-left transition-colors hover:border-primary/50 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => handleSelectTemplate(template.id)}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-medium leading-tight">
                  {template.name}
                </span>
                <Badge
                  className={`shrink-0 rounded px-1.5 py-0 text-[10px] font-semibold uppercase ${METHOD_BADGE_CLASSES[template.method] ?? ""}`}
                  variant="secondary"
                >
                  {template.method}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {template.description}
              </p>
              <p className="truncate text-[11px] text-muted-foreground font-mono">
                {template.url}
              </p>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
