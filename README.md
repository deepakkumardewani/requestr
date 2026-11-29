<div align="center">
  <img src="public/logo.png" alt="Requestr" width="84" height="84" />

  <h1>Requestr</h1>

  <p><strong>The API workbench that lives in a browser tab.</strong><br/>No install, no account. Open it and send your first request in seconds.</p>

  <p>
    <a href="https://relayrequest.dev/"><strong>Open the live app →</strong></a>
    &nbsp;·&nbsp;
    <a href="https://github.com/deepakkumardewani/requestr/blob/main/public/media/relay/relay-full.mp4">Watch the demo</a>
  </p>

  <a href="https://relayrequest.dev/">
    <picture>
      <source media="(prefers-color-scheme: light)" srcset="public/screens/collections-envs-light.webp" />
      <img src="public/screens/collections-envs-dark.webp" alt="Requestr: collections, environments and a response viewer in one workspace" width="820" />
    </picture>
  </a>

  <!-- badges:start -->

![CI](https://github.com/deepakkumardewani/requestr/actions/workflows/ci.yml/badge.svg)
![Coverage](https://img.shields.io/badge/coverage-90%25-brightgreen?style=flat)
![Lighthouse](https://img.shields.io/badge/Lighthouse-100-brightgreen?style=flat&logo=lighthouse&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-blue.svg)

  <!-- badges:end -->
</div>

---

## Table of contents

- [Why Requestr](#why-requestr)
- [Features](#features)
- [Quick start](#quick-start)
- [Privacy & analytics](#privacy--analytics)
- [Tech stack](#tech-stack)
- [Contributing](#contributing)
- [License](#license)

## Why Requestr

Most API clients ask for a lot before they give you anything: a large desktop download, a sign-up, a cloud sync, then CORS walls the moment you test a real endpoint. Requestr removes that friction.

- **Open and go.** It's a URL. No installer, no login wall, no onboarding.
- **Your data stays yours.** Collections, environments, scripts and history are stored in your browser, not uploaded to us. A few features send data to a server or third party to work (the request proxy, AI, share links), and the privacy page lists each one.
- **No CORS dead-ends.** Requests are relayed through a server-side proxy, so browser security never blocks a legitimate call.
- **More than a request sender.** Visual chaining, assertions, an AI agent and JSON tooling are built in.

## Features

### HTTP, GraphQL and WebSocket

A full request builder with query params, headers, JSON/form/url-encoded bodies, and Bearer, Basic and API Key auth. Environments with `{{VARIABLE}}` interpolation, collections with drag-and-drop folders, searchable history, pre/post-request scripts, and a response viewer with pretty, raw, headers, preview and cookies. GraphQL gets schema introspection and query building, and WebSocket and Socket.IO sessions sit alongside regular requests.

![Collections and environments](public/screens/collections-envs-dark.webp)

### Visual request chains

Compose multi-step flows on a node canvas: pass values between requests, branch on conditions, loop over arrays, insert delays, and validate responses at each step. See [Chain blocks](docs/CHAIN_BLOCKS.md) for every block type and [Keyboard shortcuts](docs/SHORTCUTS.md) for the canvas bindings.

![Chain canvas](public/screens/chains-dark.webp)

### Relay, the AI agent

Relay is an AI agent that works inside the workbench. Describe what you want in plain English and it can build requests, explain error responses, suggest assertions and headers, and help write scripts. Secrets are removed in your browser before anything is sent.

![Relay panel](public/screens/relay-panel-dark.webp)

### Encrypted, accountless sharing

Share a request through a link whose payload is encrypted in your browser before it is stored. The key lives only in the URL fragment (`#...`), which is never sent to the server, so the backend holds ciphertext it cannot read. Links are rate limited and expire after 24 hours.

![Encrypted share link dialog](public/screens/share-dark.webp)

### Endpoint health monitoring

Track latency and success rates over time with p50 and p95 breakdowns, so a degrading endpoint stands out at a glance.

![Request health popover with success rate, p50, p95 and a response time trend](public/screens/health-dark.webp)

### Toolbox

- **JSON Compare** for a structural diff between two payloads
- **JSON Visualize** to render any JSON as an interactive graph
- **Transform Playground** to generate typed models from JSON
- **Code generation** for cURL, fetch, Axios, Go, Java, C#, Python and Ruby

| JSON Compare | JSON Visualize | Transform Playground |
| :---: | :---: | :---: |
| ![JSON Compare](public/screens/json-compare-dark.webp) | ![JSON Visualize](public/screens/json-visualize-dark.webp) | ![Transform Playground](public/screens/transform-dark.webp) |

### Import and export

Import from cURL, Postman v2.1, Insomnia, OpenAPI 3 and `.env` files. Export to Postman or any of the code targets above. Back up and restore your whole workspace from settings.

![Import dialog](public/screens/import-dialog-dark.webp)

## Quick start

Use it online at [relayrequest.dev](https://relayrequest.dev/), or run it locally with [Bun](https://bun.sh) 1.3 or newer:

```bash
git clone https://github.com/deepakkumardewani/requestr.git
cd requestr
bun install
cp .env.example .env.local   # optional, see below
bun run dev
```

`bun run dev` serves the app through portless at a stable `*.localhost` URL printed in the terminal. Prefer a plain port? Run `bun run dev:plain` and open <http://localhost:3000>.

Requests, collections, chains and the toolbox work with no configuration. Three features need server-side keys, all set in `.env.local`:

| Feature | Variables |
| --- | --- |
| Relay (AI agent) | `RELAY_API_KEY` |
| Encrypted share links | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` |
| Analytics (off by default) | `NEXT_PUBLIC_ANALYTICS_ENABLED`, `POSTHOG_KEY` |

Useful scripts: `bun run test` (Vitest), `bun run test:e2e` (Playwright), `bun run lint:check` and `bun run typecheck`.

The roadmap is in [ROADMAP.md](ROADMAP.md) and developer docs, including the [architecture overview](docs/ARCHITECTURE.md), are in [`docs/`](docs/README.md).

## Privacy & analytics

**Your work stays in your browser.** Collections, requests, environments, history and settings are stored locally and never uploaded to us.

Some features have to send data to work. Each one is opt-in by use:

- **Request proxy.** Requests you send are relayed to avoid CORS. The proxy does not store them.
- **Share links.** The payload is encrypted in your browser and the key never leaves the URL fragment. Ciphertext is deleted after 24 hours.
- **Relay.** Your prompt and the context you attach are sent to the model provider, with secrets stripped in your browser first.
- **Feedback.** Text and an email address are sent only if you type them in.

**Analytics are anonymous and optional.** Events are just a name plus coarse values, never request or response content, URLs or names. The app sets no cookies, your IP address is stripped before forwarding, and Do Not Track and Global Privacy Control are respected. You can also switch analytics off in settings.

The full details are on the in-app privacy page.

## Tech stack

| Area | Built with |
| --- | --- |
| Framework | [Next.js](https://nextjs.org) (App Router), [React 19](https://react.dev), [TypeScript](https://www.typescriptlang.org) |
| UI | [Tailwind CSS](https://tailwindcss.com) v4, [shadcn/ui](https://ui.shadcn.com) on [Base UI](https://base-ui.com), [Motion](https://motion.dev) |
| State and storage | [Zustand](https://zustand.docs.pmnd.rs), IndexedDB via [idb](https://github.com/jakearchibald/idb) |
| Editors and data | [CodeMirror 6](https://codemirror.net), [quicktype](https://quicktype.io), [JSON Crack](https://jsoncrack.com), [JSONPath Plus](https://github.com/JSONPath-Plus/JSONPath), [Ajv](https://ajv.js.org) |
| Chains | [React Flow](https://reactflow.dev), [dagre](https://github.com/dagrejs/dagre) |
| Realtime | [Socket.IO](https://socket.io) client and native WebSocket |
| AI | [Vercel AI SDK](https://ai-sdk.dev) with DeepSeek |
| Backend | Next.js route handlers, [Upstash Redis](https://upstash.com) for share links and rate limits |
| Internationalisation | [next-intl](https://next-intl.dev) (English, French, Japanese) |
| Analytics | [PostHog](https://posthog.com) through a first-party ingest route, [Vercel Analytics](https://vercel.com/analytics) |
| Tooling | [Bun](https://bun.sh), [Biome](https://biomejs.dev), [Vitest](https://vitest.dev), [Playwright](https://playwright.dev), [Remotion](https://www.remotion.dev) for demo assets |
| Hosting | [Vercel](https://vercel.com) |

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, follow the [Code of Conduct](CODE_OF_CONDUCT.md), and report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## License

Released under the [MIT License](LICENSE).
