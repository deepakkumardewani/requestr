import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDB } from "@/lib/idb";
import type { AppSettings } from "@/types";
import { useSettingsStore } from "./useSettingsStore";

vi.mock("sonner", () => ({
  toast: { error: vi.fn() },
}));

vi.mock("@/lib/idb", () => ({
  getDB: vi.fn(),
}));

const DEFAULTS: AppSettings = {
  theme: "dark",
  locale: "en",
  proxyUrl: "",
  sslVerify: true,
  followRedirects: true,
  showHealthMonitor: true,
  showCodeGen: false,
  codeGenLang: "cURL",
  autoExpandExplainer: true,
  globalBaseUrl: "",
  globalHeaders: [],
  pinnedRequestIds: [],
  accentColor: { r: 52, g: 211, b: 153 },
  chainMigrationV5: false,
  confirmCloseUnsavedTabs: true,
  reducedMotion: "system",
  autoLayoutOnOpen: true,
};

describe("useSettingsStore", () => {
  const get = vi.fn();
  const put = vi.fn();

  beforeEach(() => {
    get.mockReset();
    put.mockReset();
    vi.mocked(getDB).mockReturnValue(
      Promise.resolve({
        get,
        put,
      } as never),
    );
    useSettingsStore.setState({ ...DEFAULTS, hydrated: false });
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.mocked(getDB).mockReturnValue(null);
  });

  it("starts with defaults and hydrated false", () => {
    const s = useSettingsStore.getState();
    expect(s.theme).toBe("dark");
    expect(s.proxyUrl).toBe("");
    expect(s.sslVerify).toBe(true);
    expect(s.followRedirects).toBe(true);
    expect(s.showHealthMonitor).toBe(true);
    expect(s.showCodeGen).toBe(false);
    expect(s.codeGenLang).toBe("cURL");
    expect(s.autoExpandExplainer).toBe(true);
    expect(s.hydrated).toBe(false);
  });

  it("setSetting updates state and persists full settings payload", async () => {
    useSettingsStore.getState().setSetting("theme", "light");
    expect(useSettingsStore.getState().theme).toBe("light");
    await Promise.resolve();
    expect(put).toHaveBeenCalledWith(
      "settings",
      expect.objectContaining({ theme: "light" }),
      "app",
    );
  });

  it("hydrate merges saved settings when present", async () => {
    get.mockResolvedValue({
      theme: "system",
      proxyUrl: "http://proxy",
      sslVerify: false,
      followRedirects: false,
      showHealthMonitor: false,
      showCodeGen: false,
      codeGenLang: "JavaScript fetch",
      autoExpandExplainer: false,
    });
    await useSettingsStore.getState().hydrate();
    const s = useSettingsStore.getState();
    expect(s.hydrated).toBe(true);
    expect(s.theme).toBe("system");
    expect(s.proxyUrl).toBe("http://proxy");
    expect(s.codeGenLang).toBe("JavaScript fetch");
  });

  it("hydrate gives legacy state without the new fields their defaults", async () => {
    get.mockResolvedValue({ theme: "light" });
    await useSettingsStore.getState().hydrate();
    const s = useSettingsStore.getState();
    expect(s.confirmCloseUnsavedTabs).toBe(true);
    expect(s.reducedMotion).toBe("system");
  });

  it("hydrate sets hydrated when no row exists", async () => {
    get.mockResolvedValue(undefined);
    await useSettingsStore.getState().hydrate();
    expect(useSettingsStore.getState().hydrated).toBe(true);
    expect(useSettingsStore.getState().theme).toBe("dark");
  });

  it("hydrate early-returns when getDB is null", async () => {
    vi.mocked(getDB).mockReturnValue(null);
    await useSettingsStore.getState().hydrate();
    expect(get).not.toHaveBeenCalled();
  });

  it("hydrate sets hydrated and toasts on error", async () => {
    get.mockRejectedValue(new Error("read fail"));
    await useSettingsStore.getState().hydrate();
    expect(useSettingsStore.getState().hydrated).toBe(true);
    expect(vi.mocked(toast.error)).toHaveBeenCalled();
  });

  it("pinRequest adds request ID to pinned list", () => {
    const store = useSettingsStore.getState();
    store.pinRequest("req-1");
    expect(useSettingsStore.getState().pinnedRequestIds).toContain("req-1");
  });

  it("pinRequest does not add duplicate", () => {
    const store = useSettingsStore.getState();
    store.pinRequest("req-1");
    store.pinRequest("req-1");
    expect(
      useSettingsStore.getState().pinnedRequestIds.filter((id) => id === "req-1"),
    ).toHaveLength(1);
  });

  it("unpinRequest removes request ID from pinned list", () => {
    const store = useSettingsStore.getState();
    store.pinRequest("req-1");
    store.pinRequest("req-2");
    store.unpinRequest("req-1");
    expect(useSettingsStore.getState().pinnedRequestIds).toEqual(["req-2"]);
  });

  it("unpinRequest is no-op when ID not found", () => {
    useSettingsStore.setState({ pinnedRequestIds: ["req-1"] });
    useSettingsStore.getState().unpinRequest("nonexistent");
    expect(useSettingsStore.getState().pinnedRequestIds).toEqual(["req-1"]);
  });

  it("defaults chainMigrationV5 to false", () => {
    expect(useSettingsStore.getState().chainMigrationV5).toBe(false);
  });

  it("setSetting round-trips chainMigrationV5 through persistence", async () => {
    useSettingsStore.getState().setSetting("chainMigrationV5", true);
    expect(useSettingsStore.getState().chainMigrationV5).toBe(true);
    await Promise.resolve();
    expect(put).toHaveBeenCalledWith(
      "settings",
      expect.objectContaining({ chainMigrationV5: true }),
      "app",
    );
  });

  it("hydrate reads an older profile without chainMigrationV5 as false", async () => {
    get.mockResolvedValue({
      theme: "system",
      proxyUrl: "http://proxy",
      sslVerify: false,
      followRedirects: false,
      showHealthMonitor: false,
      showCodeGen: false,
      codeGenLang: "JavaScript fetch",
      autoExpandExplainer: false,
    });
    await useSettingsStore.getState().hydrate();
    expect(useSettingsStore.getState().chainMigrationV5).toBe(false);
  });

  it("persistSettings toasts on put failure", async () => {
    put.mockRejectedValue(new Error("write fail"));
    useSettingsStore.getState().setSetting("theme", "light");
    await Promise.resolve();
    await Promise.resolve();
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
      "Failed to save settings",
      expect.objectContaining({ description: "write fail" }),
    );
  });

  it("persist toasts 'Unknown error' when put rejects with a non-Error", async () => {
    put.mockRejectedValue("boom");
    useSettingsStore.getState().setSetting("theme", "light");
    await vi.waitFor(() =>
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
        "Failed to save settings",
        { description: "Unknown error" },
      ),
    );
  });

  it("hydrate toasts 'Unknown error' when read rejects with a non-Error", async () => {
    get.mockRejectedValue("boom");
    await useSettingsStore.getState().hydrate();
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
      "Failed to load settings",
      { description: "Unknown error" },
    );
    expect(useSettingsStore.getState().hydrated).toBe(true);
  });

  it("setSetting updates state without persisting when no DB is available", () => {
    vi.mocked(getDB).mockReturnValue(null);
    useSettingsStore.getState().setSetting("theme", "light");
    expect(useSettingsStore.getState().theme).toBe("light");
    expect(put).not.toHaveBeenCalled();
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });
});
