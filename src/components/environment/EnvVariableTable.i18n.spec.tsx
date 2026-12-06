/** @vitest-environment happy-dom */

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EnvironmentModel } from "@/types";
import enCommon from "../../../messages/en/common.json";
import enEnvironment from "../../../messages/en/environment.json";
import frEnvironment from "../../../messages/fr/environment.json";
import jaEnvironment from "../../../messages/ja/environment.json";
import { EnvVariableTable } from "./EnvVariableTable";

// The global setup mocks next-intl with a string-only `t.rich`, which cannot
// catch a message whose placeholder does not match how the component renders
// it. This spec uses the real formatter for that one contract.
vi.unmock("next-intl");

const REACT_CHILD_ERROR = "Functions are not valid as a React child";
const TOKEN_TEXT = "{{VARIABLE_NAME}}";

const ENV: EnvironmentModel = {
  id: "env-i18n",
  name: "I18nEnv",
  variables: [],
  createdAt: 1,
  updatedAt: 1,
};

const LOCALE_MESSAGES = [
  ["en", enEnvironment],
  ["fr", frEnvironment],
  ["ja", jaEnvironment],
] as const;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("EnvVariableTable about text (real next-intl)", () => {
  it.each(LOCALE_MESSAGES)(
    "renders the %s about text with the token as a code chip and no React error",
    (locale, environment) => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      render(
        <NextIntlClientProvider
          locale={locale}
          messages={{ common: enCommon, environment }}
          onError={(error) => {
            throw error;
          }}
        >
          <EnvVariableTable env={ENV} />
        </NextIntlClientProvider>,
      );

      const chip = screen.getByText(TOKEN_TEXT);
      expect(chip.tagName).toBe("CODE");
      const reactChildErrors = consoleError.mock.calls.filter((args) =>
        String(args[0]).includes(REACT_CHILD_ERROR),
      );
      expect(reactChildErrors).toHaveLength(0);
    },
  );
});
