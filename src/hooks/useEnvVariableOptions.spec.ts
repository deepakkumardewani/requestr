/** @vitest-environment happy-dom */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { SECRET_VALUE_MASK } from "@/lib/constants";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";
import type { EnvironmentModel, EnvVariable } from "@/types";
import { useEnvVariableOptions } from "./useEnvVariableOptions";

function makeVar(key: string, value = "", isSecret = false): EnvVariable {
  return {
    id: `var-${key}`,
    key,
    initialValue: value,
    currentValue: "",
    isSecret,
  };
}

function makeEnv(id: string, variables: EnvVariable[]): EnvironmentModel {
  return { id, name: id, variables, createdAt: 0, updatedAt: 0 };
}

describe("useEnvVariableOptions", () => {
  beforeEach(() => {
    useEnvironmentsStore.setState({ environments: [], activeEnvId: null });
  });

  it("returns [] when there is no active environment", () => {
    useEnvironmentsStore.setState({
      environments: [makeEnv("e1", [makeVar("apiUrl")])],
      activeEnvId: null,
    });
    const { result } = renderHook(() => useEnvVariableOptions());
    expect(result.current).toEqual([]);
  });

  it("returns [] when activeEnvId does not match any environment", () => {
    useEnvironmentsStore.setState({
      environments: [makeEnv("e1", [makeVar("k")])],
      activeEnvId: "missing-id",
    });
    const { result } = renderHook(() => useEnvVariableOptions());
    expect(result.current).toEqual([]);
  });

  it("returns names with previews, masking secrets", () => {
    useEnvironmentsStore.setState({
      environments: [
        makeEnv("e1", [
          makeVar("USERNAME", "emilys"),
          makeVar("PASSWORD", "hunter2", true),
        ]),
      ],
      activeEnvId: "e1",
    });
    const { result } = renderHook(() => useEnvVariableOptions());
    expect(result.current).toEqual([
      { key: "USERNAME", preview: "emilys", isSecret: false },
      { key: "PASSWORD", preview: SECRET_VALUE_MASK, isSecret: true },
    ]);
  });

  it("updates when switching active environment", () => {
    useEnvironmentsStore.setState({
      environments: [
        makeEnv("alpha", [makeVar("a1"), makeVar("a2")]),
        makeEnv("beta", [makeVar("bOnly")]),
      ],
      activeEnvId: "alpha",
    });
    const { result, rerender } = renderHook(() => useEnvVariableOptions());
    expect(result.current.map((o) => o.key)).toEqual(["a1", "a2"]);

    act(() => {
      useEnvironmentsStore.getState().setActiveEnv("beta");
    });
    rerender();

    expect(result.current.map((o) => o.key)).toEqual(["bOnly"]);
  });
});
