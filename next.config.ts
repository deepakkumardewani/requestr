import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import packageJson from "./package.json";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

/** Only this boolean reaches the client bundle; the survey id and key stay server-side. */
const feedbackSurveyConfigured = Boolean(
  process.env.POSTHOG_FEEDBACK_SURVEY_ID && process.env.POSTHOG_KEY,
);

/** Baseline headers; CSP is deliberately omitted until the many user-chosen API origins can be allow-listed safely. */
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), geolocation=(), microphone=(self)",
  },
];

/**
 * Applies to the sandbox worker script. A worker loaded from a real URL takes its CSP
 * from that response (a `blob:` worker would inherit the page's, which is why
 * chainEvalHost.ts spawns `/sandbox/eval-worker.js` directly): no remote `import()`
 * and no network; `default-src 'none'` also closes font-src and every other fetch
 * directive. `'unsafe-eval'` stays because the worker compiles the user's code with
 * `new Function`; its constructors are blocked after that, in chainEvalLockdown.ts.
 */
const WORKER_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'none'";

const nextConfig: NextConfig = {
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      {
        source: "/sandbox/:path*",
        headers: [{ key: "Content-Security-Policy", value: WORKER_CSP }],
      },
    ];
  },
  env: {
    // Drives the What's New dialog; release-please bumps package.json, so there is no second place to edit.
    NEXT_PUBLIC_APP_VERSION: packageJson.version,
    NEXT_PUBLIC_FEEDBACK_SURVEY_CONFIGURED: String(feedbackSurveyConfigured),
  },
  // E2E_DIST_DIR=.next-e2e gives the e2e prod server its own build output so it never touches the dev server's `.next`.
  distDir: process.env.E2E_DIST_DIR ?? ".next",
  // Pin the root so Next doesn't pick up a stray lockfile in a parent dir (~/bun.lock).
  turbopack: {
    root: import.meta.dirname,
  },
};

export default withNextIntl(nextConfig);
