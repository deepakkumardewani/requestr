# Fixes: Relay agent reliability, settings access and DeepSeek V4 Pro thinking
<!-- fix-list: v1 -->
- Round 1 · 2026-12-08 · F1–F4 · relay conversation review (conv1, conv2), model and thinking UI

## Issue F1: Relay re-reads, invents ids, hands work back, and cannot reach all settings
**Said:**
> check below conversations, i think there are multiple issues:
> - the ai agent seems to be reading the collecitons, requests multiple times, check why, how to fix
> - the ai agent shows multiple steps failed with request not found and the iD, check why, also see if id should be shown or the request name, why it fails
> - i specifically  asked int eh second conv to run the requests, but it didnt and again asked my confirmation after i corrected it, check why that happened and how to fix
> - see how can we make sure such small issues doesnt happen, relay should follow the instructions properly and do what the user is asking, check the prompt properly see if any changes are required, use opus for reviewing the prompt
> - also think about such user scenarios and verify in the browser whether the app is following the user requests and run and verify in the browser and make sure its according to the user and browser does that. also see if you can use my profile so that you dont need to create new data and use the existing one
> - also relay should be able to check and modify all the settings on the settings page, check currenlty what access does relay have and whats left, check conversation2
**Tier:** normal
**Area:** relay-agent
**Round:** 1
**Decision (user):** In Review approval mode keep the approval card before sending saved requests and running chains; prompt fixes must remove the extra in-chat re-asking. Relay acts immediately once approved, and an imperative request ("login, then get user, then get products") means execute, not open-and-hand-off.
**Decision (user):** Relay gets read and write access to every settings-page option through a single registry, EXCEPT analytics/usage-data consent, approval mode and proxy URL, which stay off-limits for writes (they remain readable).
**Decision (user):** F1.13 walkthrough: import the DummyJSON collection into the agent-browser profile (one-time exception to the no-seeding rule) and keep it in a persistent named profile so it is not needed again on future runs.
**Decision (planner):** Evidence. Conv1: Relay read 2 collections, 7 requests, searched twice, created and opened the chain, then ended with "hit Run" without running it. Conv2: Relay used invented UUIDs ("request not found: 3c8d5f2c-..." twice, same prefix, i.e. half-remembered ids from results that had been stubbed), opened the requests in tabs and told the user to run them, then asked "Should I send the login request now?" after the user corrected it. Separately, "ask before closing unsaved tabs" could not be changed because no settings tool covers it.
**Decision (planner):** Root causes from the scouts: run tools are not loaded in the same turn (`enabledToolNames` resets to read-only core tools each message); no rule maps "login / get X" to a send or a multi-step list to "do everything"; hand-off wording and the "say it was not sent" clause teach the model to give work back; `stubOlderToolResults` keeps only 6 results and drops ids; `get_collection` returns no URL or auth so each request needs its own read; not-found errors have no recovery hint; settings capability text is hard-coded and only 5 write tools exist.
**Decision (planner):** Not-found errors list near-matching requests with ids and the failed step row shows the request name (never a raw uuid, plain "couldn't find that request" when unresolved). Ids stay the canonical key.
**Decision (planner):** Settings: one schema-driven registry drives `get_app_settings`, a single `set_setting` tool and the capability text in the prompt; no hard-coded settings list remains. Capability prose per category lives in one place.
**Decision (planner):** Browser verification (conv1 and conv2 replay) uses agent-browser against the user's existing Chrome profile and existing DummyJSON collection (`--profile` or `--auto-connect`); no new data is seeded and the server is never started.
**Screenshots:** none
**Try in UI:** In Review mode ask Relay "using the dummyjson api collection, first create then open the chain, then login, then use the token to get the user details, then get all the products" ; approve the card, the chain runs and results are summarised with no "hit Run" ; new thread, ask "login, then get the user details, then get all products, run them" ; no "Step failed" rows or uuids, no "Should I send?" ; say "turn off ask before closing unsaved tabs" ; the Settings toggle flips and Undo restores it

