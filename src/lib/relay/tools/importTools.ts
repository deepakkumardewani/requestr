import type { UIMessage } from "ai";
import { parseDotEnvContent } from "@/lib/dotenvImport";
import { fetchSpecFromUrl, IMPORT_URL_MAX_BYTES } from "@/lib/importFromUrl";
import { type ImportScanPayload, scanFileContent } from "@/lib/importScanner";
import type { ParsedPostmanCollection } from "@/lib/postmanParser";
import { generateId } from "@/lib/utils";
import type {
  CollectionFolderModel,
  CollectionModel,
  EnvironmentModel,
  RequestModel,
} from "@/types";
import { commitChange, type WriteContext } from "../changeLog";
import {
  RELAY_IMPORT_MAX_MESSAGE_BYTES,
  RELAY_IMPORT_MAX_REQUESTS,
} from "../constants";
import { isSensitiveName } from "../redact";
import type { StoreAccess } from "../storeAccess";
import type { ConfirmPreview, ToolImpl, ToolOutcome } from "./registry";
import type { RelayToolInput } from "./schemas";

/**
 * import_collection (F3.4). The spec comes from the user's own message (never
 * from a tool argument) or from the SSRF-guarded import route. It is parsed by
 * the same code as Sidebar > Import, shown on the card as counts and names,
 * then written as one logged change so a single Undo removes it. Nothing is
 * sent, and the result never carries spec text or variable values.
 */

type ImportInput = RelayToolInput<"import_collection">;
type DocumentFormat = Exclude<ImportInput["format"], "dotenv">;

type TreePlan = {
  kind: "tree";
  name: string;
  data: ParsedPostmanCollection;
};
type EnvPlan = {
  kind: "env";
  name: string;
  variables: { key: string; value: string }[];
};
type ImportPlan = TreePlan | EnvPlan;
type Planned = { ok: true; plan: ImportPlan } | { ok: false; error: string };

const ok = (data: unknown): ToolOutcome => ({ ok: true, data });
const fail = (error: string): ToolOutcome => ({ ok: false, error });

const USE_SIDEBAR_IMPORT = "Use Sidebar > Import instead.";
const NO_MESSAGE_TEXT =
  "there is no text in the user's message to import: ask them to paste the file";
const NO_BLOCK = `no importable block found in the message. Ask the user to paste the file. ${USE_SIDEBAR_IMPORT}`;
const URL_REQUIRED = 'source "url" needs a url';
const URL_NOT_ALLOWED = 'a url is only used with source "url"';
const OVER_BYTES = `the pasted text is over the ${RELAY_IMPORT_MAX_MESSAGE_BYTES / 1000} KB limit for chat imports. ${USE_SIDEBAR_IMPORT}`;
const URL_OVER_BYTES = `the file at the link is over the ${IMPORT_URL_MAX_BYTES / 1000} KB limit. ${USE_SIDEBAR_IMPORT}`;
const OVER_REQUESTS = (count: number) =>
  `the file has ${count} requests, over the limit of ${RELAY_IMPORT_MAX_REQUESTS} for chat imports. ${USE_SIDEBAR_IMPORT}`;
const MISMATCH = (asked: string, found: string) =>
  `the file is ${found}, not ${asked}: call again with format "${found}"`;
const EMPTY_ENV = "no KEY=value lines found to import as an environment";
const STOPPED = "stopped by the user before anything was imported";
const ENV_NAME = "Imported .env";
const PREVIEW_NAMES_MAX = 5;
const PREVIEW_NAME_CHARS = 80;
const FENCE = /```[\w.+-]*[ \t]*\r?\n([\s\S]*?)```/;

/** The pasted file in a message: the first fenced block, else the JSON object, else the whole text. */
export function extractImportBlock(
  text: string,
  format: ImportInput["format"],
): string | null {
  const fenced = FENCE.exec(text)?.[1]?.trim();
  if (fenced) return fenced;
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (format === "dotenv") return trimmed;
  const open = trimmed.indexOf("{");
  const close = trimmed.lastIndexOf("}");
  const looksYaml = /^\s*(openapi|swagger|_type|type)\s*:/m.test(trimmed);
  if (!looksYaml && open >= 0 && close > open) {
    return trimmed.slice(open, close + 1);
  }
  return trimmed;
}

const byteLength = (text: string) => new TextEncoder().encode(text).length;

