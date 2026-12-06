import { Extension } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ATTACHMENT_PILL_NODE } from "./editorTypes";

/**
 * A contextual hint shown after a draft's pills while the user has typed
 * nothing (e.g. the URL-bar wand: [request pill] "Build or modify this
 * request…"). Unlike a selected prefill it is never part of the document, so a
 * click into the composer can never splice it into the message.
 */
export const draftHintKey = new PluginKey<string | null>("relayDraftHint");

export const DRAFT_HINT_TEST_ID = "relay-composer-hint";
const HINT_CLASS = "pointer-events-none select-none text-muted-foreground";

function hasPill(doc: PmNode): boolean {
  let found = false;
  doc.descendants((node) => {
    if (node.type.name === ATTACHMENT_PILL_NODE) found = true;
    return !found;
  });
  return found;
}

/** Sets (or with null, clears) the hint on the editor's next state. */
export function setDraftHint(
  tr: Transaction,
  hint: string | null,
): Transaction {
  return tr.setMeta(draftHintKey, hint);
}

function hintWidget(hint: string): HTMLElement {
  const span = document.createElement("span");
  span.className = HINT_CLASS;
  span.dataset.testid = DRAFT_HINT_TEST_ID;
  span.textContent = hint;
  return span;
}

function decorationsFor(doc: PmNode, hint: string | null): DecorationSet {
  if (!hint || doc.textContent.trim() !== "" || !hasPill(doc)) {
    return DecorationSet.empty;
  }
  // End of the last paragraph's content, right after the pills.
  const widget = Decoration.widget(
    doc.content.size - 1,
    () => hintWidget(hint),
    {
      side: 1,
      ignoreSelection: true,
    },
  );
  return DecorationSet.create(doc, [widget]);
}

export const DraftHintExtension = Extension.create({
  name: "relayDraftHint",
  addProseMirrorPlugins() {
    return [
      new Plugin<string | null>({
        key: draftHintKey,
        state: {
          init: () => null,
          apply(tr, hint) {
            const next = tr.getMeta(draftHintKey);
            if (next !== undefined) return next as string | null;
            // The hint belongs to its pills: once they are gone (sent, cleared), so is it.
            return tr.docChanged && !hasPill(tr.doc) ? null : hint;
          },
        },
        props: {
          decorations: (state) =>
            decorationsFor(state.doc, draftHintKey.getState(state) ?? null),
        },
      }),
    ];
  },
});