### ✅ F1.1 Not-found errors recover instead of repeating the guess
- **Files:** `src/lib/relay/tools/notFound.ts` (new), `src/lib/relay/tools/workspaceRead.ts` (edit), `src/lib/relay/tools/requestWrite.ts` (edit), `src/lib/relay/tools/network.ts` (edit), `src/lib/relay/tools/chainWrite.ts` (edit), `src/lib/relay/tools/destructive.ts` (edit), `src/lib/relay/tools/smart.ts` (edit), `src/lib/relay/openEntity.ts` (edit)
- **Risk:** medium
- **Surfaces:** logic
- **Do:** One shared helper builds `request not found: <id>. Close matches: Name (id), ...; use an exact id from search_workspace or get_collection`. It ranks by id prefix and name similarity and lists up to 5 requests. All seven `request not found` sites plus the chain not-found errors in `chainWrite.ts` use it so the wording is not copied around. When an id is an unambiguous unique prefix or the exact unique name of one request, resolve it to the real id and continue.
- **Acceptance:**
  - [ ] A wrong uuid returns an error that lists real request names and ids and names how to get a valid id
  - [ ] An unambiguous near-miss succeeds or recovers in one retry
  - [ ] Every site that returned a bare `request not found: <id>` now goes through the helper
- **Verify:**
  - `rg -n "request not found" src/lib/relay` shows only the helper and its tests
  - `bun run test src/lib/relay/tools`

### ✅ F1.2 Failed step row shows the request name, not the uuid
- **Files:** `src/components/relay/ToolRow.tsx` (edit), `src/lib/relay/activity.ts` (edit), `messages/en/relayDock.json` (edit)
- **Risk:** low
- **Surfaces:** ui
- **Do:** In the failed state use the resolved request or chain name (via the store from the tool input) in the label and never print a raw id. Show plain "Couldn't find that request" when the id is unknown, which is the hallucination case. Keep the raw error out of the visible row text.
- **Acceptance:**
  - [ ] A failed lookup row shows a name or plain-language text and no uuid
  - [ ] Running and done rows are unchanged
- **Verify:**
  - `bun run test src/components/relay`
  - agent-browser: in the mocked-model harness trigger a bad request id, snapshot `[data-testid=relay-tool-row][data-state=failed]` and confirm no uuid text

### ✅ F1.3 Keep ids in stubbed tool results
- **Files:** `src/lib/relay/tokenBudget.ts` (edit), `src/lib/relay/constants.ts` (edit)
- **Risk:** medium
- **Surfaces:** logic
- **Do:** Root cause of the half-remembered uuids. When stubbing an older result replace it with a compact digest of every `{id, name, kind|method}` found in it (capped, for example 50 entries) instead of dropping everything. Change the note to "Older tool result shortened to save space. Ids and names are kept; read the item again if you need more. Never reconstruct an id." Keep tool-call pairing valid and never stub pending or awaiting-approval parts. Review whether `RELAY_KEEP_TOOL_RESULTS = 6` is enough once F1.4 cuts read counts.
- **Acceptance:**
  - [ ] A stubbed `search_workspace` or `get_collection` result still exposes each hit's id and name
  - [ ] Pending and awaiting-approval parts are never stubbed
  - [ ] Assistant tool-call and tool-result pairs remain valid after stubbing
- **Verify:**
  - `bun run test src/lib/relay/tokenBudget.spec.ts`

### ✅ F1.4 Cut repeated reads with richer, complete collection reads
- **Files:** `src/lib/relay/tools/workspaceRead.ts` (edit), `src/lib/relay/tools/schemas.ts` (edit), `src/lib/relay/activity.ts` (edit)
- **Risk:** medium
- **Surfaces:** logic
- **Do:** `get_collection` returns only names, methods and ids, so judging what a login or user request does needs one `get_request` per request. Add an optional `include: "summary"` giving URL, auth type, script presence and body kind per request, or a `get_requests` batch tool taking up to N ids. Return request ids for every folder level (today folders deeper than the depth cap return only `requestCount`). Fix the `get_workspace_summary` description, which says "Use first to find ids" but returns no request ids. Update the activity summary counters for any new tool.
- **Acceptance:**
  - [ ] Several requests can be inspected in one step
  - [ ] Every request in a collection, at any folder depth, is reachable by id from one `get_collection` call
  - [ ] Conv1 builds the chain without redundant re-reads after a failed edit (read-count limit dropped by user decision 2026-12-09: judged on outcome only; was 2 collections, 7 request reads, 2 searches)
