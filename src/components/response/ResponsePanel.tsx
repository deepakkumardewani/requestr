"use client";

import {
  AlertTriangle,
  Braces,
  Copy,
  Download,
  FileCode2,
  GitCompare,
  Loader2,
  Network,
  Settings2,
  Sparkles,
  Trash2,
  WrapText,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { OpenInRelayButton } from "@/components/relay/OpenInRelayButton";
import { CodeGenPanel } from "@/components/request/CodeGenPanel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { useAI } from "@/hooks/useAI";
import { formatLogLine } from "@/lib/consoleFormat";
import { formatJson } from "@/lib/jsonDiff";
import {
  estimateHeaderBlockBytes,
  estimateHttpTabRequestBytes,
} from "@/lib/responseMetrics";
import { cn, formatBytes, formatDuration } from "@/lib/utils";
import { useDataSchemaStore } from "@/stores/useDataSchemaStore";
import { useJsonCompareStore } from "@/stores/useJsonCompareStore";
import { useJsonVisualizeStore } from "@/stores/useJsonVisualizeStore";
import { useResponseStore } from "@/stores/useResponseStore";
import { useTabsStore } from "@/stores/useTabsStore";
import { useTransformStore } from "@/stores/useTransformStore";
import { useUIStore } from "@/stores/useUIStore";
import type { ResponseData } from "@/types";
import { AssertionsTab } from "./AssertionsTab";
import { ConsoleViewer } from "./ConsoleViewer";
import { DataSchemaDialog } from "./DataSchemaDialog";
import { ErrorExplainer } from "./ErrorExplainer";
import { HeadersViewer } from "./HeadersViewer";
import { PreviewFrame } from "./PreviewFrame";
import { TimingWaterfall } from "./TimingWaterfall";
import { TransformPlayground } from "./TransformPlayground";

const PrettyViewer = dynamic(
  () => import("./PrettyViewer").then((m) => ({ default: m.PrettyViewer })),
  { ssr: false },
);
const RawViewer = dynamic(
  () => import("./RawViewer").then((m) => ({ default: m.RawViewer })),
  { ssr: false },
);

type ResponsePanelProps = {
  tabId: string;
  onSendForce: () => void;
};

type UnresolvedVarsBannerProps = {
  vars: string[];
  onSendAnyway: () => void;
  onDismiss: () => void;
  onFix: () => void;
};

function UnresolvedVarsBanner({
  vars,
  onSendAnyway,
  onDismiss,
  onFix,
}: UnresolvedVarsBannerProps) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 border-b border-warning/30 bg-warning/10 px-3 py-2.5 text-xs"
      data-testid="unresolved-vars-banner"
    >
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
      <div className="flex-1 min-w-0">
        <p className="text-xs font-semibold text-warning uppercase tracking-wide">
          Unresolved variables
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {vars.map((v) => (
            <code
              key={v}
              className="mr-1 rounded bg-warning/10 px-1 font-mono text-warning"
            >
              {`{{${v}}}`}
            </code>
          ))}
        </p>
        <div className="mt-2 flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-6 text-[11px] border-warning/40 hover:bg-warning/10"
            onClick={onSendAnyway}
          >
            Send anyway
          </Button>
          <button
            type="button"
            onClick={onFix}
            className="flex items-center gap-1 rounded-sm text-[11px] whitespace-nowrap text-warning hover:underline dark:text-warning focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
          >
            <Settings2 className="h-3 w-3" />
            Fix in Environment Manager
          </button>
        </div>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 rounded-sm text-muted-foreground transition-colors duration-150 hover:text-foreground motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
        aria-label="Dismiss"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

const SESSION_STORAGE_SEED_KEY = "json-compare-seed-left";

// Stable empty array — prevents Zustand selector from returning a new reference
// each render when the tabId has no assertion results yet (which would cause an
// infinite loop via the "getSnapshot should be cached" React invariant).
const EMPTY_ASSERTION_RESULTS: import("@/types/chain").AssertionResult[] = [];

// Stable empty array — same pattern as EMPTY_ASSERTION_RESULTS above.
// Without this, `?? []` in the selector creates a new reference every render,
// causing React's useSyncExternalStore to schedule immediate re-renders (infinite loop).
const EMPTY_UNRESOLVED_VARS: string[] = [];

type ViewMode = "pretty" | "raw" | "preview";

type ResponseTab =
  | "response"
  | "headers"
  | "timing"
  | "console"
  | "tests"
  | "transform"
  | "code";

type TabIndicator = "neutral" | "pass" | "fail";

const TAB_INDICATOR_CLASS: Record<TabIndicator, string> = {
  neutral: "bg-muted-foreground",
  pass: "bg-success",
  fail: "bg-destructive",
};

type ResponseTabTriggerProps = {
  value: ResponseTab;
  label: string;
  count?: number;
  indicator?: TabIndicator;
};

function ResponseTabTrigger({
  value,
  label,
  count,
  indicator,
}: ResponseTabTriggerProps) {
  return (
    <TabsTrigger
      value={value}
      data-testid={`response-tab-${value}`}
      className="h-7 shrink-0 flex-none gap-1 rounded-none border-b-2 border-transparent px-3 text-xs transition-colors duration-150 motion-reduce:transition-none data-active:border-b-theme-accent data-active:bg-transparent data-active:text-theme-accent-text data-active:shadow-none group-data-[variant=default]/tabs-list:data-active:shadow-none data-active:hover:text-theme-accent-text dark:data-active:hover:text-theme-accent-text dark:data-active:border-transparent dark:data-active:border-b-theme-accent dark:data-active:bg-transparent dark:data-active:text-theme-accent-text"
    >
      {label}
      {count !== undefined && (
        <span className="text-xs text-muted-foreground">({count})</span>
      )}
      {indicator && (
        <span
          data-testid={`response-tab-${value}-indicator`}
          data-indicator={indicator}
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            TAB_INDICATOR_CLASS[indicator],
          )}
        />
      )}
    </TabsTrigger>
  );
}

