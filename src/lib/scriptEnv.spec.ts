import { beforeEach, describe, expect, it, vi } from "vitest";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";
import type { EnvironmentModel } from "@/types";
import { applyScriptEnvWrites, runScriptOnActiveEnv } from "./scriptEnv";

const mocks = vi.hoisted(() => ({ put: vi.fn() }));

vi.mock("@/lib/idb", () => ({
  getDB: () => Promise.resolve({ put: mocks.put }),
}));

vi.mock("@/lib/analytics/adapter", () => ({ track: vi.fn() }));

const RESPONSE = {
  status: 200,
  statusText: "OK",
  headers: {},
  body: '{"accessToken":"tok-123"}',
};

const POST_SCRIPT =
  'const d = rq.response.json(); rq.environment.set("ACCESS_TOKEN", d.accessToken);';

function env(id: string, value = "stale"): EnvironmentModel {
  return {
    id,
    name: id,
    variables: [
      {
        id: `${id}-v`,
        key: "ACCESS_TOKEN",
        initialValue: "",
        currentValue: value,
        isSecret: true,
      },
    ],
    createdAt: 0,
    updatedAt: 0,
  };
}

function runPost(script = POST_SCRIPT) {
  return runScriptOnActiveEnv({ phase: "post", script, response: RESPONSE });
}

beforeEach(() => {
  mocks.put.mockClear();
  useEnvironmentsStore.setState({
    environments: [env("dev"), env("prod", "prod-token")],
    activeEnvId: "dev",
  });
});

describe("runScriptOnActiveEnv", () => {
  it("writes to the active env only, persists it and feeds the next {{VAR}}", async () => {
    const out = runPost();

    expect(out.envWritesDropped).toBe(false);
    const store = useEnvironmentsStore.getState();
    expect(store.getVariable("ACCESS_TOKEN")).toBe("tok-123");
    expect(store.resolveVariables("Bearer {{ACCESS_TOKEN}}")).toBe(
      "Bearer tok-123",
    );
    const prod = store.environments.find((e) => e.id === "prod");
    expect(prod?.variables[0].currentValue).toBe("prod-token");
    // The secret flag survives a script write.
    const dev = store.environments.find((e) => e.id === "dev");
    expect(dev?.variables[0].isSecret).toBe(true);

    await vi.waitFor(() =>
      expect(mocks.put).toHaveBeenCalledWith(
        "environments",
        expect.objectContaining({ id: "dev" }),
      ),
    );
  });

  it("reads the live active env at call time", () => {
    useEnvironmentsStore.setState({ activeEnvId: "prod" });
    const out = runPost('console.log(rq.environment.get("ACCESS_TOKEN"));');
    expect(out.logs).toEqual(["prod-token"]);
  });

  it("reports dropped writes when there is no active env", () => {
    useEnvironmentsStore.setState({ activeEnvId: null });
    const out = runPost();

    expect(out.envWritesDropped).toBe(true);
    expect(out.envWrites).toEqual([{ key: "ACCESS_TOKEN", value: "tok-123" }]);
    expect(out.logs.at(-1)).toBe(
      "[warn] No active environment — rq.environment.set ignored for: ACCESS_TOKEN",
    );
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("does nothing to the store when the script writes no variables", () => {
    const out = runPost("console.log(rq.response.status);");
    expect(out).toMatchObject({ logs: ["200"], envWritesDropped: false });
    expect(mocks.put).not.toHaveBeenCalled();
  });
});

describe("applyScriptEnvWrites", () => {
  it("returns false and writes nothing when the active env id is stale", () => {
    useEnvironmentsStore.setState({ activeEnvId: "deleted" });
    expect(applyScriptEnvWrites([{ key: "A", value: "1" }])).toBe(false);
    expect(mocks.put).not.toHaveBeenCalled();
  });
});
