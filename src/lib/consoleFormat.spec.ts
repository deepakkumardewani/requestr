import { describe, expect, it } from "vitest";
import { formatLogLine } from "./consoleFormat";

describe("formatLogLine", () => {
  it("returns a plain line unchanged at log level", () => {
    expect(formatLogLine("hello world")).toEqual({ prefix: "hello world", level: "log" });
  });

  it("returns an empty line unchanged", () => {
    expect(formatLogLine("")).toEqual({ prefix: "", level: "log" });
  });

  it.each([
    ["[error] boom", "error"],
    ["[warn] careful", "warn"],
    ["[error]boom", "error"],
    ["[info] note", "log"],
    ["not [error] first", "log"],
  ])("detects level for %s", (line, level) => {
    expect(formatLogLine(line).level).toBe(level);
  });

  it("splits a trailing JSON object into prefix and pretty json", () => {
    expect(formatLogLine('response {"a":1,"b":[2]}')).toEqual({
      prefix: "response",
      level: "log",
      json: JSON.stringify({ a: 1, b: [2] }, null, 2),
    });
  });

  it("splits a trailing JSON array", () => {
    expect(formatLogLine("items [1,2]")).toEqual({
      prefix: "items",
      level: "log",
      json: "[\n  1,\n  2\n]",
    });
  });

  it("keeps the level tag in the prefix and parses json after it", () => {
    const result = formatLogLine('[error] failed {"code":500}');
    expect(result.level).toBe("error");
    expect(result.prefix).toBe("[error] failed");
    expect(result.json).toBe('{\n  "code": 500\n}');
  });

  it("does not treat stacked tag prefixes as a JSON array", () => {
    expect(formatLogLine("[warn] [relay] ready")).toEqual({
      prefix: "[warn] [relay] ready",
      level: "warn",
    });
  });

  it("parses json that follows stacked tags", () => {
    const result = formatLogLine('[warn] [relay] {"ok":true}');
    expect(result.prefix).toBe("[warn] [relay]");
    expect(result.json).toBe('{\n  "ok": true\n}');
  });

  it("handles a line that is only json", () => {
    expect(formatLogLine('{"a":1}')).toEqual({ prefix: "", level: "log", json: '{\n  "a": 1\n}' });
  });

  it("falls back to the raw line when the json is invalid", () => {
    expect(formatLogLine("data {not json}")).toEqual({ prefix: "data {not json}", level: "log" });
  });

  it("falls back when text trails the json", () => {
    const line = 'x {"a":1} trailing';
    expect(formatLogLine(line)).toEqual({ prefix: line, level: "log" });
  });

  it("falls back for an unterminated array", () => {
    expect(formatLogLine("got [1, 2")).toEqual({ prefix: "got [1, 2", level: "log" });
  });
});
