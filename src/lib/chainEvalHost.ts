import type {
  EvaluateInput,
  EvaluateRequest,
  EvaluateResponse,
  EvaluateResult,
} from "@/lib/chainEval";
import { RELAY_WORKER_NAME } from "@/lib/chainEvalLockdown";
import {
  CHAIN_ERROR_CODE,
  type ChainErrorCode,
  type ChainErrorParams,
  chainError,
} from "@/lib/chainRunner/errorCodes";

/**
 * Standalone bundle of chainEvalWorker.ts (`bun run build:worker` writes it to
 * public/), served with the worker CSP from next.config.ts. A plain string on purpose:
 * `new URL("./chainEvalWorker.ts", import.meta.url)` makes Turbopack spawn a `blob:`
 * worker, which inherits the page's (absent) CSP instead of the worker's own.
 */
export const EVAL_WORKER_URL = "/sandbox/eval-worker.js";

/** Hard cap on how long a single evaluate block may run before its worker is killed. */
export const EVAL_TIMEOUT_MS = 5000;

/** A worker result that may carry a typed code for failures the host itself raises. */
export type EvaluateFailure = {
  error: string;
  errorCode?: ChainErrorCode;
  errorParams?: ChainErrorParams;
};

type HostResult = EvaluateResult | EvaluateFailure;

const TIMEOUT_FAILURE: EvaluateFailure = chainError(
  CHAIN_ERROR_CODE.EVALUATE_TIMEOUT,
  { ms: EVAL_TIMEOUT_MS },
);
const TERMINATED_FAILURE: EvaluateFailure = chainError(
  CHAIN_ERROR_CODE.EVALUATE_TERMINATED,
);

type PendingCall = {
  resolve: (result: HostResult) => void;
  timeoutId: ReturnType<typeof setTimeout>;
};

export type EvalHost = {
  /**
   * Runs `input` in the sandboxed worker, enforcing {@link EVAL_TIMEOUT_MS}. Concurrent
   * calls are correlated by request id. On timeout the worker is terminated and a fresh
   * one is created for the next call, so a hung script cannot block future evaluations.
   */
  run: (input: EvaluateInput) => Promise<HostResult>;
  /** Terminates and drops the current worker (if any), settling in-flight calls with an
   *  error. Safe to call multiple times; the next call lazily creates a fresh worker. */
  terminate: () => void;
};

/**
 * One host per consumer: each owns its own worker, so a timeout in one never kills
 * another's in-flight evaluation. A `name` selects a worker-side lockdown variant.
 */
export function createEvalHost(options: { name?: string } = {}): EvalHost {
  let worker: Worker | null = null;
  let nextRequestId = 0;
  const pending = new Map<number, PendingCall>();

  /** Settles and forgets every in-flight call. The worker is synchronous, so once it is
   *  killed or errors none of them can ever be answered. */
  function settleAllPending(result: HostResult): void {
    for (const call of pending.values()) {
      clearTimeout(call.timeoutId);
      call.resolve(result);
    }
    pending.clear();
  }

  function settleOne(id: number, result: HostResult): void {
    const call = pending.get(id);
    if (!call) return;
    clearTimeout(call.timeoutId);
    pending.delete(id);
    call.resolve(result);
  }

  function discardWorker(): void {
    worker?.terminate();
    worker = null;
  }

  function createWorker(): Worker {
    // Classic worker: the bundle is a self-contained IIFE.
    const created = new Worker(EVAL_WORKER_URL, { name: options.name });
    // One persistent listener pair per worker; responses are routed by request id.
    created.addEventListener("message", (e: MessageEvent<EvaluateResponse>) => {
      settleOne(e.data.id, e.data.result);
    });
    created.addEventListener("error", (e: ErrorEvent) => {
      if (worker === created) discardWorker();
      settleAllPending({ error: e.message });
    });
    return created;
  }

  function terminate(): void {
    discardWorker();
    settleAllPending(TERMINATED_FAILURE);
  }

  /** Kills the worker after `id` timed out: that call gets the timeout error, every other
   *  in-flight call (blocked behind the same synchronous script) the terminated error. */
  function handleTimeout(id: number): void {
    settleOne(id, TIMEOUT_FAILURE);
    terminate();
  }

  function run(input: EvaluateInput): Promise<HostResult> {
    const id = nextRequestId++;
    worker ??= createWorker();
    const activeWorker = worker;

    return new Promise((resolve) => {
      const timeoutId = setTimeout(() => handleTimeout(id), EVAL_TIMEOUT_MS);
      pending.set(id, { resolve, timeoutId });
      const request: EvaluateRequest = { id, ...input };
      activeWorker.postMessage(request);
    });
  }

  return { run, terminate };
}

// Shared by every Evaluate node; created lazily.
const chainHost = createEvalHost();

export const runInWorker = chainHost.run;
export const terminateChainEvalWorker = chainHost.terminate;

let relayHost: EvalHost | null = null;

/** Dedicated worker for Relay's `query_data`, with `Function` and `eval` blocked. */
export function getRelayEvalHost(): EvalHost {
  relayHost ??= createEvalHost({ name: RELAY_WORKER_NAME });
  return relayHost;
}
