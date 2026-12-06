"use client";

import { GitBranch, Globe2, Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useShallow } from "zustand/react/shallow";
import { MethodBadge } from "@/components/common/MethodBadge";
import { HistoryDayHeader } from "@/components/history/HistoryDayHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { groupRequestsByCollection } from "@/lib/searchGroups";
import { useChainStore } from "@/stores/useChainStore";
import { useCollectionsStore } from "@/stores/useCollectionsStore";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";
import { useTabsStore } from "@/stores/useTabsStore";
import { useUIStore } from "@/stores/useUIStore";
import type { RequestModel } from "@/types";

type SidebarSearchInputProps = {
  query: string;
  onQueryChange: (q: string) => void;
};

export function SidebarSearchInput({
  query,
  onQueryChange,
}: SidebarSearchInputProps) {
  const t = useTranslations("navigation");

  return (
    <div className="relative flex-1">
      <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground pointer-events-none" />
      <Input
        className="h-8 pl-8 pr-7 text-xs"
        placeholder={t("search")}
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
      />
      {query && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="absolute right-1 top-1/2 h-5 w-5 -translate-y-1/2"
          onClick={() => onQueryChange("")}
          aria-label={t("clearSearch")}
        >
          <X className="h-3 w-3" />
        </Button>
      )}
    </div>
  );
}

type SidebarSearchResultsProps = {
  query: string;
  onClose: () => void;
};

export function SidebarSearchResults({
  query,
  onClose,
}: SidebarSearchResultsProps) {
  const router = useRouter();
  const t = useTranslations("navigation");
  const ct = useTranslations("common");
  const { requests, collections } = useCollectionsStore(
    useShallow((s) => ({ requests: s.requests, collections: s.collections })),
  );
  const environments = useEnvironmentsStore((s) => s.environments);
  const chains = useChainStore((s) => s.chains);
  const { openTab, tabs, setActiveTab } = useTabsStore(
    useShallow((s) => ({
      openTab: s.openTab,
      tabs: s.tabs,
      setActiveTab: s.setActiveTab,
    })),
  );
  const setEnvManagerOpen = useUIStore((s) => s.setEnvManagerOpen);

  const term = query.toLowerCase();

  const requestGroups = groupRequestsByCollection(requests, collections, term);
  const matchedRequestCount = requestGroups.reduce(
    (n, g) => n + g.requests.length,
    0,
  );

  const matchedEnvironments = environments.filter((e) =>
    e.name.toLowerCase().includes(term),
  );

  const chainList = Object.values(chains).filter(
    (c) => c.scope === "standalone",
  );
  const matchedChains = chainList.filter((c) =>
    c.name.toLowerCase().includes(term),
  );

  const hasResults =
    matchedRequestCount > 0 ||
    matchedEnvironments.length > 0 ||
    matchedChains.length > 0;

  function handleOpenRequest(req: RequestModel) {
    const existing = tabs.find((t) => t.requestId === req.id);
    if (existing) {
      setActiveTab(existing.tabId);
    } else {
      openTab({
        type: "http",
        requestId: req.id,
        name: req.name,
        method: req.method,
        url: req.url,
        params: req.params,
        headers: req.headers,
        auth: req.auth,
        body: req.body,
        preScript: req.preScript,
        postScript: req.postScript,
        assertions: req.assertions,
        isDirty: false,
      });
    }
    onClose();
  }

  return (
    <ScrollArea className="h-full min-h-0">
      <div className="py-2">
        {!hasResults && (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">
            {ct("noResults", { query })}
          </p>
        )}

        {requestGroups.length > 0 && (
          <section data-testid="search-request-groups" className="pl-1 pr-2.5">
            {requestGroups.map((group) => (
              <div key={group.collectionId}>
                <HistoryDayHeader
                  label={`${group.name} (${group.requests.length})`}
                />
                {group.requests.map((req) => (
                  <button
                    key={req.id}
                    type="button"
                    className="flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors duration-150 hover:bg-muted active:bg-muted/70 focus-visible:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none"
                    onClick={() => handleOpenRequest(req)}
                  >
                    <MethodBadge method={req.method} />
                    <p className="min-w-0 flex-1 truncate text-xs">
                      {req.name}
                    </p>
                  </button>
                ))}
              </div>
            ))}
          </section>
        )}

        {matchedEnvironments.length > 0 && (
          <section>
            <div className="flex items-center gap-1.5 px-3 pb-1 pt-2">
              <Globe2 className="h-3 w-3 text-muted-foreground" />
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {t("environments")}
              </span>
            </div>
            {matchedEnvironments.map((env) => (
              <button
                key={env.id}
                type="button"
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors duration-150 hover:bg-muted active:bg-muted/70 focus-visible:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none"
                onClick={() => {
                  setEnvManagerOpen(true, env.id);
                  onClose();
                }}
              >
                <Globe2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate text-xs">{env.name}</span>
              </button>
            ))}
          </section>
        )}

        {matchedChains.length > 0 && (
          <section>
            <div className="flex items-center gap-1.5 px-3 pb-1 pt-2">
              <GitBranch className="h-3 w-3 text-muted-foreground" />
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {t("chains")}
              </span>
            </div>
            {matchedChains.map((chain) => (
              <button
                key={chain.id}
                type="button"
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors duration-150 hover:bg-muted active:bg-muted/70 focus-visible:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none"
                onClick={() => {
                  router.push(`/chain/${chain.id}`);
                  onClose();
                }}
              >
                <GitBranch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate text-xs">{chain.name}</span>
              </button>
            ))}
          </section>
        )}
      </div>
    </ScrollArea>
  );
}
