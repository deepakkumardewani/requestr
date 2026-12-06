import { describe, expect, it } from "vitest";
import { SECRET_VALUE_MASK } from "@/lib/constants";
import type { EnvVariable } from "@/types";
import {
  applyEnvCompletion,
  type EnvOption,
  envValuePreview,
  filterEnvOptions,
  findEnvTrigger,
  replaceableTailLength,
  toEnvOptions,
} from "./envAutocomplete";

const OPTIONS: EnvOption[] = [
  { key: "USERNAME", preview: "emilys", isSecret: false },
  { key: "USER_PASSWORD", preview: SECRET_VALUE_MASK, isSecret: true },
  { key: "BASE_URL", preview: "https://dummyjson.com", isSecret: false },
];

function variable(overrides: Partial<EnvVariable>): EnvVariable {
  return {
    id: "v",
    key: "K",
    initialValue: "",
    currentValue: "",
    isSecret: false,
    ...overrides,
  };
}

describe("findEnvTrigger", () => {
  it("opens right after {{ at the end", () => {
    expect(findEnvTrigger("x {{", 4)).toEqual({ from: 4, caret: 4, prefix: "" });
  });

  it("captures the typed prefix", () => {
    expect(findEnvTrigger("{{US", 4)).toEqual({ from: 2, caret: 4, prefix: "US" });
  });

  it("works with the caret in the middle of the text", () => {
    const text = "https://{{BA/users";
    expect(findEnvTrigger(text, 12)).toEqual({
      from: 10,
      caret: 12,
      prefix: "BA",
    });
  });

  it("stays closed after a completed template or without {{", () => {
    expect(findEnvTrigger("{{USERNAME}}", 12)).toBeNull();
    expect(findEnvTrigger("plain {", 7)).toBeNull();
    expect(findEnvTrigger("{{US ER", 7)).toBeNull();
  });
});

describe("filterEnvOptions", () => {
  it("filters case-insensitively by prefix", () => {
    expect(filterEnvOptions(OPTIONS, "us").map((o) => o.key)).toEqual([
      "USERNAME",
      "USER_PASSWORD",
    ]);
    expect(filterEnvOptions(OPTIONS, "")).toHaveLength(OPTIONS.length);
    expect(filterEnvOptions(OPTIONS, "zzz")).toEqual([]);
  });
});

describe("replaceableTailLength", () => {
  it("consumes auto-closed braces", () => {
    expect(replaceableTailLength("}}")).toBe(2);
    expect(replaceableTailLength("}rest")).toBe(1);
  });

  it("consumes the rest of a name being retyped", () => {
    expect(replaceableTailLength("ERNAME}}/x")).toBe(8);
  });

  it("leaves unrelated text alone", () => {
    expect(replaceableTailLength("/users")).toBe(0);
    expect(replaceableTailLength("abc")).toBe(0);
  });
});

describe("applyEnvCompletion", () => {
  it("completes at the end of the text", () => {
    expect(
      applyEnvCompletion("?u={{US", { from: 5, caret: 7 }, "USERNAME"),
    ).toEqual({ value: "?u={{USERNAME}}", caret: 15 });
  });

  it("completes mid-string and keeps the following text", () => {
    expect(
      applyEnvCompletion("{{BA/users", { from: 2, caret: 4 }, "BASE_URL"),
    ).toEqual({ value: "{{BASE_URL}}/users", caret: 12 });
  });

  it("never doubles auto-closed braces", () => {
    expect(
      applyEnvCompletion('{"u":"{{}}"}', { from: 8, caret: 8 }, "USERNAME"),
    ).toEqual({ value: '{"u":"{{USERNAME}}"}', caret: 18 });
  });

  it("replaces a whole existing name when the caret sits inside it", () => {
    expect(
      applyEnvCompletion("{{USERNAME}}", { from: 2, caret: 4 }, "USER_PASSWORD"),
    ).toEqual({ value: "{{USER_PASSWORD}}", caret: 17 });
  });
});

describe("envValuePreview / toEnvOptions", () => {
  it("prefers currentValue over initialValue", () => {
    expect(
      envValuePreview(variable({ initialValue: "a", currentValue: "b" })),
    ).toBe("b");
    expect(envValuePreview(variable({ initialValue: "a" }))).toBe("a");
  });

  it("masks secrets", () => {
    expect(
      envValuePreview(variable({ currentValue: "hunter2", isSecret: true })),
    ).toBe(SECRET_VALUE_MASK);
  });

  it("skips variables without a name", () => {
    expect(
      toEnvOptions([variable({ key: " " }), variable({ key: "A" })]),
    ).toEqual([{ key: "A", preview: "", isSecret: false }]);
  });
});
