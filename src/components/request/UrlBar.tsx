"use client";

import {
  BookmarkPlus,
  Copy,
  Globe,
  Loader2,
  Send,
  Terminal,
  Wand2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { EnvAutocompleteInput } from "@/components/common/EnvAutocompleteInput";
import { MethodBadge } from "@/components/common/MethodBadge";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useRelayAvailable } from "@/hooks/useRelayAvailable";
import { useSaveRequest } from "@/hooks/useSaveRequest";
import { HTTP_METHODS } from "@/lib/constants";
import { generateCurl } from "@/lib/curlGenerator";
import { CurlParseError, parseCurl } from "@/lib/curlParser";
import { formatShortcutByAction } from "@/lib/formatShortcut";
import { resolveUrlTemplate } from "@/lib/queryString";
import { openInRelay, requestChip } from "@/lib/relay/openInRelay";
import { TOUR_ANCHORS } from "@/lib/tour/tourAnchors";
import {
  cn,
  isRelativeOrPathOnlyUrl,
  stripRowOwnedQuery,
  syncParamsFromUrl,
} from "@/lib/utils";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { useTabsStore } from "@/stores/useTabsStore";
import type { HttpMethod, HttpTab } from "@/types";
import { ConnectButton } from "./ConnectButton";
import { ShareButton } from "./ShareButton";

const SAVE_ACTION = "saveCurrent";
const SEND_ACTION = "registrySendRequest";

const TYPE_BADGE_CLASS =
  "flex h-8 w-[110px] shrink-0 items-center justify-center rounded border border-theme-accent/20 bg-theme-accent/5 text-xs font-semibold text-theme-accent-text";

type UrlBarProps = {
  tabId: string;
  send: () => void;
  cancel: () => void;
  isLoading: boolean;
};

/** Matches the 110px trigger: OPTIONS badge (54px) + check mark (16px) fit with room to spare, and p-1 insets the rows from the popup edge. */
const METHOD_MENU_CLASS = "w-(--anchor-width) min-w-0 p-1";