function detectViewMode(contentType: string): ViewMode {
  if (contentType.includes("text/html")) return "preview";
  if (contentType.includes("text/plain")) return "raw";
  return "pretty";
}

function formatTimingMs(ms: number): string {
  return `${Math.round(ms * 100) / 100} ms`;
}

function TimingDetailTooltip({ response }: { response: ResponseData }) {
  const t = useTranslations("response");
  const timing = response.timing;
  const total = timing?.total ?? response.duration;

  const rows: { label: string; value: number | null }[] = timing
    ? [
        { label: t("timing.dns"), value: timing.dns },
        { label: t("timing.tcp"), value: timing.tcp },
        { label: t("timing.tls"), value: timing.tls },
        { label: t("timing.ttfb"), value: timing.ttfb },
        { label: t("timing.download"), value: timing.download },
      ]
    : [{ label: t("timing.total"), value: response.duration }];

  const denom = total > 0 ? total : 1;

  return (
    <div className="w-72 space-y-2 p-1" data-testid="response-timing-tooltip">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t("timing.title")}
      </p>
      <div className="space-y-1.5">
        {rows.map((row) => {
          const v = row.value;
          const pct =
            v !== null && v > 0 ? Math.min(100, (v / denom) * 100) : 0;
          return (
            <div
              key={row.label}
              className="grid grid-cols-[1fr_auto] gap-x-2 text-xs"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">{row.label}</span>
                </div>
                {v !== null && v > 0 && (
                  <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-success/15">
                    <div
                      className="h-full rounded-full bg-success/80"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>
              <span
                className={cn(
                  "shrink-0 tabular-nums",
                  v === null ? "text-muted-foreground" : "text-success",
                )}
              >
                {v === null ? "—" : formatTimingMs(v)}
              </span>
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between border-t border-border pt-1.5 text-xs">
        <span className="text-muted-foreground">{t("timing.total")}</span>
        <span className="font-medium tabular-nums text-success">
          {formatTimingMs(total)}
        </span>
      </div>
    </div>
  );
}

function SizeDetailTooltip({
  response,
  tabId,
}: {
  response: ResponseData;
  tabId: string;
}) {
  const { tabs } = useTabsStore();
  const tab = tabs.find((t) => t.tabId === tabId);
  const t = useTranslations("response");

  const respHeaders = estimateHeaderBlockBytes(response.headers);
  const respBody = response.size;
  const respTotal = respHeaders + respBody;

  let reqHeaders = 0;
  let reqBody = 0;
  if (tab?.type === "http") {
    const est = estimateHttpTabRequestBytes(tab);
    reqHeaders = est.headers;
    reqBody = est.body;
  }
  const reqTotal = reqHeaders + reqBody;

  function Row({
    label,
    value,
    muted,
  }: {
    label: string;
    value: number;
    muted?: boolean;
  }) {
    return (
      <div
        className={cn(
          "flex items-center justify-between text-[11px]",
          muted ? "text-muted-foreground" : "text-foreground",
        )}
      >
        <span>{label}</span>
        <span className="tabular-nums">{formatBytes(value)}</span>
      </div>
    );
  }

  function SectionHeader({
    title,
    total,
    accent,
  }: {
    title: string;
    total: number;
    accent: boolean;
  }) {
    return (
      <div
        className={cn(
          "flex items-center justify-between text-[11px] font-medium",
          accent ? "text-success" : "text-muted-foreground",
        )}
      >
        <span>{title}</span>
        <span className="tabular-nums">{formatBytes(total)}</span>
      </div>
    );
  }

  return (
    <div className="w-72 space-y-2 p-1" data-testid="response-size-tooltip">
      <div className="space-y-1">
        <SectionHeader
          title={t("size.responseSize")}
          total={respTotal}
          accent
        />
        <Row label={t("size.body")} value={respBody} />
        <Row label={t("size.headers")} value={respHeaders} />
      </div>
      <div className="space-y-1 border-t border-border pt-2">
        <SectionHeader
          title={t("size.requestSize")}
          total={reqTotal}
          accent={false}
        />
        <Row label={t("size.body")} value={reqBody} muted />
        <Row label={t("size.headers")} value={reqHeaders} muted />
      </div>
      <p className="border-t border-border pt-2 text-xs text-muted-foreground">
        {t("size.disclaimer")}
      </p>
    </div>
  );
}

export function ResponsePanel({ tabId, onSendForce }: ResponsePanelProps) {
  const router = useRouter();
  const [summary, setSummary] = useState<string | null>(null);
  const [activeResponseTab, setActiveResponseTab] =
    useState<ResponseTab>("response");
  const [viewMode, setViewMode] = useState<ViewMode>("pretty");
  const {
    run: summarize,
    loading: summarizeLoading,
    reset: resetSummary,
  } = useAI<{ summary: string }>("summarize-response");
  const {
    responses,
    loading,
    errors,
    scriptLogs,
    clearResponse,
    setUnresolvedVars,
  } = useResponseStore();
  const unresolvedVarsList = useResponseStore(
    (s) => s.unresolvedVars[tabId] ?? EMPTY_UNRESOLVED_VARS,
  );

  const { setEnvManagerOpen } = useUIStore();
  const wordWrap = useUIStore((s) => s.responseWordWrap);
  const setResponseWordWrap = useUIStore((s) => s.setResponseWordWrap);
  const hydrateResponsePreferences = useUIStore(
    (s) => s.hydrateResponsePreferences,
  );
  useEffect(() => {
    hydrateResponsePreferences();
  }, [hydrateResponsePreferences]);

  const { tabs } = useTabsStore();
  const activeTab = tabs.find((t) => t.tabId === tabId);
  const assertionResults = useResponseStore(
    (s) => s.assertionResults[tabId] ?? EMPTY_ASSERTION_RESULTS,
  );

  const response = responses[tabId] ?? null;
  const isLoading = loading[tabId] ?? false;
  const error = errors[tabId] ?? null;
  const tabLogs = scriptLogs[tabId] ?? [];
  const consoleIndicator: TabIndicator | undefined =
    tabLogs.length === 0
      ? undefined
      : tabLogs.some((line) => formatLogLine(line).level === "error")
        ? "fail"
        : "neutral";

  const t = useTranslations("response");
  const et = useTranslations("errors");
  const assertionFailedCount = assertionResults.filter((r) => !r.passed).length;

  // Auto-detect view mode based on content-type when a new response arrives
  const prevResponseTimestampRef = useRef<number | null>(null);
  useEffect(() => {
    if (response && response.timestamp !== prevResponseTimestampRef.current) {
      prevResponseTimestampRef.current = response.timestamp;
      setViewMode(detectViewMode(response.headers["content-type"] ?? ""));
    }
  }, [response]);

  const hasUnresolvedVars = unresolvedVarsList.length > 0;

  function handleSendAnyway() {
    setUnresolvedVars(tabId, []);
    onSendForce();
  }

  function handleDismissVarsBanner() {
    setUnresolvedVars(tabId, []);
  }

  if (isLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="flex h-full flex-col gap-2 p-4"
      >
        <span className="sr-only">Loading response</span>
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-full w-full" />
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        aria-live="assertive"
        data-testid="response-error-state"
        className="flex h-full flex-col"
      >
        <EmptyState
          title={t("error.title")}
          description={error.message}
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => clearResponse(tabId)}
            >
              {t("error.dismiss")}
            </Button>
          }
        />
        {hasUnresolvedVars && (
          <UnresolvedVarsBanner
            vars={unresolvedVarsList}
            onSendAnyway={handleSendAnyway}
            onDismiss={handleDismissVarsBanner}
            onFix={() => setEnvManagerOpen(true)}
          />
        )}
      </div>
    );
  }

  if (!response) {
    return (
      <div className="flex-1">
        <div data-testid="response-empty-state" className="h-full">
          <EmptyState
            title={t("emptyState.title")}
            description={t("emptyState.description")}
            className="text-center"
          />
        </div>
        <div
          data-testid="response-empty-state"
          className="flex h-full flex-col"
        >
          {hasUnresolvedVars && (
            <UnresolvedVarsBanner
              vars={unresolvedVarsList}
              onSendAnyway={handleSendAnyway}
              onDismiss={handleDismissVarsBanner}
              onFix={() => setEnvManagerOpen(true)}
            />
          )}
        </div>
      </div>
    );
  }

  const contentType = response.headers["content-type"] ?? "";

  async function handleSummarize() {
    if (!response) return;
    setSummary(null);
    resetSummary();
    const result = await summarize({
      status: response.status,
      headers: response.headers,
      bodySnippet: response.body.slice(0, 2000),
    });
    if (result) setSummary(result.summary);
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(response?.body ?? "");
      toast.success("Copied to clipboard");
    } catch {
      toast.error(et("failedToCopy"));
    }
  }

  function handleCompare() {
    const raw = (response?.body ?? "").trim();
    const left = raw === "" ? "" : formatJson(raw);
    const {
      setLeftInput,
      setRightInput,
      setLeftError,
      setRightError,
      setDiffResult,
    } = useJsonCompareStore.getState();
    setLeftError(null);
    setRightError(null);
    setDiffResult(null);
    setLeftInput(left);
    setRightInput("");
    if (left) {
      try {
        sessionStorage.setItem(SESSION_STORAGE_SEED_KEY, left);
      } catch {
        // QuotaExceededError or private mode: compare still works from store.
      }
    }
    router.push("/json-compare");
  }

  function handleTransform() {
    const raw = (response?.body ?? "").trim();
    const input = raw === "" ? "" : formatJson(raw);
    useTransformStore.getState().setInputBody(input);
    router.push("/transform");
  }

  function handleVisualize() {
    const raw = (response?.body ?? "").trim();
    const input = raw === "" ? "" : formatJson(raw);
    const store = useJsonVisualizeStore.getState();
    store.setFormat("json");
    store.setInputBody(input);
    router.push("/json-visualize");
  }

  function handleDownload() {
    const ext = contentType.includes("json")
      ? "json"
      : contentType.includes("html")
        ? "html"
        : "txt";
    const blob = new Blob([response?.body ?? ""], {
      type: contentType || "text/plain",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `response.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const statusRow = (
    <>
      <StatusBadge
        status={response.status}
        data-testid="response-status-badge"
      />
      <span
        className="text-xs text-muted-foreground"
        data-testid="response-status-text"
      >
        {response.statusText}
      </span>
    </>
  );

  return (
    <TooltipProvider delay={250}>
      <div className="flex h-full flex-col overflow-hidden">
        {hasUnresolvedVars && (
          <UnresolvedVarsBanner
            vars={unresolvedVarsList}
            onSendAnyway={handleSendAnyway}
            onDismiss={handleDismissVarsBanner}
            onFix={() => setEnvManagerOpen(true)}
          />
        )}
        {/* Meta row */}
        <div
          className="flex items-center gap-3 border-b px-3 py-1.5"
          data-testid="response-meta"
        >
          {response.status >= 400 ? (
            <ErrorExplainer
              status={response.status}
              body={response.body}
              responseKey={response.timestamp}
            >
              {statusRow}
            </ErrorExplainer>
          ) : (
            statusRow
          )}
          <Tooltip>
            <TooltipTrigger
              type="button"
              className="cursor-help border-0 bg-transparent p-0 text-left text-xs text-muted-foreground underline decoration-dotted decoration-muted-foreground/50 underline-offset-2"
              data-testid="response-duration"
            >
              {formatDuration(response.duration)}
            </TooltipTrigger>
            <TooltipContent
              side="bottom"
              align="start"
              className="max-w-none border border-border bg-popover p-2 text-popover-foreground shadow-md"
            >
              <TimingDetailTooltip response={response} />
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              type="button"
              className="cursor-help border-0 bg-transparent p-0 text-left text-xs text-muted-foreground underline decoration-dotted decoration-muted-foreground/50 underline-offset-2"
              data-testid="response-size"
            >
              {formatBytes(response.size)}
            </TooltipTrigger>
            <TooltipContent
              side="bottom"
              align="start"
              className="max-w-none border border-border bg-popover p-2 text-popover-foreground shadow-md"
            >
              <SizeDetailTooltip response={response} tabId={tabId} />
            </TooltipContent>
          </Tooltip>
          <div className="ml-auto flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 gap-1 px-1.5 text-xs text-muted-foreground hover:text-foreground"
                    onClick={handleSummarize}
                    disabled={summarizeLoading}
                    data-testid="summarize-btn"
                  />
                }
              >
                {summarizeLoading ? (
                  <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                Summarize
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Summarize response with AI
              </TooltipContent>
            </Tooltip>
            <OpenInRelayButton entry="summarizeResponse" tabId={tabId} />
            <TooltipIconButton
              label={t("actions.dataSchema")}
              onClick={() => useDataSchemaStore.getState().open()}
              data-testid="response-schema-btn"
            >
              <FileCode2 className="h-3.5 w-3.5" />
            </TooltipIconButton>
            <TooltipIconButton
              label={t("actions.compareJson")}
              onClick={handleCompare}
              data-testid="response-compare-btn"
            >
              <GitCompare className="h-3.5 w-3.5" />
            </TooltipIconButton>
            <TooltipIconButton
              label={t("actions.openTransform")}
              onClick={handleTransform}
              data-testid="response-transform-btn"
            >
              <Braces className="h-3.5 w-3.5" />
            </TooltipIconButton>
            <TooltipIconButton
              label={t("actions.visualize")}
              onClick={handleVisualize}
              data-testid="response-visualize-btn"
            >
              <Network className="h-3.5 w-3.5" />
            </TooltipIconButton>
            <TooltipIconButton
              label={t("actions.copy")}
              onClick={handleCopy}
              data-testid="response-copy-btn"
            >
              <Copy className="h-3.5 w-3.5" />
            </TooltipIconButton>
            <TooltipIconButton
              label={t("actions.download")}
              onClick={handleDownload}
              data-testid="response-download-btn"
            >
              <Download className="h-3.5 w-3.5" />
            </TooltipIconButton>
            <TooltipIconButton
              label={t("actions.clear")}
              onClick={() => clearResponse(tabId)}
              data-testid="response-clear-btn"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </TooltipIconButton>
          </div>
        </div>

        {/* AI summary banner */}
        {summary && (
          <div
            className="flex items-start gap-2 border-b border-violet/30 bg-violet/10 px-3 py-2 text-xs"
            data-testid="summary-banner"
          >
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet" />
            <p
              className="flex-1 text-muted-foreground"
              data-testid="summary-text"
            >
              {summary}
            </p>
            <button
              type="button"
              onClick={() => setSummary(null)}
              className="shrink-0 rounded-sm text-muted-foreground transition-colors duration-150 hover:text-foreground motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
              aria-label="Dismiss summary"
              data-testid="summary-dismiss"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Response tabs */}
        <Tabs
          value={activeResponseTab}
          onValueChange={(v) => setActiveResponseTab(v as ResponseTab)}
          className="flex flex-col overflow-hidden"
          style={{ flex: "1 1 0", minHeight: 0 }}
        >
          <TabsList className="h-8 w-full shrink-0 justify-start gap-0 overflow-x-auto rounded-none border-b bg-transparent px-3">
            <ResponseTabTrigger value="response" label={t("tabs.response")} />
            <ResponseTabTrigger
              value="headers"
              label={t("tabs.headers")}
              count={Object.keys(response.headers).length}
            />
            <ResponseTabTrigger value="timing" label={t("tabs.timing")} />
            <span
              aria-hidden="true"
              data-testid="response-tab-separator"
              className="mx-2 h-4 w-px shrink-0 bg-border"
            />
            <ResponseTabTrigger
              value="console"
              label={t("tabs.console")}
              indicator={consoleIndicator}
            />
            {activeTab?.type === "http" && (
              <ResponseTabTrigger
                value="tests"
                label={t("tabs.tests")}
                indicator={
                  assertionFailedCount > 0
                    ? "fail"
                    : assertionResults.length > 0
                      ? "pass"
                      : undefined
                }
              />
            )}
            <ResponseTabTrigger value="transform" label={t("tabs.transform")} />
            {activeTab?.type === "http" && (
              <ResponseTabTrigger value="code" label={t("tabs.code")} />
            )}
          </TabsList>

          <div className="flex-1 overflow-hidden">
            <TabsContent
              value="response"
              className="mt-0 h-full overflow-hidden"
            >
              {/* View mode toggle in top-right */}
              <div className="relative h-full">
                <div className="absolute right-2 top-2 z-10 flex items-center gap-1">
                  <TooltipIconButton
                    label={t("actions.copy")}
                    onClick={() => void handleCopy()}
                    data-testid="response-body-copy-btn"
                    className="h-7 w-7 rounded-md border border-border bg-background"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </TooltipIconButton>
                  {viewMode !== "preview" && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={wordWrap}
                      onClick={() => setResponseWordWrap(!wordWrap)}
                      data-testid="response-word-wrap-toggle"
                      className={cn(
                        "flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
                        wordWrap
                          ? "bg-accent text-accent-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <WrapText className="h-3.5 w-3.5" />
                      {t("wordWrap")}
                    </button>
                  )}
                  <div className="flex items-center rounded-md border border-border bg-background p-0.5">
                    {(["pretty", "raw", "preview"] as ViewMode[]).map(
                      (mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setViewMode(mode)}
                          data-testid={`view-mode-${mode}`}
                          className={cn(
                            "rounded px-2 py-0.5 text-[11px] capitalize transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
                            viewMode === mode
                              ? "bg-accent text-accent-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {mode}
                        </button>
                      ),
                    )}
                  </div>
                </div>
                {viewMode === "pretty" && (
                  <PrettyViewer
                    body={response.body}
                    contentType={contentType}
                  />
                )}
                {viewMode === "raw" && <RawViewer body={response.body} />}
                {viewMode === "preview" && (
                  <PreviewFrame
                    body={response.body}
                    contentType={contentType}
                  />
                )}
              </div>
            </TabsContent>
            <TabsContent
              value="headers"
              className="mt-0 h-full overflow-hidden"
            >
              <HeadersViewer headers={response.headers} />
            </TabsContent>
            <TabsContent value="timing" className="mt-0 h-full overflow-auto">
              {response.timing ? (
                <TimingWaterfall timing={response.timing} />
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                  {t("timing.noData")}
                </div>
              )}
            </TabsContent>
            <TabsContent
              value="console"
              className="mt-0 h-full overflow-hidden"
            >
              <ConsoleViewer logs={tabLogs} />
            </TabsContent>
            <TabsContent value="tests" className="mt-0 h-full overflow-hidden">
              <AssertionsTab tabId={tabId} />
            </TabsContent>
            <TabsContent
              value="transform"
              className="mt-0 h-full overflow-hidden"
            >
              <TransformPlayground
                tabId={tabId}
                responseBody={response.body}
                responseStatus={response.status}
                responseHeaders={response.headers}
              />
            </TabsContent>
            {activeTab?.type === "http" && (
              <TabsContent value="code" className="mt-0 h-full overflow-hidden">
                <CodeGenPanel tab={activeTab} variant="tab" />
              </TabsContent>
            )}
          </div>
        </Tabs>

        <DataSchemaDialog responseBody={response.body} />
      </div>
    </TooltipProvider>
  );
}