- **Verify:**
  - `bun run test src/lib/relay/tools/workspaceRead.spec.ts`
  - agent-browser: replay the conv1 prompt and confirm the activity line shows one collection explored and at most one batched read

### ✅ F1.5 Rewrite the prompt so Relay does the whole request
- **Files:** `src/lib/relay/server/systemPrompt.ts` (edit), `src/lib/relay/tools/schemas.ts` (edit)
- **Risk:** medium
- **Surfaces:** logic
- **Do:** Reviewed on Opus by scout 2. In TOOL_RULES: (1) replace "Read before you write." with "read only what the task needs; a collection or search result already gives id, name and method, enough to send a request or add it to a chain; read a request in full only before changing its fields; never re-read an item whose result is still in this conversation"; (2) "Do the whole request": when the user lists steps, carry out every step in this turn, in order, without stopping to ask; "log in", "get X", "fetch", "call", "hit", "try" an existing request mean send it; "run" or "execute" a chain means run it; "open" or "show" only displays and is never the last step when an action was also asked; finish with a send or run result, not instructions; (3) "Corrections": "why didn't you...", "you forgot...", "I meant..." are instructions, do it now with tools, do not apologise at length or ask again; (4) "Exact ids": every id passed to a tool is copied character for character from a tool result, the snapshot or an attachment, never typed from memory, and re-looked-up if no longer present; (5) "Never hand work back": never tell the user to do something a tool can do. Change the "say it was not sent" clause so that when a send or run was asked for and has no result yet, Relay calls the tool. Narrow hand-off wording ("press Send" only for unsaved tabs, "not yet possible" list only for real limits). In the review and always-ask mode notes, say to call the tool directly and let the app's approval card ask. Append "Opening only shows the item; it does not send or run it." to `open_item`. Fix the `get_workspace_summary` description.
- **Acceptance:**
  - [ ] The prompt contains the multi-step rule, the verb map, the correction rule, the exact-id rule and the never-hand-back rule
  - [ ] "Read before you write." no longer appears on its own
  - [ ] "press Send" appears only in the unsaved-tab sentence
  - [ ] Review and always-ask notes tell the model to call the tool and let the app ask
  - [ ] Existing scope and decline behaviour specs still pass
- **Verify:**
  - `rg -n "press Send|do it themselves|tell the user to" src/lib/relay/server/systemPrompt.ts` shows only the scoped lines
  - `bun run test src/lib/relay/server/systemPrompt.spec.ts`

### ✅ F1.6 Send and run tools are available in the same turn
- **Files:** `src/lib/relay/tools/loadTools.ts` (edit), `src/lib/relay/capabilities.ts` (edit), `src/lib/relay/tools/schemas.ts` (edit)
- **Risk:** medium
- **Surfaces:** logic
- **Do:** Root cause of conv1: opening a chain needs `organize`, building it needs `write`, and nothing loaded `run`, so `run_chain` was missing and the model handed the run back. Let `load_tools` take `topics: LoadableTopic[]` so one call enables write, organize and run together, and update `enabledToolNames` for the array. Add to the `load_tools` description: "If no loaded tool does what the user asked, check these groups before saying you can't." Consider enabling the `run` topic automatically when the user text contains run, send, login or execute. Send and run stay `confirm` tools so the approval card still gates them in Review mode.
- **Acceptance:**
  - [ ] One step can enable write, organize and run tools together
  - [ ] A turn that creates, opens and runs a chain needs no second user message
  - [ ] In Review mode the approval card still appears before send and run
- **Verify:**
  - `bun run test src/lib/relay/tools/loadTools.spec.ts`

### ✅ F1.7 Settings registry and registry-backed reads
- **Files:** `src/lib/relay/settingsRegistry.ts` (new), `src/lib/relay/tools/appSettings.ts` (edit), `src/lib/relay/changeLog.ts` (edit)
- **Risk:** medium
- **Surfaces:** logic
- **Do:** Build one registry of `{id, section, label, description, type (boolean|enum|number{min,max}|rgb), read(), write(v), undoGroup, relayWritable, secret?}` covering every Settings page option: language, health indicators, code-gen panel (and its language), chain concurrency, auto layout on open, ask before closing unsaved tabs, global base URL and default headers, theme, accent colour, reduced motion, SSL verification, follow redirects, proxy URL, relay enabled, share values, max steps, approval mode, analytics consent. Mark analytics consent, approval mode and proxy URL `relayWritable: false`. Settings live in several stores (settings store, UI store localStorage, relay store, relay permission store, analytics store), so read and write go through each setting's own store. Replace the hand-picked `get_app_settings` output with registry output, keeping credential masking and secret-header redaction. Extend `SETTINGS_ACCESS` undo so any single key restores.
- **Acceptance:**
  - [ ] `get_app_settings` returns every registry setting with its current value; proxy credentials and secret headers stay masked
  - [ ] Undo restores any single key
  - [ ] Settings with no UI control (pinned ids, migration flags) are excluded
