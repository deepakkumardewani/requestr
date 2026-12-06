"use client";

import type { UIMessage } from "ai";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { collectResponseBodies } from "@/lib/relay/responseQuote";
import { isToolPart } from "./ToolRow";

const NO_BODIES: readonly string[] = [];

/**
 * The server response bodies Relay saw in one assistant message. Scoped to the
 * message subtree (Context, not a store): only that message's code blocks use
 * it to tell a quoted response from a proposal.
 */
const ResponseBodiesContext = createContext<readonly string[]>(NO_BODIES);

function responseBodiesOf(parts: UIMessage["parts"]): readonly string[] {
  return parts
    .filter(isToolPart)
    .flatMap((part) =>
      part.state === "output-available"
        ? collectResponseBodies(part.output)
        : [],
    );
}

export function ResponseBodiesProvider({
  parts,
  children,
}: {
  parts: UIMessage["parts"];
  children: ReactNode;
}) {
  const bodies = useMemo(() => responseBodiesOf(parts), [parts]);
  return (
    <ResponseBodiesContext.Provider value={bodies}>
      {children}
    </ResponseBodiesContext.Provider>
  );
}

export function useResponseBodies(): readonly string[] {
  return useContext(ResponseBodiesContext);
}
