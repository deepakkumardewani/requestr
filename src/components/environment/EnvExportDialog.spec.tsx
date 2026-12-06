/** @vitest-environment happy-dom */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EnvironmentModel } from "@/types";
import { EnvExportDialog } from "./EnvExportDialog";

const downloadEnvironment = vi.hoisted(() => vi.fn());

vi.mock("@/lib/environmentExport", () => ({ downloadEnvironment }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const env: EnvironmentModel = {
  id: "e1",
  name: "Staging",
  variables: [
    { id: "v1", key: "A", initialValue: "x", currentValue: "y", isSecret: true },
    { id: "v2", key: "B", initialValue: "", currentValue: "", isSecret: true },
    { id: "v3", key: "C", initialValue: "1", currentValue: "1", isSecret: false },
  ],
  createdAt: 1,
  updatedAt: 1,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("EnvExportDialog", () => {
  it("shows the masked hint by default and exports without secrets", async () => {
    const user = userEvent.setup();
    render(<EnvExportDialog env={env} onClose={vi.fn()} />);

    expect(screen.getByTestId("env-export-hint")).toHaveTextContent(
      /masked in the file/i,
    );
    await user.click(screen.getByTestId("env-export-confirm"));
    expect(downloadEnvironment).toHaveBeenCalledWith(env, {
      includeSecrets: false,
    });
  });

  it("warns with the count of filled secrets when opted in", async () => {
    const user = userEvent.setup();
    render(<EnvExportDialog env={env} onClose={vi.fn()} />);

    await user.click(screen.getByTestId("env-export-include-secrets"));

    await waitFor(() => {
      expect(screen.getByTestId("env-export-hint")).toHaveTextContent(
        /1 secret value will be saved in plain text/i,
      );
    });
    await user.click(screen.getByTestId("env-export-confirm"));
    expect(downloadEnvironment).toHaveBeenCalledWith(env, {
      includeSecrets: true,
    });
  });
});
