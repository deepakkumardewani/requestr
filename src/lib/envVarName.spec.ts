import { describe, expect, it } from "vitest";
import type { EnvVariable } from "@/types";
import { toEnvVarName, upsertEnvVariable } from "./envVarName";

describe("toEnvVarName", () => {
  it.each([
    ["accessToken", "ACCESS_TOKEN"],
    ["user-id", "USER_ID"],
    ["userID", "USER_ID"],
    ["HTTPServer", "HTTP_SERVER"],
    ["already_snake", "ALREADY_SNAKE"],
    ["a b.c", "A_B_C"],
    ["2fa", "_2FA"],
    ["---", "VALUE"],
  ])("%s → %s", (input, expected) => {
    expect(toEnvVarName(input)).toBe(expected);
  });
});

describe("upsertEnvVariable", () => {
  const existing: EnvVariable = {
    id: "1",
    key: "TOKEN",
    initialValue: "init",
    currentValue: "old",
    isSecret: false,
  };

  it("overwrites an existing key and keeps its id and initial value", () => {
    const next = upsertEnvVariable([existing], {
      key: "TOKEN",
      value: "new",
      isSecret: true,
    });
    expect(next).toEqual([
      { ...existing, currentValue: "new", isSecret: true },
    ]);
  });

  it("appends a new variable", () => {
    const next = upsertEnvVariable([existing], {
      key: "OTHER",
      value: "v",
      isSecret: false,
    });
    expect(next).toHaveLength(2);
    expect(next[1]).toMatchObject({
      key: "OTHER",
      initialValue: "",
      currentValue: "v",
      isSecret: false,
    });
  });
});
