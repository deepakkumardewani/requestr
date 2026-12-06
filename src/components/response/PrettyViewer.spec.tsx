/** @vitest-environment happy-dom */

import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import responseMessages from "../../../messages/en/response.json";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/idb", () => ({ getDB: () => null }));

type EditorStubProps = { value: string; extensions?: Extension };

// Real CodeMirror view so the real extension runs; only next/dynamic is bypassed.
vi.mock("next/dynamic", () => ({
  default: () =>
    function EditorStub({ value, extensions }: EditorStubProps) {
      const host = useRef<HTMLDivElement>(null);
      useEffect(() => {
        if (!host.current) return;
        const view = new EditorView({
          state: EditorState.create({ doc: value, extensions }),
          parent: host.current,
        });
        return () => view.destroy();
      }, [value, extensions]);
      return <div ref={host} data-testid="editor-stub" />;
    },
}));

import { PrettyViewer } from "./PrettyViewer";

const BODY = JSON.stringify({
  accessToken: "abc.def",
  user: { "user-id": 7 },
});
const messages = { response: responseMessages, errors: { failedToCopy: "x" } };

/** user-event installs its own clipboard, so spy after setup. */
function setupUser() {
  const user = userEvent.setup();
  const writeText = vi.spyOn(navigator.clipboard, "writeText");
  return { user, writeText };
}

function renderViewer() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PrettyViewer body={BODY} contentType="application/json" />
    </NextIntlClientProvider>,
  );
}

/** Pretty-printed offset of `needle`; the extension resolves right-clicks through posAtCoords. */
function stubPointerAt(needle: string) {
  const pretty = JSON.stringify(JSON.parse(BODY), null, 2);
  vi.spyOn(EditorView.prototype, "posAtCoords").mockReturnValue(
    pretty.indexOf(needle),
  );
}

async function rightClick(user: ReturnType<typeof userEvent.setup>) {
  const line = document.querySelector(".cm-line");
  if (!line) throw new Error("editor not rendered");
  await user.pointer({ keys: "[MouseRight]", target: line });
}

beforeEach(() => {
  useEnvironmentsStore.setState({
    environments: [
      {
        id: "e1",
        name: "Staging",
        variables: [],
        createdAt: 0,
        updatedAt: 0,
      },
    ],
    activeEnvId: "e1",
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  toast.success.mockClear();
});

describe("PrettyViewer value actions", () => {
  it("copies an unquoted string from the hover button", async () => {
    const { user, writeText } = setupUser();
    renderViewer();
    const buttons = await waitFor(() => {
      const found = document.querySelectorAll<HTMLButtonElement>(".cm-json-copy");
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    // Line 2 is `"accessToken": "abc.def"`.
    await act(() => user.click(buttons[1]));
    expect(writeText).toHaveBeenCalledWith("abc.def");
  });

  it("offers Copy value and Copy path from the context menu", async () => {
    const { user, writeText } = setupUser();
    renderViewer();
    await waitFor(() =>
      expect(document.querySelector(".cm-line")).not.toBeNull(),
    );
    stubPointerAt('"user-id"');
    await rightClick(user);

    await user.click(await screen.findByTestId("json-menu-copy-path"));
    expect(writeText).toHaveBeenCalledWith(
      '$.user["user-id"]',
    );

    await rightClick(user);
    await user.click(await screen.findByTestId("json-menu-copy-value"));
    expect(writeText).toHaveBeenCalledWith("7");
  });

  it("saves the value as an environment variable with a derived name", async () => {
    const { user, writeText } = setupUser();
    renderViewer();
    await waitFor(() =>
      expect(document.querySelector(".cm-line")).not.toBeNull(),
    );
    stubPointerAt('"accessToken"');
    await rightClick(user);
    await user.click(await screen.findByTestId("json-menu-set-env"));

    const name = await screen.findByTestId<HTMLInputElement>("set-env-name");
    expect(name.value).toBe("ACCESS_TOKEN");
    await user.click(screen.getByTestId("set-env-secret"));
    await user.click(screen.getByTestId("set-env-save"));

    const [env] = useEnvironmentsStore.getState().environments;
    expect(env.variables).toEqual([
      expect.objectContaining({
        key: "ACCESS_TOKEN",
        currentValue: "abc.def",
        isSecret: true,
      }),
    ]);
    expect(toast.success).toHaveBeenCalled();
  });

  it("warns before overwriting an existing variable", async () => {
    useEnvironmentsStore.setState({
      environments: [
        {
          id: "e1",
          name: "Staging",
          variables: [
            {
              id: "v1",
              key: "ACCESS_TOKEN",
              initialValue: "",
              currentValue: "old",
              isSecret: false,
            },
          ],
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      activeEnvId: "e1",
    });
    const { user, writeText } = setupUser();
    renderViewer();
    await waitFor(() =>
      expect(document.querySelector(".cm-line")).not.toBeNull(),
    );
    stubPointerAt('"accessToken"');
    await rightClick(user);
    await user.click(await screen.findByTestId("json-menu-set-env"));

    expect(
      await screen.findByTestId("set-env-overwrite-warning"),
    ).toBeTruthy();
  });
});
