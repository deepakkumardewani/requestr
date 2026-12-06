import { describe, expect, it } from "vitest";
import { fenceUntrustedBody } from "./fence";
import {
  collectResponseBodies,
  isResponseQuote,
  minifyJsonText,
} from "./responseQuote";

const BODY = JSON.stringify(
  {
    products: [
      { id: 1, title: "Essence Mascara", price: 9.99, tags: ["beauty"] },
      { id: 10, title: "Red Lipstick", price: 12.99, tags: ["beauty"] },
    ],
    total: 194,
  },
  null,
  2,
);

describe("collectResponseBodies", () => {
  it("finds fenced bodies anywhere in a tool output and strips the fence", () => {
    const output = { ok: true, data: { response: { body: { text: fenceUntrustedBody(BODY) } } } };
    expect(collectResponseBodies(output)).toEqual([`\n${BODY}\n`]);
  });

  it("ignores unfenced strings such as the request the tool sent", () => {
    expect(collectResponseBodies({ request: { body: '{"a":1}' } })).toEqual([]);
  });
});

describe("minifyJsonText", () => {
  it("drops whitespace outside strings only", () => {
    expect(minifyJsonText('{ "a b": [1, "x y"] }')).toBe('{"a b":[1,"x y"]}');
  });

  it("keeps escaped quotes inside strings", () => {
    expect(minifyJsonText('{"q": "say \\" hi"}')).toBe('{"q":"say \\" hi"}');
  });
});

describe("isResponseQuote", () => {
  it("matches a pretty-printed subset with omitted keys", () => {
    const quote = '{\n  "id": 1,\n  "title": "Essence Mascara"\n}';
    expect(isResponseQuote(quote, [BODY])).toBe(true);
  });

  it("matches a quoted array of objects", () => {
    const quote = JSON.stringify([{ id: 10, title: "Red Lipstick" }]);
    expect(isResponseQuote(quote, [BODY])).toBe(true);
  });

  it("matches a body that was truncated after the quoted part", () => {
    const truncated = `${BODY.slice(0, 120)}…[truncated]`;
    expect(isResponseQuote('{"id":1,"title":"Essence Mascara"}', [truncated])).toBe(true);
  });

  it("does not match a proposal that changes a value", () => {
    expect(isResponseQuote('{"id":1,"title":"New name"}', [BODY])).toBe(false);
  });

  it("does not let a number match inside a longer number", () => {
    expect(isResponseQuote('{"total":19}', [BODY])).toBe(false);
  });

  it("treats non-JSON, empty JSON and no bodies as authored", () => {
    expect(isResponseQuote("not json", [BODY])).toBe(false);
    expect(isResponseQuote("{}", [BODY])).toBe(false);
    expect(isResponseQuote('{"id":1}', [])).toBe(false);
  });
});
