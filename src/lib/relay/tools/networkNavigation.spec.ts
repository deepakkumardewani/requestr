/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_REDACT_CONTEXT } from "../redact";
import { createFakeStoreAccess } from "../storeAccess";
import { createRegistry, executeTool, grantApproval } from "./registry";
import { type NetworkPort, networkTools } from "./network";

vi.mock("@/lib/idb", () => ({ getDB: () => null }));

const registry = createRegistry(networkTools);

const request = (id: string) => ({
  id,
  collectionId: "c1",
  folderId: null,
  name: `Request ${id}`,
  method: "GET" as const,
  url: "https://api.test/orders",
  params: [],
  headers: [],
  auth: { type: "none" as const },
  body: { type: "none" as const, content: "" },
  preScript: "",
  postScript: "",
  createdAt: 1,
  updatedAt: 1,
});

const CHAIN_ROUTE = "/chain/ch1";

function setup(activeRequestId: string | null = null) {
  const store = createFakeStoreAccess({
    requests: [request("r1"), request("r2")],
    chains: [{ id: "ch1", name: "Nightly", blocks: [], nodeIds: ["r1"], edges: [] }],
  } as never).access;
  const port: NetworkPort = {
    send: vi.fn(async () => ({
      response: {
        status: 200,
        statusText: "OK",
        headers: {},
        body: "",
        duration: 1,
        size: 0,
        url: "https://api.test/orders",
        method: "GET",
        timestamp: 1,
      },
      scripts: {},
    })),
    runChain: vi.fn(async () => ({
      status: "passed" as const,
      counts: { passed: 1, failed: 0, skipped: 0, aborted: 0 },
      failed: [],
    })),
  } as never;
  const navigate = vi.fn();
  const writer = {
    tabs: () => (activeRequestId ? [{ tabId: "t1", requestId: activeRequestId }] : []),
    activeTabId: () => (activeRequestId ? "t1" : null),
    openRequest: vi.fn(() => "t2"),
  };
  const run = (name: string, input: unknown, approved = true) =>
    executeTool(registry, name, input, {
      store,
      redact: DEFAULT_REDACT_CONTEXT,
      network: port,
      navigate,
      write: { writer } as never,
      approval: approved ? grantApproval() : undefined,
    });
  return { run, navigate, writer, port };
}

describe("run_chain navigation", () => {
  beforeEach(() => window.history.replaceState(null, "", "/"));
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("navigates once to the chain route when the user is elsewhere", async () => {
    const { run, navigate } = setup();
    await run("run_chain", { chainId: "ch1", fromNodeId: null });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(CHAIN_ROUTE);
  });

  it("does not navigate when the run was not approved", async () => {
    const { run, navigate, port } = setup();
    await run("run_chain", { chainId: "ch1", fromNodeId: null }, false);
    expect(navigate).not.toHaveBeenCalled();
    expect(port.runChain).not.toHaveBeenCalled();
  });

  it("does not navigate when already on the chain page", async () => {
    window.history.replaceState(null, "", CHAIN_ROUTE);
    const { run, navigate, port } = setup();
    await run("run_chain", { chainId: "ch1", fromNodeId: null });
    expect(navigate).not.toHaveBeenCalled();
    expect(port.runChain).toHaveBeenCalledTimes(1);
  });

  it("does not navigate when the start node is not in the chain", async () => {
    const { run, navigate } = setup();
    const result = await run("run_chain", { chainId: "ch1", fromNodeId: "nope" });
    expect(result).toMatchObject({ ok: false });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("runs without a navigate callback", async () => {
    const { port } = setup();
    const store = createFakeStoreAccess({ requests: [], chains: [{ id: "ch1", name: "N", blocks: [], nodeIds: [], edges: [] }] } as never).access;
    const result = await executeTool(registry, "run_chain", { chainId: "ch1", fromNodeId: null }, {
      store,
      redact: DEFAULT_REDACT_CONTEXT,
      network: port,
      approval: grantApproval(),
    });
    expect(result).toMatchObject({ ok: true });
  });
});

describe("send_request tab focus", () => {
  beforeEach(() => window.history.replaceState(null, "", "/"));
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("navigates to the workspace when sent from another page", async () => {
    window.history.replaceState(null, "", "/settings");
    const { run, navigate, writer } = setup("r1");
    await run("send_request", { requestId: "r1" });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("/app");
    expect(writer.openRequest).not.toHaveBeenCalled();
  });

  it("does not navigate when already on the workspace", async () => {
    window.history.replaceState(null, "", "/app");
    const { run, navigate } = setup("r2");
    await run("send_request", { requestId: "r1" });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not navigate when the send was not approved", async () => {
    window.history.replaceState(null, "", "/chain/ch1");
    const { run, navigate } = setup("r2");
    await run("send_request", { requestId: "r1" }, false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("opens the request tab once when it is not active", async () => {
    const { run, writer } = setup("r2");
    await run("send_request", { requestId: "r1" });
    expect(writer.openRequest).toHaveBeenCalledTimes(1);
    expect(writer.openRequest).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }));
  });

  it("opens the tab when no tab is open", async () => {
    const { run, writer } = setup(null);
    await run("send_request", { requestId: "r1" });
    expect(writer.openRequest).toHaveBeenCalledTimes(1);
  });

  it("does not reopen the tab when it is already active", async () => {
    const { run, writer } = setup("r1");
    await run("send_request", { requestId: "r1" });
    expect(writer.openRequest).not.toHaveBeenCalled();
  });

  it("does not open a tab when the send was not approved", async () => {
    const { run, writer, port } = setup("r2");
    await run("send_request", { requestId: "r1" }, false);
    expect(writer.openRequest).not.toHaveBeenCalled();
    expect(port.send).not.toHaveBeenCalled();
  });

  it("does not open a tab for an unknown request", async () => {
    const { run, writer } = setup("r2");
    await run("send_request", { requestId: "ghost" });
    expect(writer.openRequest).not.toHaveBeenCalled();
  });
});
