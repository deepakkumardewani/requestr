"use client";

import { FoldVertical, Plus, UnfoldVertical } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import { ChainList } from "@/components/chain/ChainList";
import { CollectionTree } from "@/components/collections/CollectionTree";
import { RequestItem } from "@/components/collections/RequestItem";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { TOUR_ANCHORS } from "@/lib/tour/tourAnchors";
import { cn } from "@/lib/utils";
import { useChainStore } from "@/stores/useChainStore";
import { useCollectionsStore } from "@/stores/useCollectionsStore";
import { useFolderExpandStore } from "@/stores/useFolderExpandStore";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { useTabsStore } from "@/stores/useTabsStore";
import { useUIStore } from "@/stores/useUIStore";

function PinnedSection() {
  const requests = useCollectionsStore((s) => s.requests);
  const pinnedRequestIds = useSettingsStore((s) => s.pinnedRequestIds);
  const activeRequestId = useTabsStore((s) => {
    const activeTab = s.tabs.find((t) => t.tabId === s.activeTabId);
    return activeTab?.requestId ?? null;
  });

  const pinnedRequests = pinnedRequestIds
    .map((id) => requests.find((r) => r.id === id))
    .filter(Boolean) as (typeof requests)[number][];

  if (pinnedRequests.length === 0) return null;

  return (
    <AccordionItem value="pinned" className="border-b border-border">
      <AccordionTrigger
        chevronLeft
        className="px-3 py-2.5 hover:no-underline hover:bg-muted/50"
      >
        <span className="flex-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Pinned
        </span>
      </AccordionTrigger>
      <AccordionContent className="pb-0">
        <div className="pl-3 pr-1 py-1 space-y-0.5">
          {pinnedRequests.map((request) => (
            <RequestItem
              key={request.id}
              request={request}
              isActive={activeRequestId === request.id}
            />
          ))}
        </div>
      </AccordionContent>
    </AccordionItem>
  );
}

/** Header actions stay hidden until hover or keyboard focus reaches them. */
function HeaderActionButton({
  className,
  ...props
}: React.ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={cn(
        "h-5 w-5 shrink-0 pointer-events-none opacity-0 transition-opacity group-hover/accordion-header:pointer-events-auto group-hover/accordion-header:opacity-100 group-focus-within/accordion-header:pointer-events-auto group-focus-within/accordion-header:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring",
        className,
      )}
      {...props}
    />
  );
}

function CollectionsSectionActions() {
  const t = useTranslations("navigation");
  const setIsCreatingCollection = useUIStore((s) => s.setIsCreatingCollection);
  const folders = useCollectionsStore((s) => s.folders);
  const collapsedFolderIds = useFolderExpandStore((s) => s.collapsedFolderIds);
  const toggleAll = useFolderExpandStore((s) => s.toggleAll);
  const allFolderIds = folders.map((f) => f.id);
  const allExpanded =
    allFolderIds.length > 0 &&
    allFolderIds.every((id) => !collapsedFolderIds.includes(id));

  return (
    <div className="ml-auto flex items-center gap-0.5">
      {allFolderIds.length > 0 && (
        <TooltipProvider delay={400}>
          <Tooltip>
            <TooltipTrigger
              render={
                <HeaderActionButton
                  aria-label={
                    allExpanded ? "Collapse all folders" : "Expand all folders"
                  }
                  data-testid="toggle-all-folders-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleAll(allFolderIds);
                  }}
                />
              }
            >
              {allExpanded ? (
                <FoldVertical className="h-3.5 w-3.5" />
              ) : (
                <UnfoldVertical className="h-3.5 w-3.5" />
              )}
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {allExpanded ? "Collapse all folders" : "Expand all folders"}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      <HeaderActionButton
        aria-label={t("addCollection")}
        onClick={(e) => {
          e.stopPropagation();
          setIsCreatingCollection(true);
        }}
      >
        <Plus className="h-3.5 w-3.5" />
      </HeaderActionButton>
    </div>
  );
}