- **Verify:**
  - `bun run test src/lib/relay/tools/appSettings.spec.ts src/lib/relay/changeLog.spec.ts`

### ✅ F1.8 Add a generic set_setting tool
- **Files:** `src/lib/relay/tools/schemas.ts` (edit), `src/lib/relay/tools/settingsWrite.ts` (edit), `src/lib/relay/capabilities.ts` (edit), `src/lib/relay/tools/registry.ts` (edit)
- **Risk:** medium
- **Surfaces:** logic, security
- **Depends on:** F1.7
- **Do:** Add `set_setting {id: enum(registry ids where relayWritable), value}` with per-setting validation and clamping, committed through `commitChange` with a settings spec whose `before` is the single key, plus its `risk()` entry and capability category (settings stays `kind: "auto"` with undo). Existing narrow tools keep working. Approval mode, proxy URL, analytics consent and secret header values are refused with a clear message that says which setting and why.
- **Acceptance:**
  - [ ] "turn off ask before closing unsaved tabs" flips the Settings toggle and shows an undoable change card
  - [ ] Approval mode, proxy URL and analytics consent writes are refused with a clear message
  - [ ] Invalid values (wrong type, out of range) are rejected before any change
- **Verify:**
  - `bun run test src/lib/relay/tools/settingsWrite.spec.ts`
  - agent-browser: ask Relay to turn off ask-before-closing-unsaved-tabs, open Settings > General and confirm the toggle is off, then Undo and confirm it is on

### ✅ F1.9 One source for capability prose and settings text
- **Files:** `src/lib/relay/capabilities.ts` (edit), `src/lib/relay/server/systemPrompt.ts` (edit), `src/lib/relay/tools/schemas.ts` (edit)
- **Risk:** low
- **Surfaces:** logic
- **Depends on:** F1.7
- **Do:** Move `CATEGORY_SCOPE` (systemPrompt.ts) and `LOADABLE_TOPIC_HELP` (schemas.ts) into one `CATEGORY_SUMMARY: Record<CapabilityCategory, string>` in capabilities.ts and use it in both places. Generate the settings line and the "cannot" list from the settings registry instead of the hard-coded "theme, language, proxy and global variables". Add a spec that fails when a tool is added to a category in `CAPABILITY_CATEGORY_BY_TOOL` without the summary being reviewed.
- **Acceptance:**
  - [ ] Each category is described in prose in exactly one place
  - [ ] The prompt lists settings from the registry; no hard-coded setting list remains
  - [ ] Adding a tool to `CAPABILITY_CATEGORY_BY_TOOL` without updating the summary fails a test
- **Verify:**
  - `bun run test src/lib/relay/capabilities.spec.ts src/lib/relay/server/systemPrompt.spec.ts`

### ✅ F1.10 Unit: prompt, tool loading and stubbing lock in the new behaviour
- **Kind:** unit
- **Spec:** `src/lib/relay/server/systemPrompt.spec.ts`
- **Files:** none
- **Risk:** low
- **Surfaces:** logic
- **Depends on:** F1.3, F1.5, F1.6
- **Do:** Unit: assert the F1.5 rules are present (multi-step, verb map including "Log in", correction rule, exact-id rule, never-hand-back), "press Send" only appears with the unsaved-tab text, the review note says to call tools directly, and update the existing "claims a send or run only when..." test. Add to `tokenBudget.spec.ts` a stub-digest test that keeps ids, and to `loadTools.spec.ts` a test that a multi-topic load enables run tools.
- **Acceptance:**
  - [ ] The new specs fail on the previous HEAD and pass after F1.3, F1.5 and F1.6