function planDocument(text: string, format: DocumentFormat): Planned {
  const scan = scanFileContent(text, "pasted file");
  if (!scan.ok) return { ok: false, error: scan.error };
  const { payload } = scan;
  if (payload.format !== format && payload.format !== "curl") {
    return { ok: false, error: MISMATCH(format, payload.format) };
  }
  if (payload.format === "curl") {
    return { ok: false, error: MISMATCH(format, "an unsupported format") };
  }
  const data =
    payload.format === "openapi" ? fromOpenApi(payload) : payload.data;
  if (data.requests.length > RELAY_IMPORT_MAX_REQUESTS) {
    return { ok: false, error: OVER_REQUESTS(data.requests.length) };
  }
  return { ok: true, plan: { kind: "tree", name: data.name, data } };
}

type OpenApiPayload = Extract<ImportScanPayload, { format: "openapi" }>;

/** An OpenAPI collection has no folders, so its drafts map straight onto parsed requests. */
function fromOpenApi(payload: OpenApiPayload): ParsedPostmanCollection {
  return {
    name: payload.collectionName,
    folders: [],
    requests: payload.requests.map((draft, order) => ({
      name: draft.name,
      method: draft.method,
      url: draft.url,
      params: draft.params,
      headers: draft.headers,
      auth: draft.auth,
      body: draft.body,
      folderTempId: null,
      order,
    })),
  };
}

function planEnvironment(text: string): Planned {
  const variables = parseDotEnvContent(text);
  if (variables.length === 0) return { ok: false, error: EMPTY_ENV };
  return { ok: true, plan: { kind: "env", name: ENV_NAME, variables } };
}

function planImport(text: string, format: ImportInput["format"]): Planned {
  return format === "dotenv"
    ? planEnvironment(text)
    : planDocument(text, format);
}

function planFromMessage(
  messageText: string,
  format: ImportInput["format"],
): Planned {
  if (!messageText.trim()) return { ok: false, error: NO_MESSAGE_TEXT };
  if (byteLength(messageText) > RELAY_IMPORT_MAX_MESSAGE_BYTES) {
    return { ok: false, error: OVER_BYTES };
  }
  const block = extractImportBlock(messageText, format);
  return block ? planImport(block, format) : { ok: false, error: NO_BLOCK };
}

async function planFromUrl(
  url: string,
  format: ImportInput["format"],
  signal: AbortSignal | undefined,
): Promise<Planned> {
  const fetched = await fetchSpecFromUrl(url, signal);
  if (!fetched.ok) return { ok: false, error: fetched.error };
  if (byteLength(fetched.text) > IMPORT_URL_MAX_BYTES) {
    return { ok: false, error: URL_OVER_BYTES };
  }
  return planImport(fetched.text.trim(), format);
}

function inputProblem({ source, url }: ImportInput): string | null {
  if (source === "url" && !url?.trim()) return URL_REQUIRED;
  if (source === "message" && url) return URL_NOT_ALLOWED;
  return null;
}