type SidebarMainTabProps = {
  isCreatingChain: boolean;
  onCreatingChainDone: () => void;
  onNewChain: () => void;
};

export const SIDEBAR_SECTIONS_STORAGE_KEY = "rq_sidebar_open_sections";
const DEFAULT_SECTIONS = ["pinned", "collections", "chains"];

function readStoredSections(): string[] {
  try {
    const stored = localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY);
    return stored ? (JSON.parse(stored) as string[]) : DEFAULT_SECTIONS;
  } catch {
    return DEFAULT_SECTIONS;
  }
}

function persistSections(sections: string[]) {
  try {
    localStorage.setItem(
      SIDEBAR_SECTIONS_STORAGE_KEY,
      JSON.stringify(sections),
    );
  } catch (error) {
    // Private mode/quota: sections just won't persist, but leave a trace.
    console.warn("Failed to persist sidebar open sections", error);
  }
}

export function SidebarMainTab({
  isCreatingChain,
  onCreatingChainDone,
  onNewChain,
}: SidebarMainTabProps) {
  const t = useTranslations("navigation");
  const isCreatingCollection = useUIStore((s) => s.isCreatingCollection);
  const hydrateChains = useChainStore((s) => s.hydrate);

  // Hydrate chains so the ChainList is populated on any page
  // that renders this sidebar (not just the chain page itself).
  useEffect(() => {
    hydrateChains();
  }, [hydrateChains]);

  const [openSections, setOpenSections] =
    useState<string[]>(readStoredSections);

  function handleSectionsChange(sections: string[]) {
    setOpenSections(sections);
    persistSections(sections);
  }

  // Functional update keeps this stable and independent of `openSections`,
  // so the effects below only re-run when their creation flag flips.
  const expandSection = useCallback((section: string) => {
    setOpenSections((prev) => {
      if (prev.includes(section)) return prev;
      const next = [...prev, section];
      persistSections(next);
      return next;
    });
  }, []);

  // Auto-expand the relevant section when creation is triggered externally
  useEffect(() => {
    if (isCreatingCollection) expandSection("collections");
  }, [isCreatingCollection, expandSection]);

  useEffect(() => {
    if (isCreatingChain) expandSection("chains");
  }, [isCreatingChain, expandSection]);

  return (
    <ScrollArea className="h-full">
      <Accordion
        multiple
        value={openSections}
        onValueChange={handleSectionsChange}
        className="w-full"
      >
        {/* Pinned requests */}
        <PinnedSection />

        {/* Collections */}
        <AccordionItem
          value="collections"
          className="border-b border-border"
          data-tour={TOUR_ANCHORS.collections}
        >
          <AccordionTrigger
            chevronLeft
            className="hover:no-underline"
            action={<CollectionsSectionActions />}
          >
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t("collections")}
            </span>
          </AccordionTrigger>
          <AccordionContent className="pb-0">
            <div className="pl-3 pr-1">
              <CollectionTree />
            </div>
          </AccordionContent>
        </AccordionItem>

        {/* Chains */}
        <AccordionItem
          value="chains"
          className="border-b-0"
          data-slot="chains-section"
        >
          <AccordionTrigger
            data-tour={TOUR_ANCHORS.chains}
            chevronLeft
            className="hover:no-underline"
            action={
              <HeaderActionButton
                aria-label={t("newChainAria")}
                className="ml-auto"
                onClick={(e) => {
                  e.stopPropagation();
                  onNewChain();
                }}
              >
                <Plus className="h-3.5 w-3.5" />
              </HeaderActionButton>
            }
          >
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t("chains")}
            </span>
          </AccordionTrigger>
          <AccordionContent className="pb-0">
            <div className="pl-3 pr-1">
              <ChainList
                isCreating={isCreatingChain}
                onCreatingDone={onCreatingChainDone}
              />
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </ScrollArea>
  );
}