- **Verify:**
  - `bun run test src/lib/relay/server/systemPrompt.spec.ts src/lib/relay/tokenBudget.spec.ts src/lib/relay/tools/loadTools.spec.ts`

### ✅ F1.11 Unit: settings registry and set_setting
- **Kind:** unit
- **Spec:** `src/lib/relay/settingsRegistry.spec.ts`
- **Files:** none
- **Risk:** low
- **Surfaces:** logic
- **Depends on:** F1.7, F1.8
- **Do:** Unit: coverage guard that every `AppSettings` key and every Settings page control is either mapped in the registry or explicitly excluded; `set_setting` validation, clamping, refusal of the three off-limits settings, and single-key undo.
- **Acceptance:**
  - [ ] Adding a settings-store key without mapping or excluding it fails the guard
  - [ ] Refusals and undo are covered
- **Verify:**
  - `bun run test src/lib/relay/settingsRegistry.spec.ts src/lib/relay/tools/settingsWrite.spec.ts`

### ✅ F1.12 E2E: no re-asking, id recovery and settings change
- **Kind:** e2e
- **Spec:** `e2e/qa/relay/relay-v2-chain-live.spec.ts`
- **Scenarios:** wrong id then recovery without a prose question @critical ; imperative run request ends with run results after the approval card @critical ; settings change via set_setting and undo @high
- **Files:** none
- **Depends on:** F1.1, F1.5, F1.6, F1.8
- **Acceptance:**
  - [ ] All scenarios pass 3x in a row
- **Verify:**
  - `bunx playwright test e2e/qa/relay/relay-v2-chain-live.spec.ts --repeat-each=3 --workers=1`

