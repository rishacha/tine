# 0081. The built-in notes-graph agent: the loop in a lazily-loaded webview chunk, every authority in Rust

- **Status:** Proposed (personal fork; not aimed upstream)
- **Date:** 2026-12-08

## Context

This personal fork adds a first-class agent inside Tine, scoped to the user's
Logseq graph: it reads, edits, organises and deduplicates notes, searches the web
to enrich them, and — in later phases — runs commands and MCP servers. It must
work on desktop, Android and iOS from day one. The working plan is local scratch
under `.plans/agent/`.

The obvious implementation is Cline's own SDK (`github.com/cline/cline`, `sdk/`,
Apache-2.0), whose dependency flow is `@cline/core` → `@cline/agents` →
`@cline/llms` → `@cline/shared`. Reading the packages rules out the two that
carry the machinery:

- **`@cline/core` is Node-only** — sessions, SQLite storage, built-in file/shell
  tools, an MCP loader and a WebSocket hub daemon. Tauri has no Node runtime.
  Worse, its built-in tools write files and run shells directly, which ADR 0012
  (one save path) and ADR 0039 (the canonical root is a filesystem boundary)
  forbid: every graph write must go through the owner's guarded save.
- **`@cline/llms` cannot be used in the webview** — and, as the Phase 0 spike
  proved, cannot even be *bundled* there. Its `browser` condition maps to a
  3.2 MB catalog bundle that does **not** export the three names `@cline/agents`
  imports (`createGateway`, `classifyProviderError`, `isRetryableProviderError`),
  so a browser build of `@cline/agents` fails outright; its Node entry instead
  drags the whole Vercel `ai` stack plus provider SDKs into the webview and would
  place provider API keys where the webview can read them.

What remains is usable: `@cline/agents` runs in a Web Worker under WebKit — the
spike recorded below builds it, drives a scripted model, executes two tools and
round-trips an approval in both Chromium and WebKit — and its `AgentRuntimeConfig`
accepts a **prebuilt `model: AgentModel`**, so the model transport is ours to
supply.

Two hard constraints in this tree decide the rest:

- **ADR 0012 / ADR 0039.** The graph is written only through `Graph::save_page →
  commit_write` (per-path lock, baseline conflict check, atomic temp+fsync+rename,
  self-write marker), and the canonical root is a boundary. New mutation paths
  must use these primitives. The owner verbs (`src-tauri/src/owner/verbs.rs`,
  `docs/contracts/cli-output.md`) already are that path, and the owner flushes a
  window's typed text before it writes.
- **The production size ratchet** (`docs/og-size-ratchet.md`,
  `src/ogEnforcement.test.ts`). New `.rs`/`.ts`/`.tsx`/`.css` production files must
  stay ≤1,500 lines, and a file whose frozen baseline is over 1,500 may not exceed
  that baseline. `src-tauri/src/commands.rs` (1,934), `src/components/Settings.tsx`
  (1,605), `src/ui.ts` (1,525) and `src/styles/app.css` (9,237) have little or no
  room; `src-tauri/src/lib.rs` (1,258) has headroom up to 1,500.

Alternatives genuinely on the table:

1. **Embed `@cline/core`.** Node-only, and its tools bypass the guarded save
   path. Rejected.
2. **Use `@cline/llms` in the webview.** It does not build for the browser as
   published, and where it could it would put keys and the entire provider stack
   in the webview. Rejected; replaced by a shim instead (below).
3. **Reimplement the whole loop first.** Kept as the fallback, not the first move:
   the adapter seam below makes it cheap to switch later.
4. **`@cline/agents` + our own `AgentModel`, all authority in Rust.** Chosen.

## Decision

**We will build the agent in new, isolated directories with a small number of
seams, and put every piece of authority in Rust.**

- **The loop runs in the webview**, in a Web Worker, as a lazily-loaded chunk
  (`src/agent/runtime/`). It sits behind Settings → Experimental → Agent, off by
  default, so nothing loads and bundle size is unaffected when the feature is off.
  `@cline/agents` + `@cline/shared` are used **only** here, behind one adapter
  module; the loop is small enough to reimplement, and only this directory would
  change.
- **The page relays between the worker and Rust** (`src/agent/host.ts`), because a
  Worker cannot reach Tauri's IPC at all: `@tauri-apps/api` reads
  `window.__TAURI_INTERNALS__` / `window.__TAURI_EVENT_PLUGIN_INTERNALS__`, and a
  Worker has no `window`. The loop asks the page for a model call over
  `postMessage`; the page calls `agent_model_start` and streams Rust's
  `agent-model-delta` / `agent-model-ended` events back. The worker therefore
  imports no Tauri code, and the loop is testable against a stub page.