/** A name that never collides with an existing one: a suffix, never an overwrite. */
export function uniqueName(base: string, taken: readonly string[]): string {
  const lower = new Set(taken.map((name) => name.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  let suffix = 2;
  while (lower.has(`${base} (${suffix})`.toLowerCase())) suffix += 1;
  return `${base} (${suffix})`;
}

function treeModels(
  data: ParsedPostmanCollection,
  collectionName: string,
): {
  collection: CollectionModel;
  folders: CollectionFolderModel[];
  requests: RequestModel[];
} {
  const now = Date.now();
  const collection: CollectionModel = {
    id: generateId(),
    name: collectionName,
    createdAt: now,
    updatedAt: now,
  };
  const folderIdByTempId = new Map<string, string>();
  const folders = data.folders.map((folder): CollectionFolderModel => {
    const id = generateId();
    folderIdByTempId.set(folder.tempId, id);
    return {
      id,
      collectionId: collection.id,
      name: folder.name,
      parentFolderId: folder.parentTempId
        ? (folderIdByTempId.get(folder.parentTempId) ?? null)
        : null,
      order: folder.order,
    };
  });
  const requests = data.requests.map(
    (request, index): RequestModel => ({
      id: generateId(),
      collectionId: collection.id,
      folderId: request.folderTempId
        ? (folderIdByTempId.get(request.folderTempId) ?? null)
        : null,
      name: request.name,
      method: request.method,
      url: request.url,
      params: request.params,
      headers: request.headers,
      auth: request.auth,
      body: request.body,
      preScript: "",
      postScript: "",
      createdAt: now + index,
      updatedAt: now + index,
    }),
  );
  return { collection, folders, requests };
}

/** Variables whose names look like secrets are stored as secret, so the UI masks them. */
function environmentModel(plan: EnvPlan, name: string): EnvironmentModel {
  const now = Date.now();
  return {
    id: generateId(),
    name,
    variables: plan.variables.map(({ key, value }) => ({
      id: generateId(),
      key,
      initialValue: value,
      currentValue: value,
      isSecret: isSensitiveName(key),
    })),
    createdAt: now,
    updatedAt: now,
  };
}

/** The name Approve will create: shared by the card and the commit so they cannot drift. */
function resolvedName(plan: ImportPlan, store: StoreAccess): string {
  const taken =
    plan.kind === "tree"
      ? store.collections().map((collection) => collection.name)
      : store.environments().map((environment) => environment.name);
  return uniqueName(plan.name, taken);
}

async function commitTree(
  write: WriteContext | undefined,
  plan: TreePlan,
  name: string,
): Promise<ToolOutcome> {
  const { collection, folders, requests } = treeModels(plan.data, name);
  const committed = await commitChange(
    write,
    {
      entity: "tree",
      entityId: collection.id,
      summary: `Imported "${name}" (${requests.length} requests)`,
      before: null,
      mutate: () => {
        write?.writer.put("collection", collection);
        for (const folder of folders) write?.writer.put("folder", folder);
        for (const request of requests) write?.writer.put("request", request);
      },
    },
    { collectionId: collection.id, createdIds: [collection.id] },
  );
  if (!committed.ok) return committed;
  return ok({
    ...committed.data,
    name,
    collections: 1,
    folders: folders.length,
    requests: requests.length,
    environments: 0,
  });
}

async function commitEnvironment(
  write: WriteContext | undefined,
  plan: EnvPlan,
  name: string,
): Promise<ToolOutcome> {
  const environment = environmentModel(plan, name);
  const committed = await commitChange(
    write,
    {
      entity: "environment",
      entityId: environment.id,
      summary: `Imported environment "${name}" (${plan.variables.length} variables)`,
      before: null,
      mutate: () => write?.writer.put("environment", environment),
    },
    { environmentId: environment.id, createdIds: [environment.id] },
  );
  if (!committed.ok) return committed;
  return ok({
    ...committed.data,
    name,
    collections: 0,
    folders: 0,
    requests: 0,
    environments: 1,
    variables: plan.variables.length,
  });
}

const clip = (name: string) => name.slice(0, PREVIEW_NAME_CHARS);

function countsLine(plan: ImportPlan): string {
  if (plan.kind === "env") {
    return `0 collections, 0 folders, 0 requests, 1 environment (${plan.variables.length} variables)`;
  }
  const { folders, requests } = plan.data;
  return `1 collection, ${folders.length} folders, ${requests.length} requests, 0 environments`;
}

function previewOf(plan: ImportPlan, store: StoreAccess): ConfirmPreview {
  const name = resolvedName(plan, store);
  const names =
    plan.kind === "env"
      ? [name]
      : [name, ...plan.data.requests.map((request) => request.name)];
  return {
    action: "change",
    severity: "caution",
    targets: names.slice(0, PREVIEW_NAMES_MAX).map(clip),
    // Every created item (the collection or environment plus its requests), so the headline matches the list.
    count: names.length,
    detail: countsLine(plan),
  };
}

const URL_PREVIEW: ConfirmPreview = {
  action: "change",
  severity: "caution",
  targets: [],
  count: 0,
  detail:
    "Fetches the file from the link through the guarded import route, then imports it. Nothing is sent to the API in it.",
};

const importCollection: ToolImpl<"import_collection"> = {
  name: "import_collection",
  validate: (input) => inputProblem(input),
  // The card reads the stored thread's text, as the run does, so a reload or a
  // thread switch cannot show counts for a different file than Approve imports.
  describe: (input, store, turn): ConfirmPreview => {
    if (input.source === "url") {
      return { ...URL_PREVIEW, targets: [clip(input.url ?? "")] };
    }
    const planned = planFromMessage(turn?.userText ?? "", input.format);
    return planned.ok
      ? previewOf(planned.plan, store)
      : { ...URL_PREVIEW, detail: planned.error, blocked: true };
  },
  run: async (input, { write, store, signal, latestUserText }) => {
    const planned =
      input.source === "url"
        ? await planFromUrl(input.url ?? "", input.format, signal)
        : planFromMessage(latestUserText ?? "", input.format);
    if (!planned.ok) return fail(planned.error);
    if (signal?.aborted) return fail(STOPPED);
    const { plan } = planned;
    const name = resolvedName(plan, store);
    return plan.kind === "tree"
      ? commitTree(write, plan, name)
      : commitEnvironment(write, plan, name);
  },
};

export const importTools = [importCollection] as const;

/** The user's latest message as plain text; attachment detail is added only to the outgoing copy, never stored. */
export function latestUserMessageText(messages: readonly UIMessage[]): string {
  const latest = messages.findLast((message) => message.role === "user");
  return (latest?.parts ?? [])
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
}
