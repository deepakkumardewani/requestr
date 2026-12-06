import { javascriptLanguage } from "@codemirror/lang-javascript";
import {
  mistakenGlobalWarning,
  scriptGlobalReplacement,
} from "@/lib/scriptHints";

export type ScriptHint = {
  from: number;
  to: number;
  message: string;
  fix: { label: string; insert: string };
};

type NameRef = { from: number; to: number; name: string };

/** Bare identifier references plus every locally declared name (vars, params, functions). */
function collectNames(code: string) {
  const declared = new Set<string>();
  const refs: NameRef[] = [];
  javascriptLanguage.parser.parse(code).iterate({
    enter(node) {
      // Property accesses (`x.response`) parse as PropertyName, so never land here.
      if (node.name === "VariableDefinition") {
        declared.add(code.slice(node.from, node.to));
      } else if (node.name === "PatternProperty") {
        // Shorthand destructuring (`const { response } = rq`) declares the
        // name through a PropertyName with no VariableDefinition beside it.
        const shorthand = node.node.getChild("VariableDefinition")
          ? null
          : node.node.getChild("PropertyName");
        if (shorthand) declared.add(code.slice(shorthand.from, shorthand.to));
      } else if (node.name === "VariableName") {
        const name = code.slice(node.from, node.to);
        refs.push({ from: node.from, to: node.to, name });
      }
    },
  });
  return { declared, refs };
}

function toHint(ref: NameRef): ScriptHint[] {
  const replacement = scriptGlobalReplacement(ref.name);
  if (!replacement) return [];
  return [
    {
      from: ref.from,
      to: ref.to,
      message: mistakenGlobalWarning(replacement),
      fix: { label: `Use ${replacement}`, insert: replacement },
    },
  ];
}

/**
 * Warns on bare `res`, `response`, `pm`, `environment` — globals from other
 * tools that don't exist here — unless the script declares them itself.
 */
export function findMistakenGlobals(code: string): ScriptHint[] {
  if (!code.trim()) return [];
  const { declared, refs } = collectNames(code);
  return refs.filter((ref) => !declared.has(ref.name)).flatMap(toHint);
}

export type LintResult =
  | { ok: true }
  | { ok: false; message: string; line?: number; column?: number };

/**
 * Runs a lightweight client-side syntax check by attempting to compile the
 * script with `new Function()`. Extracts line/column info from the thrown
 * SyntaxError when available.
 */
export function checkSyntax(code: string): LintResult {
  if (!code.trim()) return { ok: true };

  try {
    // eslint-disable-next-line no-new-func
    new Function(code);
    return { ok: true };
  } catch (err) {
    if (!(err instanceof SyntaxError)) {
      return { ok: false, message: String(err) };
    }

    const raw = err.message;
    // V8 appends " (<anonymous>:LINE:COL)" to the message
    const match = raw.match(/\(.*?:(\d+):(\d+)\)/);
    if (match) {
      // new Function wraps code in a function body, so line 1 is the function
      // prologue — subtract 1 to get the user's line number.
      const line = Math.max(1, Number(match[1]) - 1);
      const column = Number(match[2]);
      const baseMsg = raw.replace(/\s*\(.*?:\d+:\d+\)/, "").trim();
      return { ok: false, message: baseMsg, line, column };
    }

    return { ok: false, message: raw };
  }
}
