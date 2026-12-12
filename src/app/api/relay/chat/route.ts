import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  InvalidToolInputError,
  NoSuchToolError,
  stepCountIs,
  streamText,
  type ToolSet,
  tool,
  type UIMessage,
  type UIMessageChunk,
  zodSchema,
} from "ai";
import { z } from "zod";
import {
  RELAY_MAX_OUTPUT_TOKENS,
  RELAY_PRESET_HEADER,
} from "@/lib/relay/constants";
import {
  mapProviderError,
  type RelayErrorCode,
  TOOL_INVALID_CALL_ERROR,
} from "@/lib/relay/errors";
import {
  hasUnredactedHistorySecret,
  hasUnredactedSecret,
  redactValue,
} from "@/lib/relay/redact";
import { readBodyWithLimit } from "@/lib/relay/server/bodyLimit";
import {
  type GuardRejection,
  guardRelayRequest,
  guardRelayTurn,
  isSameOrigin,
  requestMaxSteps,
} from "@/lib/relay/server/guard";
import {
  getRelayModel,
  relayPresetConfig,
  stripStaleReasoning,
  thinkingForRequest,
} from "@/lib/relay/server/model";
import { buildSystemPrompt } from "@/lib/relay/server/systemPrompt";
import { RELAY_MAX_BODY_BYTES } from "@/lib/relay/tokenBudget";
import {
  enabledToolNames,
  type TurnMessage,
} from "@/lib/relay/tools/loadTools";
import {
  RELAY_TOOL_SCHEMAS,
  type RelayToolName,
} from "@/lib/relay/tools/schemas";

export const maxDuration = 60;

const MAX_MESSAGES = 200;

const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_BAD_GATEWAY = 502;

const messageSchema = z.looseObject({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  parts: z.array(z.looseObject({ type: z.string() })),
});

const contextSchema = z.looseObject({
  workspace: z.looseObject({}),
  chips: z.array(z.looseObject({ kind: z.string(), id: z.string() })),
});

const bodySchema = z.looseObject({
  messages: z.array(messageSchema).min(1).max(MAX_MESSAGES),
  context: contextSchema.optional(),
});

/**
 * Tools are declared with schemas only: no `execute`, so every call streams
 * to the browser, which owns the data and runs it (FR-40).
 */
const allRelayTools: ToolSet = Object.fromEntries(
  Object.entries(RELAY_TOOL_SCHEMAS).map(([name, definition]) => [
    name,
    tool({
      description: definition.description,
      inputSchema: zodSchema<Record<string, unknown>>(definition.inputSchema),
    }),
  ]),
);

type ChatMessage = z.infer<typeof messageSchema>;

/**
 * Only the tools this turn may use are sent (HH-M03). This narrows L-02 and
 * no more: the history is client-supplied and unsigned, so a direct caller
 * who fabricates a `load_tools` call or an attachment list still gets that
 * group.
 */
function toolsForTurn(messages: ChatMessage[]): ToolSet {
  const enabled = enabledToolNames(messages as TurnMessage[]);
  return Object.fromEntries(
    Object.entries(allRelayTools).filter(([name]) =>
      enabled.has(name as RelayToolName),
    ),
  );
}

function errorResponse(
  code: RelayErrorCode,
  status: number,
  retryAfterSeconds?: number,
): Response {
  const headers: Record<string, string> = {};
  if (retryAfterSeconds) headers["Retry-After"] = String(retryAfterSeconds);
  return Response.json(
    { error: code, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) },
    { status, headers },
  );
}

type ReadBody =
  | {
      ok: true;
      messages: ChatMessage[];
      context?: z.infer<typeof contextSchema>;
    }
  | { ok: false; response: Response };

async function readBody(req: Request): Promise<ReadBody> {
  const limited = await readBodyWithLimit(req, RELAY_MAX_BODY_BYTES);
  if (!limited.ok) {
    return {
      ok: false,
      response: errorResponse("context_too_long", HTTP_PAYLOAD_TOO_LARGE),
    };
  }
  let json: unknown;
  try {
    json = JSON.parse(limited.text);
  } catch {
    return {
      ok: false,
      response: errorResponse("relay_unavailable", HTTP_BAD_REQUEST),
    };
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      response: errorResponse("relay_unavailable", HTTP_BAD_REQUEST),
    };
  }
  const { messages, context } = parsed.data;
  // Defence in depth (FR-60): the client redacts, the server refuses what slipped through.
  // Checked separately, as the client redacts them, so the depth limit matches.
  if (
    (context && hasUnredactedSecret(context)) ||
    hasUnredactedHistorySecret(messages)
  ) {
    return {
      ok: false,
      response: errorResponse("relay_unavailable", HTTP_BAD_REQUEST),
    };
  }
  return { ok: true, messages, context };
}