- **We implement `AgentModel` ourselves** (`src/agent/runtime/model.ts`): it
  streams a request over IPC to Rust and translates the provider's deltas into
  `AgentModelEvent`s. Provider keys are attached in Rust only. Because our model
  is the layer that sees the real HTTP status, it sets `finish.errorClass`,
  `finish.errorRetryable` and `finish.errorReported` itself, so the runtime does
  not have to guess.
- **`@cline/llms` is replaced at bundle time by one small shim**
  (`src/agent/runtime/llms-shim.ts`, aliased in the webview build). Tine never
  configures the provider/gateway form, so the shim exports exactly the three
  names `@cline/agents` imports: `createGateway` throws, and the two error
  classifiers are conservative fallbacks behind the model-set fields above.
- **Rust holds all authority** (`src-tauri/src/agent/`): the secret store, the
  OpenRouter streaming proxy, the Tavily client, in-process tool execution, and the
  default-deny approval policy — enforced in Rust, not only rendered by the UI.
- **Secrets live in Rust and are addressed by name** (`src-tauri/src/agent/secrets.rs`).
  The OS credential store is the primary backend (macOS Keychain Services, Windows
  Credential Manager, a Secret Service on Linux — `keyring`, declared in per-OS
  **desktop** dependency sections so no mobile build can fail on a store Tine has not
  verified on a device yet). Where no vault is reachable — every mobile target today,
  and a desktop session without a Secret Service — an owner-only file in the app data
  dir (0600 from creation, through the same audited `atomic_write_private` door quick
  share's records use) holds the secret, and **the UI says which of the two is in
  use**. The key is write-only from the webview: `agent_feature_state` reports a mask
  and nothing else.
- **Secrets are syncable by construction.** They are keyed by a stable *name*
  (`openrouter_api_key`) because the sync server will key sealed envelopes by it
  (`AgentStore::put_secret(name, sealed_blob)`). The local backend is therefore
  irrelevant to sync, per-secret opt-in and client-side sealing are the only remaining
  work, and the local file is never uploaded as-is (`05-sync-and-storage.md`).
- **Tools map to the existing owner verbs**, called in-process through
  `owner::verbs::answer_verb(&GraphSlot, &Request)` — the same function the app's
  own owner (`AppOwner::answer_request`, `owner/lease.rs`) calls. There is no new
  write path: the verbs flush the open editor and rev-check the guarded save.
  Reads and writes alike return `Result<Value, ErrorBody>`, the exact
  `tine.cli/1` payload, with no text round-trip.
- **Default-deny approvals.** The SDK treats an unlisted tool as enabled *and*
  auto-approved (verified), so we set a `"*": { autoApprove: false }` base policy
  and list the reads back in with `autoApprove: true`; writes ask, and
  delete/crawl/shell are never-auto. The rules page (`Agent/Rules`, optional) is
  instructions, never policy.
- **Per-task undo** is one git run (`run.begin` … `run.end`, `run.revert`) when the
  graph has a usable git work tree; otherwise a pre-task whole-graph snapshot with
  the existing backup machinery. Git runs are the fine-grained undo; the snapshot
  is the coarse fallback.
- **Agent state lives in app data**, never in the graph: an append-only event log
  behind an `AgentStore` seam (local first; a self-hosted sync server later). The
  graph sees only the edits the agent makes (and the optional rules page).
- **The panel is the only UI the agent has** (`src/components/AgentPanel.tsx`), and it
  carries no authority: it renders `AgentUnavailable.reason` as catalog text, shows
  whether it can read the graph (today: it cannot), and every decision that matters —
  the flag, the key, the model, the eventual approval — is enforced in Rust.

## Consequences

- **The fork stays cheap to rebase.** Everything new is in `src/agent/` and
  `src-tauri/src/agent/`, with one-line seams in `lib.rs` (the `generate_handler!`
  list plus a `KNOWN_COMMANDS` entry) and a new-file registry for the settings tab
  and the panel mount. No upstream file's write semantics change.
- **The agent inherits the project's data-safety guarantees** — the guarded save,
  the crash-draft flush, the git-run/snapshot undo, and ADR 0012's graph-generation
  check — instead of re-deriving them.
- **We depend on a 0.2.x SDK** for the loop: pinned exact versions, kept behind one
  module by design.
- **One upstream packaging gap is patched locally.** `@cline/agents@0.2.2` ships
  as a `bun build --target node` bundle whose three `@cline/llms` imports its
  browser entry does not satisfy, so the alias above is required for any browser
  build. It is one file, it is covered by the Phase 0 spike, and it must be
  re-checked on every SDK bump — if upstream fixes the browser entry, the alias
  can be deleted. Two places need it (`vite.config.ts` for the app,
  `vitest.config.ts` for the tests, which resolve the `browser` condition), and
  the tests must additionally **inline** `@cline/agents`: an externalized package
  loads its `@cline/llms` import through Node's resolver, where the alias does not
  apply.
- **Context compaction, provenance-aware approvals and the model catalogue are
  ours to build** (`@cline/core` owns Cline's compaction and is unavailable); only
  the `prepareTurn` hook is exposed.
- **The snapshot fallback is coarse.** A whole-graph restore also reverts the
  user's own concurrent edits, unlike `run revert`, which preserves them. So a git
  work tree is preferred wherever one exists, and the snapshot path must warn
  before it restores.
- **One new app-data format landed with the secret store**: `agent-secrets-json`, the
  owner-only secret file, present only where no vault is reachable. It is declared in
  the persisted-format census, whose pinned count moved 35 → 36 with an approval entry
  naming this change (`scripts/lib/og-enforcement.mjs`). The **event log** is still to
  come (Slice 3) and will need its own census entry when it lands.

## Phase 0 verification (2026-12-08)

A scratch Vite 6 project (`.plans/agent/spike/`, git-ignored — `npm i && npm run
build && node proof.mjs`) builds `@cline/agents@0.2.2` with the `@cline/llms`
shim into a **module Web Worker** and drives it with a scripted fake `AgentModel`
and two stub tools (`read_page` → auto, `note_append` → ask, each standing in for
one owner-verb IPC call). `proof.mjs` loads the built page in **Chromium and
WebKit** (Playwright) and asserts 21 properties per engine; all 42 pass.

Verified from the running code, not just the type declarations:

- the loop, the streaming events, tool execution, usage/cost accumulation and run
  completion all work inside a worker in both engines;
- **the worker bundle is 169,418 B raw / 47,880 B gzip** — the SDK ships as one
  pre-minified module, so Rollup cannot tree-shake inside it, but the lazy chunk
  is small;
- **the SDK makes no network calls of its own** — `fetch`, `XMLHttpRequest`,
  `WebSocket`, `EventSource` and `sendBeacon` are patched and stay empty, and no
  telemetry service is configured, so nothing leaves the webview unless our tools
  ask Rust to send it;
- **default-deny works as designed**: with `toolPolicies: { "*": { autoApprove:
  false } }` an unlisted tool asks, and a tool listed `autoApprove: true` is
  exempt (a read ran with no card while the write asked);
- **a denial is safe and legible**: the tool body never runs, the model receives
  an error tool result carrying our reason plus the SDK's "*NOT a tool or system
  failure. Clarify with user before proceeding.*", and the run completes with the
  model acknowledging the denial rather than retrying the write.

Limits of the spike: stub tools and a scripted model rather than the real Rust
proxy; no real provider; abort, `prepareTurn` (compaction), steering
(`consumePendingUserMessage`) and subagent/plugin paths are not exercised.

## Slice 2 (2026-12-08): the panel, and what a chat needs to be one

The first panel proved the transport and nothing more: one message, no memory, no
controls. Making it a chat meant five decisions, each of which the code now depends
on.

1. **A conversation is a runtime, not a task.** `AgentRuntime.run()` keeps its
   transcript across calls (verified against the real SDK: the follow-up request
   arrives as system, user, assistant, user), so the worker keeps **one `Run` per
   conversation** and reuses it. This is what makes "history" and "compaction" mean
   anything; without it every message would be an unrelated single-turn question.
2. **Tasks are routed by conversation, not by run.** A run id dies with its task,
   but a late frame from a cancelled task still has to be matched against something
   that outlives it, so `conversationId` is the routing key and `callId` narrows it
   to the one model call in flight.
3. **A mode is an instruction, and will become a policy.** The SDK takes the system
   prompt as config, so switching Plan/Act mid-conversation rebuilds the runtime with
   the same transcript as `initialMessages` — the toggle applies to the next message
   of the same work. When write tools land, the mode must also select the tool
   policy (Plan denies writes rather than asking).
4. **Attachments are inlined, not uploaded.** An image goes as a data URL in an
   `image_url` part; a text file is inlined into the message text inside a
   `<file name="…">` marker. No provider file API, no per-model support matrix, and
   the file's bytes stay in the request the user can read. Caps and refusal
   *reasons* are in `docs/contracts/agent-tools.md`.
5. **Compaction is a real call, and failure costs nothing.** The worker summarises
   through the same relay (so the key stays in Rust) and only replaces the transcript
   when a summary came back. A failed or empty summarisation leaves the conversation
   exactly as it was — losing a conversation to a feature meant to protect context
   would be the worst possible outcome.

The catalogue (`GET /api/v1/models`, public, cached in Rust for six hours) serves
both the model picker and the context meter's denominator. It is the one agent
command that works before a key is saved, which is deliberate: the picker is useful
before you have paid for anything.

## Slice 2, second half (2026-12-09): the read tools, and Plan with teeth

Three decisions, taken because a tool call is where an agent stops being a chat.

1. **A tool is a verb, and Rust decides whether it may be asked.** The tool set is a
   thin naming of owner verbs (`page.show`, `journal`, `block.show`, `refs`, `search`,
   `query`, `pages`), answered in process by `owner::verbs::answer_verb`. The verb is
   checked against a **read allow-list before the graph is opened**
   (`src-tauri/src/agent/tools.rs`), so a model cannot talk its way into a write: the
   refusal is not a prompt rule the model can be argued out of, and it is the same
   check Phase 2's write tools will pass through.
2. **Plan mode is enforced, not requested.** Three layers, only the first two of which
   exist while everything is a read: Plan is never *advertised* a write tool
   (`toolsForMode`, and `WRITE_TOOLS` is empty until Phase 2), a write verb is
   *refused in Rust* (`plan-is-read-only` in Plan, `write` in Act), and — with the write
   tools — policy denial plus an approval card. The upfront decision record said Plan
   must deny in the tool policy rather than ask the model nicely (3 above); this is that
   promise kept one layer earlier, at the only layer that cannot be ignored.
3. **The model reads the CLI's own text, capped.** `owner::terminal::render` — the
   `tine page show` projection — answers a tool, so one rendering serves both readers
   and the disclosure rules hold without a second implementation. The text is capped at
   48 KiB with a visible truncation marker: a provider's context window is the scarce
   resource, and a page can be megabytes.

The account's spend (`GET /api/v1/key`, `GET /api/v1/credits`) is read through the same
command surface and shown beside the context bar. It is deliberately **not** automatic:
it costs a request, so it is the user's to make, and the panel says so with a button
rather than spending one on every render.

## Slice 3 (2026-12-09): history is durable, and the file is the sync seam

The panel's history list was per-window, and said so. It is now a file in app data
(`agent/history.json`), and the shape of that file was chosen for the sync work that
comes later rather than for today's list.

- **A conversation is stored as a record, not as a run.** `id`, `title`, `createdAt`,
  `updatedAt`, `mode`, `model`, `contextLength`, `blocks`, `usage`. The transient half
  (`live`, `busy`, `compacting`, `pending`, `refusal`) is deliberately absent: a reload
  restores what was *said*, and a restored `busy: true` would be a conversation nothing is
  running behind.
- **Rust owns the envelope; the webview owns the shape.** The version, the caps, the
  permissions and the atomic write are Rust's; a conversation is the panel's JSON, kept
  as it is. A second schema in Rust would have to be kept in step with
  `src/agent/conversations.ts` forever, and Rust has no opinion about a chat.
- **The version is refused, not migrated.** An unknown `v` is an error on both sides
  (Rust at the file, the panel at the hydrate), because guessing at a newer layout is how
  a history gets mangled. Missing vs unreadable are kept apart too: only a missing file
  means "no conversations".
- **Caps are durable bounds, not a budget**: 50 conversations, 400 blocks each, 8 MiB.
  The newest conversation and the *latest* blocks survive; a save that would exceed the
  byte bound refuses rather than writing a partial file.
- **Bounded writes.** The panel debounces (800 ms) and flushes on close, one write at a
  time, folding a change during a write into the next one. A failed write is a log line:
  a full disk must not stop a chat from being readable.
- **The sync seam, recorded.** Nothing graph-specific is in a row — no page paths, no
  revisions — so the record can travel between devices whose graphs live in different
  folders; `id` is stable and `updatedAt` is what a last-writer-wins merge needs. The
  remaining work (the sealed envelope, the conflict policy, what happens when two devices
  meet a stale copy) is the sync server's, and the contract now fixes the names it will
  key on.
