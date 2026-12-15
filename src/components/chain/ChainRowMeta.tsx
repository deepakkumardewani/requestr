"use client";

import { useTranslations } from "next-intl";
import { useRelativeNowValue } from "@/components/chain/RelativeNowProvider";
import { RelativeTime } from "@/components/chain/RelativeTime";
import { chainStepCount } from "@/lib/chainSteps";
import { clampToNow, isValidTimestamp } from "@/lib/formatEntityDate";
import type { Chain } from "@/types/chain";

type ChainRowMetaProps = {
  chain: Pick<Chain, "createdAt" | "nodeIds" | "blocks">;
};

/** Muted second line of a chain row: "Created 2d ago · 5 steps". */
export function ChainRowMeta({ chain }: ChainRowMetaProps) {
  const t = useTranslations("chain");
  const now = useRelativeNowValue();
  const steps = t("rowStepCount", { count: chainStepCount(chain) });

  if (!isValidTimestamp(chain.createdAt, now)) {
    return (
      <span className="block truncate text-[11px] tabular-nums text-muted-foreground">
        {steps}
      </span>
    );
  }

  const createdAt = clampToNow(chain.createdAt, now);
  return (
    <span className="block truncate text-[11px] tabular-nums text-muted-foreground">
      {t.rich("rowCreated", {
        time: () => (
          <RelativeTime
            timestamp={createdAt}
            now={now}
            focusable
            side="bottom"
            align="start"
            className="-mx-0.5 rounded-sm px-0.5"
          />
        ),
      })}
      <span aria-hidden> · </span>
      {steps}
    </span>
  );
}
