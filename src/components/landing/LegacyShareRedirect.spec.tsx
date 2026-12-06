/** @vitest-environment happy-dom */
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LegacyShareRedirect } from "./LegacyShareRedirect";

describe("LegacyShareRedirect", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
  });

  function stubLocation(search: string, hash: string) {
    const replace = vi.fn();
    vi.stubGlobal("location", { search, hash, replace });
    return replace;
  }

  it("forwards a legacy ?s= link to /app keeping query and hash", () => {
    const replace = stubLocation("?s=abc", "#key");
    render(<LegacyShareRedirect />);
    expect(replace).toHaveBeenCalledWith("/app?s=abc#key");
  });

  it("leaves a plain home visit alone", () => {
    const replace = stubLocation("", "");
    render(<LegacyShareRedirect />);
    expect(replace).not.toHaveBeenCalled();
  });
});