function guardResponse({ code, status, retryAfterSeconds }: GuardRejection) {
  return errorResponse(code, status, retryAfterSeconds);
}

/** Nothing vendor-specific may reach the client or IndexedDB (FR-62). */
function stripProviderMetadata(): TransformStream<
  UIMessageChunk,
  UIMessageChunk
> {
  return new TransformStream({
    transform(chunk, controller) {
      const { providerMetadata: _dropped, ...rest } = chunk as UIMessageChunk &
        Record<string, unknown>;
      controller.enqueue(rest as UIMessageChunk);
    },
  });
}

/**
 * Reasoning is model-written free text and may echo a secret from context;
 * each delta gets the same pattern redaction as other free text. A secret
 * split across two deltas is not caught here.
 */
function redactReasoning(): TransformStream<UIMessageChunk, UIMessageChunk> {
  return new TransformStream({
    transform(chunk, controller) {
      controller.enqueue(
        chunk.type === "reasoning-delta"
          ? { ...chunk, delta: redactValue(chunk.delta) }
          : chunk,
      );
    },
  });
}

/**
 * The SDK follows a rejected call's input error with an output error that
 * carries only the message string, which onStreamError cannot tell from an
 * outage; this gives that output error the input error's wording.
 */
function keepInvalidCallText(): TransformStream<
  UIMessageChunk,
  UIMessageChunk
> {
  const invalidCallIds = new Set<string>();
  return new TransformStream({
    transform(chunk, controller) {
      if (chunk.type === "tool-input-error") {
        invalidCallIds.add(chunk.toolCallId);
      } else if (
        chunk.type === "tool-output-error" &&
        invalidCallIds.has(chunk.toolCallId)
      ) {
        controller.enqueue({ ...chunk, errorText: TOOL_INVALID_CALL_ERROR });
        return;
      }
      controller.enqueue(chunk);
    },
  });
}

/**
 * Records why the model stopped, so the client can tell a cut-off answer
 * (`length`) from a finished one. Provider-neutral: the SDK normalises it.
 */
function finishMetadata({
  part,
}: {
  part: { type: string; finishReason?: string };
}): { finishReason: string } | undefined {
  if (part.type !== "finish" || !part.finishReason) return undefined;
  return { finishReason: part.finishReason };
}

function onStreamError(error: unknown): string {
  // A call the SDK rejected before it ran is the model's slip, not an outage.
  if (
    InvalidToolInputError.isInstance(error) ||
    NoSuchToolError.isInstance(error)
  ) {
    console.warn("[api/relay/chat] model sent an invalid tool call", {
      toolName: error.toolName,
    });
    return TOOL_INVALID_CALL_ERROR;
  }
  const { code } = mapProviderError(error);
  console.error("[api/relay/chat] stream failed", { code });
  return code;
}

export async function POST(req: Request): Promise<Response> {
  if (!isSameOrigin(req)) {
    return errorResponse("relay_unavailable", HTTP_FORBIDDEN);
  }

  // Metered before the body is read, so junk bodies cost a counter hit only.
  const requestGuard = await guardRelayRequest({ req });
  if (!requestGuard.ok) return guardResponse(requestGuard);

  const body = await readBody(req);
  if (!body.ok) return body.response;
  const { messages, context } = body;

  const turnGuard = await guardRelayTurn({
    req,
    lastMessageRole: messages.at(-1)?.role,
  });
  if (!turnGuard.ok) return guardResponse(turnGuard);

  try {
    const maxSteps = requestMaxSteps(req);
    const presetName = req.headers.get(RELAY_PRESET_HEADER);
    const preset = relayPresetConfig(presetName);
    const history = stripStaleReasoning(messages);
    const result = streamText({
      model: getRelayModel(preset.modelId),
      system: buildSystemPrompt(context, maxSteps),
      tools: toolsForTurn(messages),
      messages: await convertToModelMessages(
        history as unknown as UIMessage[],
        { ignoreIncompleteToolCalls: true },
      ),
      // The client owns the per-turn step budget; this only bounds one request.
      // The setting is clamped, never trusted as sent.
      stopWhen: stepCountIs(maxSteps),
      providerOptions: thinkingForRequest(history, presetName),
      maxOutputTokens: RELAY_MAX_OUTPUT_TOKENS,
      abortSignal: req.signal,
    });
    const stream = result
      .toUIMessageStream({
        onError: onStreamError,
        sendReasoning: true,
        sendSources: false,
        messageMetadata: finishMetadata,
      })
      .pipeThrough(redactReasoning())
      .pipeThrough(keepInvalidCallText())
      .pipeThrough(stripProviderMetadata());
    return createUIMessageStreamResponse({ stream });
  } catch (error) {
    const { code, retryAfterSeconds } = mapProviderError(error);
    console.error("[api/relay/chat] request failed", { code });
    return errorResponse(code, HTTP_BAD_GATEWAY, retryAfterSeconds);
  }
}
