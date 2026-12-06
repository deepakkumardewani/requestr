// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EnvironmentModel } from "@/types";
import {
  downloadEnvironment,
  environmentExportFileName,
  SECRET_MASK,
  serializeEnvironment,
} from "./environmentExport";

function makeEnv(overrides: Partial<EnvironmentModel> = {}): EnvironmentModel {
  return {
    id: "env-1",
    name: "Staging",
    variables: [
      {
        id: "v1",
        key: "HOST",
        initialValue: "example.com",
        currentValue: "live.example.com",
        isSecret: false,
      },
      {
        id: "v2",
        key: "TOKEN",
        initialValue: "init-secret",
        currentValue: "cur-secret",
        isSecret: true,
      },
      {
        id: "v3",
        key: "EMPTY_SECRET",
        initialValue: "",
        currentValue: "",
        isSecret: true,
      },
    ],
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

describe("serializeEnvironment", () => {
  it("masks filled secret values by default", () => {
    const result = serializeEnvironment(makeEnv(), { includeSecrets: false });
    expect(result.variables[1]).toEqual({
      key: "TOKEN",
      initialValue: SECRET_MASK,
      currentValue: SECRET_MASK,
      isSecret: true,
    });
  });

  it("keeps empty secret values empty instead of masking", () => {
    const result = serializeEnvironment(makeEnv(), { includeSecrets: false });
    expect(result.variables[2]).toMatchObject({
      initialValue: "",
      currentValue: "",
      isSecret: true,
    });
  });

  it("leaves non-secret values untouched", () => {
    const result = serializeEnvironment(makeEnv(), { includeSecrets: false });
    expect(result.variables[0]).toEqual({
      key: "HOST",
      initialValue: "example.com",
      currentValue: "live.example.com",
      isSecret: false,
    });
  });

  it("includes real secret values when opted in", () => {
    const result = serializeEnvironment(makeEnv(), { includeSecrets: true });
    expect(result.variables[1]).toMatchObject({
      initialValue: "init-secret",
      currentValue: "cur-secret",
    });
  });

  it("exports name and omits internal ids and timestamps", () => {
    const result = serializeEnvironment(makeEnv(), { includeSecrets: true });
    expect(result.name).toBe("Staging");
    expect(Object.keys(result).sort()).toEqual(["name", "variables"]);
    expect(Object.keys(result.variables[0]).sort()).toEqual([
      "currentValue",
      "initialValue",
      "isSecret",
      "key",
    ]);
  });

  it("handles an environment with no variables", () => {
    const result = serializeEnvironment(makeEnv({ variables: [] }), {
      includeSecrets: false,
    });
    expect(result.variables).toEqual([]);
  });
});

describe("environmentExportFileName", () => {
  it.each([
    ["Staging", "staging.env.json"],
    ["  My Prod / EU  ", "my-prod-eu.env.json"],
    ["--edge--", "edge.env.json"],
    ["!!!", "environment.env.json"],
    ["", "environment.env.json"],
  ])("maps %j to %s", (name, expected) => {
    expect(environmentExportFileName(makeEnv({ name }))).toBe(expected);
  });
});

describe("downloadEnvironment", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function stubUrl() {
    const createObjectURL = vi.fn(() => "blob:fake");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    return { createObjectURL, revokeObjectURL };
  }

  it("downloads a masked JSON file and cleans up", async () => {
    const { createObjectURL, revokeObjectURL } = stubUrl();
    let clicked: HTMLAnchorElement | null = null;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
      function (this: HTMLAnchorElement) {
        clicked = this;
      },
    );

    downloadEnvironment(makeEnv(), { includeSecrets: false });

    expect(clicked).not.toBeNull();
    expect(clicked!.download).toBe("staging.env.json");
    expect(clicked!.href).toBe("blob:fake");
    expect(document.body.contains(clicked)).toBe(false);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake");

    const blob = (createObjectURL.mock.calls[0] as unknown[])[0] as Blob;
    expect(blob.type).toBe("application/json");
    const parsed = JSON.parse(await blob.text());
    expect(parsed.variables[1].currentValue).toBe(SECRET_MASK);
  });

  it("includes secrets in the file when opted in", async () => {
    const { createObjectURL } = stubUrl();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
      () => undefined,
    );

    downloadEnvironment(makeEnv(), { includeSecrets: true });

    const blob = (createObjectURL.mock.calls[0] as unknown[])[0] as Blob;
    const parsed = JSON.parse(await blob.text());
    expect(parsed.variables[1].currentValue).toBe("cur-secret");
  });
});