export function UrlBar({ tabId, send, cancel, isLoading }: UrlBarProps) {
  const t = useTranslations("common");
  const tRelay = useTranslations("relay");
  const { save } = useSaveRequest();
  const { tabs, updateTabState } = useTabsStore();
  const resolveVariables = useEnvironmentsStore((s) => s.resolveVariables);
  const globalBaseUrl = useSettingsStore((s) => s.globalBaseUrl.trim());
  const tab = tabs.find((t) => t.tabId === tabId);
  const handleSend = () => send();
  const relayAvailable = useRelayAvailable();
  const [importCurlOpen, setImportCurlOpen] = useState(false);
  const [curlInput, setCurlInput] = useState("");

  if (!tab) return null;

  if (tab.type === "graphql") {
    function handleGraphQLUrlChange(url: string) {
      updateTabState(tabId, { url });
    }

    const gqlShowBase =
      Boolean(globalBaseUrl) && isRelativeOrPathOnlyUrl(tab.url);

    return (
      <div
        className="flex items-center gap-2 border-b-2 border-border/70 bg-muted/20 px-3 py-2.5"
        data-tour={TOUR_ANCHORS.urlBarSend}
      >
        <span className={cn(TYPE_BADGE_CLASS, "font-mono tracking-wide")}>
          GQL
        </span>
        <div className="flex min-w-0 flex-1 overflow-hidden rounded-md border border-input bg-background shadow-xs">
          {gqlShowBase ? (
            <span
              className="flex max-w-[min(42%,14rem)] shrink-0 items-center border-r border-border bg-muted/35 px-2 py-1.5 text-[11px] font-mono text-muted-foreground"
              title={`${globalBaseUrl} + path in the field`}
            >
              <Globe className="mr-1 h-3 w-3 shrink-0 opacity-70" />
              <span className="truncate">{globalBaseUrl}</span>
            </span>
          ) : null}
          <EnvAutocompleteInput
            value={tab.url}
            placeholder={
              gqlShowBase ? "/graphql" : "https://api.example.com/graphql"
            }
            onChange={(e) => handleGraphQLUrlChange(e.target.value)}
            data-testid="url-input"
            className="min-w-0 flex-1 rounded-none border-0 bg-transparent shadow-none focus-visible:ring-0"
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                send();
              }
            }}
          />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <TooltipProvider delay={600}>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    onClick={save}
                    disabled={!!tab.requestId && !tab.isDirty}
                    data-testid="save-request-btn"
                    data-slot="save-button"
                    data-tour={TOUR_ANCHORS.saveToCollection}
                  />
                }
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                {t("save")}
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {t("save")} <Kbd>{formatShortcutByAction(SAVE_ACTION)}</Kbd>
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="sm"
                    className="h-9 min-w-[90px] gap-1.5 bg-theme-accent text-on-accent text-xs font-bold shadow-sm hover:bg-theme-accent/90"
                    onClick={isLoading ? cancel : handleSend}
                    disabled={!isLoading && !tab.url.trim()}
                    data-testid="send-request-btn"
                  />
                }
              >
                {isLoading ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                    {t("cancel")}
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" />
                    {t("send")}
                  </>
                )}
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {t("send")} <Kbd>{formatShortcutByAction(SEND_ACTION)}</Kbd>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </div>
    );
  }

  if (tab.type === "websocket") {
    function handleWsUrlChange(url: string) {
      updateTabState(tabId, { url });
    }

    return (
      <div className="flex items-center gap-2 border-b-2 border-border/70 bg-muted/20 px-3 py-2.5">
        <span className={TYPE_BADGE_CLASS}>WS</span>
        <EnvAutocompleteInput
          value={tab.url}
          placeholder="wss://echo.example.com"
          onChange={(e) => handleWsUrlChange(e.target.value)}
          data-testid="url-input"
        />
        <ConnectButton tabId={tabId} type="websocket" />
      </div>
    );
  }

  if (tab.type === "socketio") {
    function handleSocketIoUrlChange(url: string) {
      updateTabState(tabId, { url });
    }

    return (
      <div className="flex items-center gap-2 border-b-2 border-border/70 bg-muted/20 px-3 py-2.5">
        <span className={TYPE_BADGE_CLASS}>SIO</span>
        <EnvAutocompleteInput
          value={tab.url}
          placeholder="http://localhost:3000"
          onChange={(e) => handleSocketIoUrlChange(e.target.value)}
          data-testid="url-input"
        />
        <ConnectButton tabId={tabId} type="socketio" />
      </div>
    );
  }

  if (tab.type !== "http") return null;

  const httpTab: HttpTab = tab;

  function handleImportCurl() {
    if (!curlInput.trim()) return;
    try {
      const parsed = parseCurl(curlInput.trim());
      updateTabState(tabId, {
        url: parsed.url,
        method: parsed.method,
        headers: parsed.headers,
        body: parsed.body,
        auth: parsed.auth,
      });
      toast.success("cURL imported", {
        description: `${parsed.method} ${parsed.url}`,
      });
      setImportCurlOpen(false);
      setCurlInput("");
    } catch (err) {
      toast.error("Failed to parse cURL", {
        description:
          err instanceof CurlParseError ? err.message : "Invalid cURL command",
      });
    }
  }

  function handleBuildWithRelay() {
    openInRelay({
      entry: "buildRequest",
      context: [requestChip(httpTab)],
      promptAsHint: true,
    });
  }

  function handleMethodChange(method: HttpMethod | null) {
    if (!method) return;
    updateTabState(tabId, { method });
  }

  function handleUrlChange(url: string) {
    const { pathParams, queryParams } = syncParamsFromUrl(url, httpTab.params);
    updateTabState(tabId, { url, params: [...pathParams, ...queryParams] });
  }

  function handlePaste(e: React.ClipboardEvent<HTMLInputElement>) {
    const pasted = e.clipboardData.getData("text");
    if (!pasted.trimStart().toLowerCase().startsWith("curl ")) return;

    e.preventDefault();
    try {
      const parsed = parseCurl(pasted);
      updateTabState(tabId, {
        url: parsed.url,
        method: parsed.method,
        headers: parsed.headers,
        body: parsed.body,
        auth: parsed.auth,
        name: httpTab.name === "New Request" ? "New Request" : httpTab.name,
      });
      toast.success("cURL imported", {
        description: `${parsed.method} ${parsed.url}`,
      });
    } catch (err) {
      toast.error("Failed to parse cURL", {
        description:
          err instanceof CurlParseError ? err.message : "Invalid cURL command",
      });
    }
  }

  async function handleCopyCurl() {
    const resolve = resolveVariables;
    const resolvedTab: HttpTab = {
      ...httpTab,
      url: resolveUrlTemplate(
        stripRowOwnedQuery(httpTab.url, httpTab.params),
        resolve,
      ),
      params: httpTab.params.map((p) => ({ ...p, value: resolve(p.value) })),
      headers: httpTab.headers.map((h) => ({
        ...h,
        key: resolve(h.key),
        value: resolve(h.value),
      })),
      body: {
        ...httpTab.body,
        content: httpTab.body.content
          ? resolve(httpTab.body.content)
          : httpTab.body.content,
        formData: httpTab.body.formData?.map((f) => ({
          ...f,
          key: resolve(f.key),
          value: resolve(f.value),
        })),
      },
    };
    const curl = generateCurl(resolvedTab);
    try {
      await navigator.clipboard.writeText(curl);
      toast.success("cURL copied to clipboard");
    } catch {
      toast.error("Failed to copy to clipboard");
    }
  }

  const httpShowBase =
    Boolean(globalBaseUrl) && isRelativeOrPathOnlyUrl(httpTab.url);

  return (
    <div
      className="flex items-center gap-2 border-b-2 border-border/70 bg-muted/20 px-3 py-2.5"
      data-tour={TOUR_ANCHORS.urlBarSend}
    >
      {/* Method Selector */}
      <Select value={httpTab.method} onValueChange={handleMethodChange}>
        <SelectTrigger
          data-testid="method-selector"
          className="h-9 w-[110px] shrink-0 border-method-accent/20 bg-method-accent/5 text-xs font-medium"
        >
          <SelectValue>
            <MethodBadge method={httpTab.method} />
          </SelectValue>
        </SelectTrigger>
        <SelectContent className={METHOD_MENU_CLASS}>
          {HTTP_METHODS.map((m) => (
            <SelectItem
              key={m}
              value={m}
              data-testid={`method-${m.toLowerCase()}`}
            >
              <MethodBadge method={m} />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {/* URL + global base hint */}
      <div className="flex min-w-0 flex-1 overflow-hidden rounded-md border border-input bg-background shadow-xs">
        {httpShowBase ? (
          <span
            className="flex max-w-[min(42%,14rem)] shrink-0 items-center border-r border-border bg-muted/35 px-2 py-1.5 text-[11px] font-mono text-muted-foreground"
            title={`${globalBaseUrl} + path in the field`}
          >
            <Globe className="mr-1 h-3 w-3 shrink-0 opacity-70" />
            <span className="truncate">{globalBaseUrl}</span>
          </span>
        ) : null}
        <EnvAutocompleteInput
          value={httpTab.url}
          placeholder={
            httpShowBase ? "/posts?user=1" : "https://api.example.com/v1/users"
          }
          onChange={(e) => handleUrlChange(e.target.value)}
          onPaste={handlePaste}
          data-testid="url-input"
          data-slot="url-input"
          className="min-w-0 flex-1 rounded-none border-0 bg-transparent shadow-none focus-visible:ring-0"
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              send();
            }
          }}
        />
      </div>

      {/* Actions */}
      <div className="flex shrink-0 items-center gap-1">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={handleCopyCurl}
                aria-label={t("copyAsCurl")}
                data-testid="copy-curl-btn"
              />
            }
          >
            <Copy className="h-3.5 w-3.5" />
          </TooltipTrigger>
          <TooltipContent>{t("copyAsCurl")}</TooltipContent>
        </Tooltip>

        <Popover open={importCurlOpen} onOpenChange={setImportCurlOpen}>
          <Tooltip>
            <TooltipTrigger
              render={
                <PopoverTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("importCurl")}
                      data-testid="import-curl-btn"
                    />
                  }
                >
                  <Terminal className="h-3.5 w-3.5" />
                </PopoverTrigger>
              }
            />
            <TooltipContent>{t("importCurl")}</TooltipContent>
          </Tooltip>
          <PopoverContent side="bottom" align="end" className="w-96 p-3">
            <p className="mb-2 text-xs font-medium text-foreground">
              {t("importCurl")}
            </p>
            <Textarea
              data-testid="import-curl-input"
              className="min-h-[80px] resize-none font-mono text-xs"
              placeholder="Paste a cURL command..."
              value={curlInput}
              onChange={(e) => setCurlInput(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  handleImportCurl();
                }
              }}
            />
            <div className="mt-2 flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setImportCurlOpen(false);
                  setCurlInput("");
                }}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={!curlInput.trim()}
                onClick={handleImportCurl}
                data-testid="import-curl-submit-btn"
              >
                Import
              </Button>
            </div>
          </PopoverContent>
        </Popover>

        {relayAvailable && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleBuildWithRelay}
                  aria-label={tRelay("buildWithRelay")}
                  data-testid="ai-builder-wand-btn"
                />
              }
            >
              <Wand2 className="h-3.5 w-3.5" />
            </TooltipTrigger>
            <TooltipContent>{tRelay("buildWithRelay")}</TooltipContent>
          </Tooltip>
        )}

        <ShareButton tabId={tabId} />

        <TooltipProvider delay={600}>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={save}
                  aria-label={t("save")}
                  disabled={!!httpTab.requestId && !httpTab.isDirty}
                  data-testid="save-request-btn"
                  data-slot="save-button"
                  data-tour={TOUR_ANCHORS.saveToCollection}
                />
              }
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {t("save")} <Kbd>{formatShortcutByAction(SAVE_ACTION)}</Kbd>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="sm"
                  className="h-9 min-w-[90px] gap-1.5 bg-theme-accent text-on-accent text-xs font-bold shadow-sm hover:bg-theme-accent/90"
                  onClick={isLoading ? cancel : handleSend}
                  disabled={!isLoading && !httpTab.url.trim()}
                  data-testid="send-request-btn"
                />
              }
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                  {t("cancel")}
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  {t("send")}
                </>
              )}
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {t("send")} <Kbd>{formatShortcutByAction(SEND_ACTION)}</Kbd>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </div>
  );
}
