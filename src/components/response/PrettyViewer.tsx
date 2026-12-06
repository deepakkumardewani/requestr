"use client";

import { Copy, KeyRound, Route } from "lucide-react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { MAX_RESPONSE_DISPLAY_BYTES } from "@/lib/constants";
import { valueToClipboardText } from "@/lib/jsonValueLookup";
import { useUIStore } from "@/stores/useUIStore";
import { type JsonValueTarget, jsonValueActions } from "./jsonValueActions";
import { RawViewer } from "./RawViewer";
import { SetEnvVariableDialog } from "./SetEnvVariableDialog";

const CodeEditor = dynamic(() => import("@/components/request/CodeEditor"), {
  ssr: false,
});

type PrettyViewerProps = {
  body: string;
  contentType?: string;
};

export function PrettyViewer({ body, contentType = "" }: PrettyViewerProps) {
  const t = useTranslations("response");
  const et = useTranslations("errors");
  const wordWrap = useUIStore((state) => state.responseWordWrap);
  const [contextTarget, setContextTarget] = useState<JsonValueTarget | null>(
    null,
  );
  const [envDialogOpen, setEnvDialogOpen] = useState(false);

  async function copyText(text: string, successMessage: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(successMessage);
    } catch {
      toast.error(et("failedToCopy"));
    }
  }

  // The CodeMirror extension is read once at editor creation, so it calls
  // through a ref to always reach the latest translations and handlers.
  const copyValueRef = useRef<(target: JsonValueTarget) => void>(() => {});
  copyValueRef.current = (target) => {
    void copyText(
      valueToClipboardText(target.source),
      t("valueMenu.valueCopied"),
    );
  };
  const extension = useMemo(
    () =>
      jsonValueActions({
        copyLabel: t("valueMenu.copyValue"),
        onCopyValue: (target) => copyValueRef.current(target),
        onContextTarget: setContextTarget,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- created once; handlers go through refs
    [],
  );

  const bytes = useMemo(() => new TextEncoder().encode(body).length, [body]);

  const isJson = useMemo(() => {
    if (bytes > MAX_RESPONSE_DISPLAY_BYTES) return false;
    if (contentType.includes("json")) return true;
    try {
      JSON.parse(body);
      return true;
    } catch {
      return false;
    }
  }, [body, contentType, bytes]);

  const displayBody = useMemo(() => {
    if (bytes > MAX_RESPONSE_DISPLAY_BYTES) return body;
    if (!isJson) return body;
    try {
      return JSON.stringify(JSON.parse(body), null, 2);
    } catch {
      return body;
    }
  }, [body, isJson, bytes]);

  if (bytes > MAX_RESPONSE_DISPLAY_BYTES) {
    return <RawViewer body={body} />;
  }

  const editor = (
    <CodeEditor
      value={displayBody}
      language={isJson ? "json" : "text"}
      readOnly
      lineWrapping={wordWrap}
      extensions={isJson ? extension : undefined}
    />
  );

  if (!isJson) {
    return (
      <div className="h-full" data-testid="response-pretty-viewer">
        {editor}
      </div>
    );
  }

  return (
    <div className="h-full" data-testid="response-pretty-viewer">
      <ContextMenu>
        <ContextMenuTrigger className="block h-full">
          {editor}
        </ContextMenuTrigger>
        <ContextMenuContent data-testid="json-value-menu">
          <ContextMenuItem
            disabled={!contextTarget}
            data-testid="json-menu-copy-value"
            onClick={() => contextTarget && copyValueRef.current(contextTarget)}
          >
            <Copy />
            {t("valueMenu.copyValue")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!contextTarget}
            data-testid="json-menu-copy-path"
            onClick={() =>
              contextTarget &&
              void copyText(contextTarget.path, t("valueMenu.pathCopied"))
            }
          >
            <Route />
            {t("valueMenu.copyPath")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!contextTarget}
            data-testid="json-menu-set-env"
            onClick={() => setEnvDialogOpen(true)}
          >
            <KeyRound />
            {t("valueMenu.setEnv")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <SetEnvVariableDialog
        open={envDialogOpen}
        onOpenChange={setEnvDialogOpen}
        target={contextTarget}
        value={
          envDialogOpen && contextTarget
            ? valueToClipboardText(contextTarget.source)
            : ""
        }
      />
    </div>
  );
}