### ✅ F1.13 Walkthrough: replay conv1 and conv2 in the browser on a persistent profile
- **Kind:** walkthrough
- **Files:** none
- **Risk:** low
- **Surfaces:** none
- **Depends on:** F1.1, F1.2, F1.3, F1.4, F1.5, F1.6, F1.8
- **Do:** With agent-browser, session `export AGENT_BROWSER_SESSION="$(basename "$(git rev-parse --show-toplevel)")"`, always pass the persistent profile `--profile ~/.agent-browser-profiles/requestly` (outside the repo, so nothing to gitignore) on the running dev origin; never start the server. First open the app and check whether the DummyJSON collection already exists in that profile; only if missing, import it once through the app's import UI from DummyJSON's public API (https://dummyjson.com; the request shapes and the public demo login are in `scripts/capture/seed.ts`), then reuse it on every later run. Model output varies, so run each replay 3 times and end with `agent-browser close`.
- **Acceptance:**
  - [ ] Conv1 prompt in Review mode: chain created, opened and run after approval, results summarised, no "hit Run" text, no failed tool rows (read-count limit dropped, decision 2026-12-09), no `not found` error
  - [ ] Conv2 prompt: no failed tool rows, no uuid text, requests are sent (not only opened), no "Should I send?" question (an approval card such as a script-change card is an acceptable next step, decision 2026-12-09)
  - [ ] After "why didnt you run the requests in the UI" the next assistant step is a send card or result, not a question
  - [ ] "turn off asking before closing unsaved tabs" changes the setting, and "turn off analytics" or "change approval mode" is declined with a specific reason
- **Verify:**
  - agent-browser: open Relay, set Review mode, send the conv1 prompt "using the dummyjson api collection, first create then open the chain, then login, then use the token to get the user details, then get all the products", approve the run card, screenshot the chain page and thread
  - agent-browser: new thread, send "using the dummyjson collection, login, then get the user details, then get all products, run them", snapshot and confirm zero `[data-testid=relay-tool-row][data-state=failed]`
  - agent-browser: send the correction and the settings prompts above and screenshot each result

## Issue F2: Use deepseek-v4-pro with thinking enabled
**Said:**
> also the deepseek model should be deepseek-v4-pro thinking one, see how to do it https://api-docs.deepseek.com/quick_start/pricing/ src/lib/relay/server/model.ts
**Tier:** normal
**Area:** relay-model
**Round:** 1
**Decision (user):** Use deepseek-v4-pro with thinking enabled and reasoning effort "high" (the API default).
**Decision (user):** Output tokens: one constant per route in constants.ts (AI_MAX_OUTPUT_TOKENS=4000 for /api/ai, thinking off; RELAY_MAX_OUTPUT_TOKENS=16000 for relay chat), per the security review; not a single shared constant.
**Decision (planner):** There is no separate "-thinking" model id; thinking is a request parameter, so the config is `RELAY_MODEL_ID = "deepseek-v4-pro"` with `providerOptions.deepseek = { thinking: { type: "enabled" }, reasoningEffort: "high" }`. The SDK treats ids containing "deepseek-v4" as V4 and passes reasoning back for the whole history, which the API requires when tools are sent (otherwise 400); `deepseek-flash` would drop it.
**Decision (planner):** `MAX_OUTPUT_TOKENS = 4000` in route.ts is too small once reasoning tokens count toward the cap; raise it (about 16000) and make `AI_MAX_OUTPUT_TOKENS` in constants.ts the single constant. Relay must set no temperature or penalties (ignored in thinking mode).
**Decision (planner):** Cost note: v4-pro output is about 3.3x flash and reasoning tokens bill as output; check `rateLimit.ts` only if it encodes flash pricing.
**Screenshots:** none
**Try in UI:** Ask Relay a multi-step question ; the answer arrives after visible thinking ; send two more follow-ups in the same thread ; no error appears

### ✅ F2.1 Switch to deepseek-v4-pro with thinking enabled
- **Files:** `src/lib/relay/server/model.ts` (edit), `src/app/api/relay/chat/route.ts` (edit), `src/lib/relay/constants.ts` (edit)
- **Risk:** high
- **Surfaces:** logic
- **Do:** Set `RELAY_MODEL_ID = "deepseek-v4-pro"` and `relayProviderOptions = { deepseek: { thinking: { type: "enabled" }, reasoningEffort: "high" } }`. Keep one output-token constant per route in `constants.ts` (`AI_MAX_OUTPUT_TOKENS` for /api/ai, `RELAY_MAX_OUTPUT_TOKENS` raised for relay chat); no local literals. Update comments that say reasoning is never streamed. Spike first: an existing thread whose earlier assistant turns have no stored reasoning (all current threads) plus tools must complete a 3-turn tool conversation without a 400 (the SDK sends `reasoning_content: ""` for V4). If it 400s, handle the empty-reasoning case before shipping. Check `rateLimit.ts` for flash cost assumptions.
- **Acceptance:**
  - [ ] Requests use `deepseek-v4-pro` with thinking enabled and effort high
  - [ ] A 3-turn tool conversation on an existing thread completes without a 400
  - [ ] No `temperature` or penalty parameters are sent
  - [ ] One output-token constant per route, both in `constants.ts`, no local literals
- **Verify:**
  - `rg -n "deepseek-flash|MAX_OUTPUT_TOKENS" src` shows no stale flash id and only the two per-route constants defined in constants.ts
  - `bun run test src/lib/relay/server`
  - agent-browser: on an existing thread send three follow-ups that use tools and confirm none ends in an error

### ✅ F2.2 Unit: model constants and provider options
- **Kind:** unit
- **Spec:** `src/lib/relay/server/model.spec.ts`
- **Files:** none
- **Risk:** low
- **Surfaces:** logic
- **Depends on:** F2.1
- **Do:** Unit: assert the model id, thinking enabled, effort high, and that no temperature or penalties are passed.
- **Acceptance:**
  - [ ] The spec fails if the model id, thinking mode or effort changes
- **Verify:**
  - `bun run test src/lib/relay/server/model.spec.ts`

## Issue F3: Show the model's real thinking in the Relay UI
**Said:**
> also check if the current deepseek model that we have is the flash non thinking model, what are we showing as thinking in the relay agent UI. also see how to actually show the model thinking now that we will enable the deepseek pro thinking variant, see what changes will be required
**Tier:** design
**Area:** relay-thinking
**Round:** 1
**Decision (user):** The reasoning block is expanded live while streaming and auto-collapses to "Thought for Ns" when the answer starts; click reopens it.
**Decision (planner):** Finding: yes, today it is `deepseek-flash` with thinking disabled and `sendReasoning: false`. The "Thinking" the UI shows is only a loading label from `deriveActivity`; "Thought for Ns" is a duration with no text. Reasoning part plumbing and timing already exist (`observeSteps`, `ThoughtLine`), they are just never fed.
**Decision (planner):** Keep reasoning parts in stored and sent messages (DeepSeek needs them passed back when tools are present, see F2); strip them only from copy and export text. Redact secret values in reasoning deltas the same way as other streamed text. Thread storage size and the body-size guard must account for the larger payloads.
**Decision (planner):** Follow `.impeccable.md`; UI work uses the impeccable skill family (layout, polish, typeset, clarify, animate), never frontend-design. Respect reduced motion.
**Screenshots:** none
**Try in UI:** Ask Relay a multi-step question ; reasoning text streams live in a muted block ; when the answer starts it collapses to "Thought for Ns" ; click to reopen ; reload and the thread still shows it

### ✅ F3.1 Stream reasoning to the client and keep it in history
- **Files:** `src/app/api/relay/chat/route.ts` (edit), `src/lib/relay/redact.ts` (edit)
- **Risk:** medium
- **Surfaces:** logic, security
- **Depends on:** F2.1
- **Do:** Set `sendReasoning: true` in `toUIMessageStream`. Confirm the `stripProviderMetadata` and `keepInvalidCallText` transforms pass `reasoning-*` chunks through, and apply redaction to reasoning deltas. Keep reasoning parts in what `convertToModelMessages` sends back to the model. Check the body-size guard and thread pruning against larger messages. Exclude reasoning from copied or exported message text.
- **Acceptance:**
  - [ ] The streamed UI message gains `reasoning` parts
  - [ ] Secret values are redacted in reasoning text
  - [ ] Copy and export text does not include reasoning
  - [ ] A follow-up turn with tools still succeeds with stored reasoning present
- **Verify:**
  - `bun run test src/app/api/relay`
  - agent-browser: send a prompt and confirm `reasoning-delta` events in the network stream

### ✅ F3.2 ReasoningBlock component: live, then collapsed
- **Files:** `src/components/relay/ReasoningBlock.tsx` (new), `src/components/relay/MessageParts.tsx` (edit), `src/components/relay/WorkedGroup.tsx` (edit), `src/lib/relay/activity.ts` (edit), `messages/en/relayDock.json` (edit), `src/components/relay/RelayConversation.tsx` (edit)
- **Risk:** medium
- **Surfaces:** ui
- **Depends on:** F3.1
- **Do:** Replace the duration-only `ThoughtLine` with a `ReasoningBlock` that shows muted markdown text (via `RelayMarkdown`) expanded while streaming, with a quiet streaming indicator, then auto-collapses to a "Thought for Ns" button when the answer starts and reopens on click (aria-expanded, keyboard reachable). Make `deriveActivity` yield the bare "Thinking" label to live reasoning text. Keep the block nested inside the `WorkedGroup` fold for finished turns. Add i18n strings for every locale file present. Design target: `.impeccable.md` plus the ui floor in `~/.claude/docs/build-phases/ui-floor.md`; skills layout, polish, typeset, clarify, animate.
- **Acceptance:**
  - [ ] While the model thinks, reasoning text streams in a muted block; when the answer starts it collapses to "Thought for Ns"
  - [ ] Clicking or pressing Enter on the collapsed line expands it again
  - [ ] Reduced motion is respected; light and dark themes both look right; works at 375px width
  - [ ] No bare "Thinking" spinner shows while reasoning text is streaming
- **Verify:**
  - `bun run test src/components/relay`
  - agent-browser: send "list my collections", screenshot streaming, collapsed and re-expanded states in light and dark at 1440 and 375

### ✅ F3.3 Unit: reasoning rendering and activity
- **Kind:** unit
- **Spec:** `src/components/relay/ReasoningBlock.spec.tsx`
- **Files:** none
- **Risk:** low
- **Surfaces:** logic
- **Depends on:** F3.2
- **Do:** Unit: ReasoningBlock streaming, done and toggle states, `deriveActivity` with a streaming reasoning part, and MessageParts rendering reasoning parts.
- **Acceptance:**
  - [ ] Streaming shows expanded text; done shows "Thought for Ns" collapsed; toggle works by click and keyboard
- **Verify:**
  - `bun run test src/components/relay/ReasoningBlock.spec.tsx src/lib/relay/activity.spec.ts`

### ✅ F3.4 E2E: thinking is visible and survives reload
- **Kind:** e2e
- **Spec:** `e2e/qa/relay/relay-thinking.spec.ts`
- **Scenarios:** reasoning streams then collapses to "Thought for Ns" @critical ; collapsed block reopens on click @high ; thread keeps the reasoning after reload @high
- **Files:** none
- **Depends on:** F3.2
- **Acceptance:**
  - [ ] All scenarios pass 3x in a row
- **Verify:**
  - `bunx playwright test e2e/qa/relay/relay-thinking.spec.ts --repeat-each=3 --workers=1`

## Issue F4: Relay should feel complete and seamless on every request
**Said:**
> basically i want that relay should work flawlessly, userd shouldnt feel that its half baked or they didnt get the response what they were expecting, it should feel seemless, intelligent, and do what the user asks propelry and completely
**Tier:** normal
**Area:** relay-agent
**Round:** 1
**Decision (planner):** Scoped to concrete loop and prompt completeness gaps found by the scouts; the id, read, run-intent and hand-off fixes live under F1 and are not repeated here.
**Decision (planner):** Gaps: the turn ends at the step cap (default 40) and the model does not know its budget so it spends steps on reads; `MAX_OUTPUT_TOKENS` can truncate answers with no continue path; "correct the input once, then explain" makes the agent give up after one retry; `ignoreIncompleteToolCalls: true` silently drops calls interrupted by a page close so the turn looks finished with no result; nothing demands a final per-step done or not done summary.
**Screenshots:** none
**Try in UI:** Ask Relay a request with 4 steps ; the last message lists each step as done or not done ; close the tab mid-run and reopen ; the thread says the turn was interrupted instead of looking finished

### ✅ F4.1 Budget awareness and per-step completion summary
- **Files:** `src/lib/relay/server/systemPrompt.ts` (edit), `src/app/api/relay/chat/route.ts` (edit)
- **Risk:** medium
- **Surfaces:** logic
- **Depends on:** F1.5
- **Do:** Tell the model its step budget (from the `maxSteps` setting) and to act first, reading minimally. Change "correct the input once, then explain" to allow retries until the error is resolved or two different fixes have failed, using the F1.1 candidate list. Require every multi-step turn to end by listing each requested step as done or not done, with the reason for any not done. Cross-reference F1.5 for the shared prompt edit; do not duplicate its rules.
- **Acceptance:**
  - [ ] The prompt includes the step budget and the per-step done or not-done closing rule
  - [ ] A multi-step reply ends with each step marked done or not done
  - [ ] A tool error is retried with the suggested candidate rather than abandoned after one attempt
- **Verify:**
  - `bun run test src/lib/relay/server/systemPrompt.spec.ts`
  - agent-browser: send a 4-step request and confirm the closing message lists each step

### ✅ F4.2 Handle output truncation and interrupted tool calls
- **Files:** `src/app/api/relay/chat/route.ts` (edit), `src/hooks/relayTurnHelpers.ts` (edit)
- **Risk:** high
- **Surfaces:** logic
- **Depends on:** F2.1
- **Do:** When the finish reason is length, continue the turn (or surface a clear "answer was cut off, continue" notice) instead of ending silently. Surface tool calls dropped by `ignoreIncompleteToolCalls` after a page close as an interrupted-turn notice that offers to continue, so the thread never looks finished without a result. Keep the existing step-cap notice. Verify the exact finish-reason behaviour with the v4-pro stream before coding.
- **Acceptance:**
  - [ ] A length-truncated answer is continued or clearly flagged, never silently cut
  - [ ] A turn interrupted by closing the page shows an interrupted notice with a way to continue
  - [ ] The step-cap notice still appears at the cap
- **Verify:**
  - `bun run test src/hooks/relayTurnHelpers.spec.ts`
  - agent-browser: start a multi-step turn, reload mid-run, confirm the interrupted notice appears

### ✅ F4.3 Unit: loop completion behaviour
- **Kind:** unit
- **Spec:** `src/hooks/relayTurnHelpers.spec.ts`
- **Files:** none
- **Risk:** low
- **Surfaces:** logic
- **Depends on:** F4.1, F4.2
- **Do:** Unit: `shouldContinueToolLoop` at and below the cap, length finish handling, and the interrupted-turn detection.
- **Acceptance:**
  - [ ] Cap, truncation and interruption paths are each covered
- **Verify:**
  - `bun run test src/hooks/relayTurnHelpers.spec.ts`
