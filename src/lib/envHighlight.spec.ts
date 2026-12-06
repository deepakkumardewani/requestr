import { describe, expect, it } from "vitest";
import { tokenizeEnvText } from "./envHighlight";

const vars = { host: "api.test", blank: "", token: "abc" };

describe("tokenizeEnvText", () => {
  it("returns no segments for empty text", () => {
    expect(tokenizeEnvText("", vars)).toEqual([]);
  });

  it("keeps text without references as one plain segment", () => {
    expect(tokenizeEnvText("https://x.test", vars)).toEqual([
      { text: "https://x.test", kind: "plain" },
    ]);
  });

  it("marks a non-empty variable valid, a blank one empty, an absent one missing", () => {
    expect(tokenizeEnvText("{{host}}", vars)).toEqual([{ text: "{{host}}", kind: "valid" }]);
    expect(tokenizeEnvText("{{blank}}", vars)).toEqual([{ text: "{{blank}}", kind: "empty" }]);
    expect(tokenizeEnvText("{{nope}}", vars)).toEqual([{ text: "{{nope}}", kind: "missing" }]);
  });

  it("splits plain text around references", () => {
    expect(tokenizeEnvText("https://{{host}}/v1?t={{nope}}", vars)).toEqual([
      { text: "https://", kind: "plain" },
      { text: "{{host}}", kind: "valid" },
      { text: "/v1?t=", kind: "plain" },
      { text: "{{nope}}", kind: "missing" },
    ]);
  });

  it("ignores spaces inside the braces when looking the name up", () => {
    expect(tokenizeEnvText("{{ host }}", vars)).toEqual([{ text: "{{ host }}", kind: "valid" }]);
  });

  it("treats an empty reference as missing", () => {
    expect(tokenizeEnvText("{{}}", vars)).toEqual([{ text: "{{}}", kind: "missing" }]);
  });

  it("tags every occurrence of a repeated variable", () => {
    const segments = tokenizeEnvText("{{host}}{{host}}", vars);
    expect(segments.map((s) => s.kind)).toEqual(["valid", "valid"]);
  });

  it("leaves an unclosed reference plain", () => {
    expect(tokenizeEnvText("{{abc", vars)).toEqual([{ text: "{{abc", kind: "plain" }]);
    expect(tokenizeEnvText("{{host}} then {{abc", vars)).toEqual([
      { text: "{{host}}", kind: "valid" },
      { text: " then {{abc", kind: "plain" },
    ]);
  });

  it("does not treat inherited object keys as defined", () => {
    expect(tokenizeEnvText("{{constructor}}", vars)).toEqual([
      { text: "{{constructor}}", kind: "missing" },
    ]);
  });

  it("concatenates back to the exact input", () => {
    const text = "a {{host}} b {{ blank }} c {{nope}} {{unclosed";
    expect(tokenizeEnvText(text, vars).map((s) => s.text).join("")).toBe(text);
  });
});
