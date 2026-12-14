# Agent tools contract

What the built-in notes-graph agent's tools are, what the model may send them,
which owner verb each one calls, and how each is approved. Source of truth for
the tool schemas, the approval semantics and the platform availability. The
decision behind it is [ADR 0081](../adr/0081-built-in-notes-graph-agent.md); the
working plan (local scratch) is `.plans/agent/`, especially `03-tools.md`.

A tool is a thin, typed wrapper over an **existing owner verb**. Nothing here is
a new write path: every graph mutation reaches disk through the owner's guarded
save (`Graph::save_page → commit_write`, ADR 0012), exactly as `tine add`, `tine
edit` and the rest of the command line do.

## Execution model

- A tool call runs **in process**, in the Tauri (Rust) side, by building an
  `owner::wire::Request { id, verb, args }` and calling
  `owner::verbs::answer_verb(&GraphSlot, &Request)` — the same function the app's
  own owner calls (`AppOwner::answer_request`, `owner/lease.rs`). There is no
  socket round-trip and no CLI.
- Two checks run **before the graph is opened**, so a refusal can never be slow and the
  reason is the same whether or not a graph is bound
  (`src-tauri/src/agent/tools.rs`): `verdict` — may this mode answer this verb at all? —
  and `approved` — did a write bring the user's decision with it? A read is answered; a
  write is answered only when the call carries `approved: true`; anything else is refused
  with a reason and the sentence the model is shown.
- **The approval is a consistency gate, not a privilege boundary.** The webview already
  writes the graph itself (`src/persistence.ts` → `save_page`, ADR 0012), so what the
  flag buys is that the *agent's* path must include the human step — and that a UI bug
  which skipped the card fails loudly instead of writing silently. The real protections
  are elsewhere: not advertised in Plan, refused in Plan in Rust, deletions never-auto,
  and `rev` chaining.
- **A write is stamped by the page, not by the model.** Before the call reaches Rust the
  page adds `run` (the task's git run, opened lazily on the first write) and
  `author: agent:<model>`. `page.rename` is the one exception: the verb refuses `run`
  outright, so stamping one would turn a rename into a refusal. Provenance is not the
  model's to guess.
- The answer is the CLI's own **text projection** (`owner/terminal.rs` `render`) —
  the same lines `tine page show` prints, from the same payload. One rendering, so
  the disclosure rules hold without a second implementation, and the model reads
  an outline instead of a DTO. The text is capped at 48 KiB (`TEXT_LIMIT`) with a
  visible truncation marker; the verb's own bounds (2,000 nodes, 32 MiB) are far
  too generous for a prompt.
- A verb that refuses (`stale`, `ambiguous`, `bad-args`, `not-found`, `too-large`,
  `refused`, `identity-change`) returns `{code, message}`, which the tool hands the
  model as `code: message` so it can re-read and retry, never write blind.
- Graph-scoped calls carry the window→graph binding generation (ADR 0012): the
  command takes a `GraphContext` and resolves the slot through `slot_for_context`,
  so a stale generation is rejected before any page is read. The page makes this
  call through the app's `backend()` (not the agent's narrower IPC), which is what
  attaches the generation.
- The verb keeps its own host behaviour (`page.show` reads through the page host
  when there is one, the store otherwise), and its own `busy` answer when the host
  is stopping. The agent adds no host coupling of its own.

## Approval classes

- **auto** — runs without asking (the read tools).
- **ask** — an approval card; every write tool.
- **never-auto** — always asks regardless of policy: every deletion, `web_crawl`,
  `run_commands`, and any MCP tool. Pinned in code (`NEVER_AUTO` in `src/agent/tools.ts`),
  so a per-tool policy cannot reach around it.
- **The three policy states are the SDK's, not ours.** `ToolPolicy` is
  `{ enabled?, autoApprove? }`, and the runtime resolves
  `{...policies["*"], ...policies[tool]}`: `enabled: false` **skips** the tool with
  `Tool "x" is disabled by policy`, `autoApprove: false` asks, `autoApprove: true` runs.
  Phase 2b's Settings UI is those three states per tool; Phase 2a ships them fixed
  (reads auto, writes ask, deletions never-auto).
- **Unlisted ⇒ denied.** Verified in the Phase 0 spike: `@cline/agents` treats an
  unlisted tool as enabled *and* auto-approved (`ToolPolicy { enabled,
  autoApprove }` — only an explicit `autoApprove: false` triggers the ask). We
  therefore set a `"*": { autoApprove: false }` base in `toolPolicies` and opt
  the reads back in with `autoApprove: true` (`src/agent/tools.ts` `toolPolicies`),
  so a tool nobody listed asks. Shipped, and asserted in `src/agent/tools.test.ts`.
- **Reads are auto-approved; that is not a shortcut.** A read cannot change the
  graph, so a card for one would be theatre. The check that matters happens in
  Rust, on the verb, not in the UI.
- **A denial never runs the tool, and is legible to the model.** Verified: the
  runtime skips the body, records an **error** tool result carrying our reason
  plus the SDK's "*NOT a tool or system failure. Clarify with user before
  proceeding.*", and the model continues from that instead of retrying blindly.
  **No handler ⇒ denied.** With no `requestToolApproval` configured the SDK answers
  `{approved: false, reason: 'Tool "x" requires approval but no approval callback is
  configured'}`, and Tine's own host denies too when the panel has no card to show
  (`AgentHost.askApproval`). Silence is not consent, and a write advertised before the
  bridge existed could not have run.
- **Enforced in Rust, not only rendered.** The read allow-list, the Plan refusal and the
  approval check are all in `verdict`/`approved`, checked before the graph is opened, so
  a UI bug or a manipulated page cannot reach a write verb without the flag. The
  optional rules page (`Agent/Rules`) is **instructions, never policy**: a graph page
  cannot widen its own permissions.
- **Provenance grip.** When the immediately preceding context included external
  (web/MCP) content, a write that would otherwise be auto becomes `ask`. Design
  detail lands in Phase 3; the SDK's hooks make it implementable.

## Plan mode is enforced, not asked for

Four checks, in order — all shipped:

1. **Not advertised.** `toolsForMode("plan")` returns reads only
   (`src/agent/tools.ts`); a tool the model cannot see is a request it cannot make.
   `WRITE_TOOLS` is what Act adds to that set, and a per-tool override cannot smuggle a
   write into Plan's policy map either (the map is built from `toolsForMode`).
2. **Refused in Rust.** A write verb in Plan is refused with `plan-is-read-only`
   ("`<verb>` changes the graph, and this conversation is in Plan mode: nothing may be
   changed. Tell the user what you would do instead."), before `slot_for_context`, so no
   graph is even opened. In Act the same verb is allowed to *reach* the approval check —
   being on the write list is not permission to run.
3. **Denied by policy.** A write keeps the `"*"` base policy: it asks.
4. **Approval** through `requestToolApproval`, with deletions never auto — and a write
   that arrives without the decision is refused in Rust (`not-approved`).

The mode travels with each tool call (`toolCall.mode`) and is read literally: only
`"plan"` is Plan, so a missing or unknown mode is Act.

## Refusals the model reads (`src-tauri/src/agent/tools.rs`)

| `reason` | When | What the model is told |
| --- | --- | --- |
| `plan-is-read-only` | a write verb in Plan | nothing may be changed; say what you would do instead |
| `not-approved` | a write in Act with no approval | the user has not approved it; ask them in the app |
| `unknown` | not a verb this graph knows (`run.show` lands here today) | not a graph verb |
| `not-offered` | reserved for a read the tools do not expose | not one of your tools |
| `no-graph` | no graph bound, or the binding moved | there is nothing to read |
| `verb-failed` | the verb refused (`not-found`, `too-large`, …) | `code: message`, so a retry is possible |

The panel labels a failed row from `reason` (catalog: `agent-tool-refusal-*`) and
shows the sentence only when the reason has no label. The model-facing sentences
are English like every other provider-facing string.

## Revision chaining

A write tool's input carries the page `rev` obtained from the matching read
(`page.show`/`journal`/`block.show` return it). A write made on a stale `rev`
fails `stale` instead of clobbering (`answer_verb` → `block.*`/`page.*` →
`commit_write`'s baseline check). The reply is the CLI's **own** projection
(`owner/terminal.rs`), so a write answers in the same voice as a read:
`written <page> rev <rev>` plus the new handles for
`block.add`/`block.edit`/`block.prop`/`block.move`, and
`deleted <handle> (breaks N references)` plus the recovery text for `block.delete`. The
model therefore gets the **new** rev back from its own write and chains the next edit
from it. `page.delete` and `page.rename` return no rev — there is no page left to chain —
so the model re-reads.

**One change per turn.** A turn's tool calls are *all* approved before any of them runs
(verified in the SDK: `prepareToolExecution` is awaited for every call, then the bodies
run), so two writes to one page in a single turn would carry the same `rev` and the
second would fail `stale`. The tool descriptions say so, and `stale` is the backstop.

`tine.author::` is set from the write's `author`, which the **page** passes as
`agent:<model-id>` — never the model (see *Execution model*).

## Read tools (approval: auto)

**Shipped** (`src/agent/tools.ts`); the names and inputs below are the contract,
asserted on both sides (`src/agent/tools.test.ts` pins the verbs and the argument
spellings against `src-tauri/src/agent/tools.rs`).

| Tool | Owner verb | Input | Output (the CLI's text projection) |
| --- | --- | --- | --- |
| `read_page` | `page.show` | `{ name }` | the page outline: name, `id`, `rev`, pre-block, block addresses, properties |
| `read_journal` | `journal` | `{ date? }` — `today` or `YYYY-MM-DD`, absent = today | the same outline for the day |
| `read_block` | `block.show` | `{ uuid, max_nodes? }` | the subtree with addresses, and `truncated` when nodes were omitted |
| `search` | `search` | `{ text, pages?, blocks? }` | page and block hits |
| `run_query` | `query` | `{ text, tql? }` | rows, and the engine's diagnostics when part of the query was ignored |
| `backlinks` | `refs` | `{ target, block? }` | referring blocks grouped by page |
| `list_graph_pages` | `pages` | `{ namespace? }` | `name`, `id`, `journal` per page |
| `read_history` | `run.show` | `{ run }` | **not shipped**: the model has no use for a run's commit list, and undo is the user's button (see *The task's run*). `run.show` therefore still refuses `not-offered`. |

`read_page`/`read_journal`/`read_block` read through the **page host's** read, so
the model sees what the window shows, unsaved typed text included.

## Organise / dedupe tools (approval: ask)

| Tool | Owner verb / Rust | Input | Notes |
| --- | --- | --- | --- |
| `find_duplicates` | new, Rust-side | `{ scope, threshold? }` | Exact + near-duplicate blocks/pages computed in Rust (text hash, normalised text, title match); returns a compact candidate list, not raw graph dumps. Read-only, so classed `auto` internally but presented as its own tool. |
| `merge_pages` | new guarded flow | `{ source, target, revs }` | Combines source into target, rewrites links via the rename machinery, then trashes the source. `page.rename` refuses onto an existing name, so merge is its own flow (do not fake it with rename). |
| `suggest_links` | `refs` + `search` | `{ target, block? }` | Unlinked-mention candidates for a page or block range. |
| `normalize_tags` | `block.prop` / rename | `{ from, to, scope }` | Case/alias cleanup across pages. |
| `move_blocks` | `block.move` | `{ handle, to, at, rev }` | Same-page moves exist; cross-page is refused in the CLI today, so extend the verb or split into copy + delete with explicit confirmation. |

## Write tools (approval: ask; deletions never-auto)

**Shipped** (`src/agent/tools.ts` `WRITE_TOOLS`), in Act only. Every write goes through
the owner verb and the guarded save, and its input carries the `rev` from the matching
read (see *Revision chaining*). Three rules hold across the table:

- **The input is the verb's arguments, spelled as the verb parses them.** There is no
  rename layer, which is why a field is `yes` and not `confirm…`. The two the *page*
  adds — `run` and `author` — are not offered to the model at all.
- **An argument a verb parses but a tool does not offer is deliberate.** `author`/`run`
  are the page's to stamp, `yes` on `page.delete` is satisfied by the approval the user
  gives (the verb demands it unconditionally), and `author_property` is left alone so an
  edit cannot overwrite who wrote a block the user wrote.
- **`yes` on `block.delete` is the model's**, and it stays `false` by default: the
  verb's refusal comes first ("breaks N references", nothing changed), the model reports
  that, and the retry with `yes: true` raises a second card that says what it breaks.

| Tool | Owner verb | Input | Notes |
| --- | --- | --- | --- |
| `insert_blocks` | `block.add` | exactly one of `under`/`after`/`before`/`page`/`journal`, `content`, `rev?` | Creates the page when it does not exist. The schema says "one anchor" with `anyOf` (`oneOf` is exact but not every provider converts it); the verb is the authority. |
| `edit_block` | `block.edit` | `handle`, `text`, `rev?` | Properties not named in `text` are preserved byte-exact; a quarantined block refuses. |
| `set_property` | `block.prop` | `handle`, `key`, `value`, `rev?` | |
| `remove_property` | `block.prop` | `handle`, `key`, `rev?` | Same verb, `value` omitted. |
| `move_block` | `block.move` | `handle`, `to`, `at: under\|after\|before`, `rev?` | Same page; a cross-page move is refused by the verb. |
| `edit_tasks` | `block.edit` | `handle`, `text`, `rev?` | Marker/priority/scheduled changes; Logbook semantics live in the verb. |
| `create_page` | `page.create` | `name`, `rev?` | Refuses `page-exists` when a name is taken — not idempotent. To add to an existing page, `insert_blocks` with `page`. |
| `rename_page` | `page.rename` | `old`, `new` | Takes **no** `rev` and **no** `run`: the verb refuses both (`rename-options`). It rewrites references graph-wide, so it cannot be revision-guarded **and cannot be undone by the task's revert** — the tool description and the card both say so. |
| `delete_block` | `block.delete` | `handle`, `rev?`, `yes?` | **never-auto.** Refuses when it would break `((uuid))` references unless `yes`; the reply carries `removed_text` (capped at 64 KiB, truncation disclosed) for recovery. |
| `delete_page` | `page.delete` | `name`, `rev?` | **never-auto.** The verb demands `yes` unconditionally, so the page sends it — the user's approval is that confirmation. Goes to trash, never a hard unlink. |

Not offered yet: **`revert_task`** (`run.revert`). The model has no run id to name and
undoing the agent's work is the user's decision, so it ships as the panel's **Undo this
task** button (see *The task's run*) and as a tool only in Phase 2b, if at all.

## The task's run (undo)

A task's writes are **one git run**, so the whole task can be taken back at once. The
page owns it — it is bookkeeping about the *task*, not something the model asks for:

- **Opened lazily**, on the first write of a task (`run.begin`), and only then: a task
  that only reads opens nothing, because it has nothing to undo.
- **Stamped on every write** as `run` (`takesRun(verb)`) — except `page.rename`, which
  refuses `run` outright.
- **Closed when the task settles** (`run.end`), so the run's commits squash into the one
  a revert walks. Cancelling closes it too.
- **Absent when the graph has no runs** — not a git work tree, or git refused. The write
  still goes through (the guarded save does not need git), the page reports `null` through
  `TaskHandlers.onRun`, and the panel shows **no** Undo button rather than one that cannot
  work. Not retried: one refusal is the answer.
- **Reverted by the user, never by the model.** The panel's **Undo this task** button
  calls `run revert` with the run id; the click is the consent, and `run revert` keeps
  whatever the user changed after the agent did. `revert_task` as a *tool* is Phase 2b.
- **`run.begin`/`run.end` are the page's own calls**, through `agent_verb` with
  `approved: true`: they are not changes the user approves, they are how the task's
  changes are recorded and undone. Both are in Rust's write list so that Plan refuses to
  open a run at all.

## Web tools — Tavily (approval: ask; never auto-approved by default)

Rust holds the Tavily key (`Authorization: Bearer tvly-…`); the webview never sees
it. Results are **untrusted data**: wrapped and labelled as external in the prompt,
and a write that follows external content always asks (provenance grip).

| Tool | Tavily endpoint | Notes |
| --- | --- | --- |
| `web_search` | `POST /search` | depth/topic/time-range/domain filters; titles, URLs, snippets, optional answer. |
| `web_extract` | `POST /extract` | URL list → markdown (the natural fit for notes). |
| `web_map` | `POST /map` | Discover site structure before crawling. |
| `web_crawl` | `POST /crawl` | **never-auto.** Later; hard caps on pages/depth; for importing a docs site. |

There is no arbitrary `fetch_url` tool in v1: Tavily (`/extract`) is the only
outbound content path alongside the model proxy.

## Power tools (later phases; desktop only)

Unavailable tools are **never advertised to the model** on a platform where they
cannot run.

| Tool | Notes |
| --- | --- |
| `run_commands` | Spawned in Rust, `cwd` = graph root, environment scrubbed, argv array (no shell by default), timeout + output caps, **never-auto**. Desktop only. |
| MCP tools | Our own MCP client in Rust. stdio servers desktop only; remote (HTTP) servers possible everywhere later. Each server gets its own enable/approval policy; every MCP tool is **never-auto**. |
| `ask_question` | Port of Cline's: pause and ask the user mid-task. |
| subagents | `@cline/agents` exposes team/runtime primitives in memory (depth unverified); decide scope in Phase 4. |

## Platform availability

| Capability | Desktop | Android / iOS |
| --- | --- | --- |
| Chat, graph read/write tools, OpenRouter | yes | yes (in-process `answer_verb`) |
| Tavily web tools | yes | yes (Rust HTTPS) |
| Secrets | OS keychain | Android Keystore / iOS Keychain |
| Git runs (undo) | yes | yes where the graph is a git work tree; snapshot fallback otherwise |
| Shell tool | opt-in | not advertised |
| MCP stdio servers | opt-in | not advertised |
| MCP remote (HTTP) servers | later | later |

The owner verbs are portable — only the CLI that exposes them
(`owner::serve`/`client`/`terminal`) is `#[cfg(desktop)]`. A graph tool is an
in-process `answer_verb` call, so the mobile write path is the same as the
desktop one. On mobile the OS may suspend a streaming session, so the event log
must allow resume.

## Page opt-out

A page or block may refuse the agent with a property. **Recommended spelling is
`tine.agent:: false`**, not the bare `agent::` the plan first proposed: Tine names
every property it gives its own meaning `tine.<name>` so a user's own same-named
property stays theirs (see the 0.9 changelog and `VIEW_PROPERTY_PREFIX` in
`crates/tine-core/src/query/view.rs`). Logseq assigns no meaning to either, so
there is no format collision — this is a naming decision for the maintainer.

## Secrets and settings (Phase 1)

The webview never holds a provider key. These names cross the boundary and are
contract, because a settings file, a synced envelope and the UI's status line all
depend on them (they are asserted on both sides: `src/agent/settings.test.ts` reads the
Rust source).

| Name | Where | What |
| --- | --- | --- |
| `openrouter_api_key` | Rust secret store | The secret's **stable name**; a synced envelope is keyed by it, so renaming it orphans a shipped secret on every device |
| `agent_enabled` | `tine-settings.json` | The Settings → Agent flag (off by default; Rust re-checks it on every run) |
| `agent_openrouter_model` | `tine-settings.json` | The model a run uses (`openrouter/auto` by default) |
| `agent-secrets-json` | app data `agent/secrets.json` | The owner-only fallback (0600 from creation), used **only** where no OS vault is reachable; `{"v":1,"secrets":{"<name>":"<value>"}}` |
| `TINE_OPENROUTER_KEY` | environment | Development/CI fallback. The store **wins** over it, so a leftover export cannot shadow a key the user saved in Settings |

Commands, all registered in `generate_handler!` and `command_surface.rs`:

| Command | Answers |
| --- | --- |
| `agent_feature_state` | `{enabled, hasKey, model, keySource?, keyHint?, backend?, keyError?}` — a **mask**, never a key |
| `agent_secret_set` / `agent_secret_clear` | The same state after storing or forgetting the key |
| `agent_model_start` | A stream id; frames arrive as `agent-model-delta` / `agent-model-ended` events |
| `agent_model_abort` | Whether a stream was still running (`false` = it had already finished) |
| `agent_models_catalog` | The trimmed OpenRouter catalogue (`id, name, contextLength?, promptPrice?, completionPrice?, vision, tools`), cached in Rust for 6 h. **Read-only, no key attached**: the endpoint is public, so the picker works before a key is saved |
| `agent_verb` | One graph tool call: `{verb, args, mode, approved?}` → `{text, kind, truncated?, run?}`, or a refusal `{reason, message}`. A read needs no approval; a write needs `approved: true` and is refused without it. `run` carries the id a `run.begin` opened, for the page's bookkeeping. Graph-scoped, so it carries the binding generation |
| `agent_account_usage` | What the key and the account have spent, from `GET /api/v1/key` and `GET /api/v1/credits`. Needs a key, needs no graph, and never echoes the key |

`keyError` exists so the UI never says "no key saved" when the truth is "cannot read
the stored one" (a locked keychain). Sealing secrets for sync is designed in
`05-sync-and-storage.md`; this contract fixes the names it will key envelopes by.

## History (Slice 3, 2026-12-09)

A conversation outlives the window that made it: `agent/history.json` in app data holds
the list, and the panel hydrates from it on open.

| Name | Where | What |
| --- | --- | --- |
| `agent-history-json` | app data `agent/history.json` | `{"v":1,"conversations":[…]}` — written whole, read whole |
| `agent_history_load` | command | The document, or an empty one on the first run. A file that cannot be read is an **error**, never "no conversations" (an unreadable history must not be overwritten by the next save) |
| `agent_history_save` | command | The whole document back; answers `{conversations, bytes, droppedConversations?, droppedBlocks?}` |

- **A row is a record, not a run.** `id`, `title`, `createdAt`, `updatedAt`, `mode`,
  `model`, `contextLength`, `blocks`, `usage`. `live`, `busy`, `compacting`, `pending`
  and `refusal` are deliberately absent: a restored `busy: true` would be a conversation
  nothing is running behind. Rust stores a conversation as the webview's JSON (it owns
  the envelope, not the shape: `src-tauri/src/agent/history.rs`), and the panel
  validates every row on the way in — a row that cannot be a conversation is dropped and
  counted, never half-rendered.
- **Caps, durable by design:** 50 conversations, 400 blocks each, 8 MiB. The newest
  conversation and the latest blocks are what survive; over either bound the save
  refuses (nothing partial is written).
- **When it is written.** The panel debounces 800 ms after a change (a streaming turn
  changes the list many times a second) and flushes when it closes. One write at a time,
  with a change during a write folded into the next one. A failed write is a log line,
  never a dialog: the chat keeps working.
- **Version.** `v: 1`. Rust **refuses** any other version rather than migrating or
  guessing, and `hydrateHistory` does the same on its side.
- **Sync (recorded, not implemented).** The file is the unit a syncing device will
  exchange, and the row is already shaped for it: stable `id`, `updatedAt` for
  last-writer-wins, and **nothing graph-specific inside** — no page paths, no revisions —
  so a record travels between devices whose graphs live in different folders. What is
  still to design belongs to the sync-server work: the sealed envelope
  (`05-sync-and-storage.md`), the conflict policy, and whether a conversation is synced
  whole or appended to. This contract fixes the field names and the version so an
  envelope keyed by conversation id stays readable.

## Modes, models and attachments (Slice 2)

Three things the panel decides per conversation, and the rules each one has to keep.

**Plan / Act.** `agent_mode` (`tine-settings.json`) is what a new conversation starts
in; each conversation carries its own value. Plan is **enforced**, not instructed
(see *Plan mode is enforced, not asked for*): a write verb is refused in Rust with
`plan-is-read-only`, and `toolsForMode("plan")` can never advertise a write. On top
of that the mode is the **instruction** the agent works under
(`src/agent/runtime/loop.ts` `systemPrompt`): Plan says it is read-only and must not
claim to have changed anything, Act says to carry the work out and to say plainly
when it has no way to. A mode change mid-conversation rebuilds the SDK runtime with
the same transcript as `initialMessages`, so the toggle applies to the *next* message
of the same work.

**Models.** `agent_openrouter_model` is the default; the panel's picker sets a
conversation's model, and each model call carries it. Rust re-validates whatever it is
handed (`agent_model_start` checks only: enabled, non-empty model, a resolvable key),
so a per-call override is legitimate — but the tool work must not assume a model that
supports tools (the catalogue's `tools` field is the only evidence, and Phase 2 should
check it before advertising tool schemas).

**Attachments.** Two shapes, and no third:

| Kind | What crosses the wire | How the provider sees it |
| --- | --- | --- |
| Image (`image/png`, `jpeg`, `webp`, `gif`, `bmp`, `avif`) | A data URL | An `image_url` content part |
| Text (any `text/*`, JSON/XML/YAML, or a known text extension) | The file's text | **Inlined** into the message text inside a `<file name="…">` marker |

- SVG is text, not an image: providers reject it as media (`src/agent/attachments.ts`
  `classify`).
- Caps: 4 MB per image, 512 kB per text file, 8 files per message — refusals are
  **reasons** (`too-many` / `too-large` / `not-supported` / `unreadable`), localized by
  the panel.
- A text file is inlined rather than uploaded: it works with every model and needs no
  provider file API. Images are sent as data URLs for the same reason.
- When the chosen model reports `vision: false` in the catalogue, the panel warns
  before sending; the provider's own refusal is the fallback for models the catalogue
  does not know.

**Context.** The meter sums the provider's usage and measures the last turn's input
tokens against the catalogue's context window, drawn as a bar (danger-coloured past
80%) with the exact figures beside it. **Compact** is a real model call: the
worker sends the transcript (images reduced to a marker) under
`src/agent/runtime/loop.ts`'s `COMPACT_PROMPT`, streams the summary to the panel as
`compact-delta`, and only then replaces the runtime's transcript with
`summarySeed(summary)` — a failed or empty summarisation leaves the conversation
exactly as it was.

**Spend.** The **Spend** button asks OpenRouter what *this key* and *this account* have
spent (`agent_account_usage` → `GET /api/v1/key` + `GET /api/v1/credits`) and shows the
figures beside the bar. It is a request, so it happens when the user asks, not on every
render; an absent figure is shown as absent (a key with no limit has no limit line) and
a failure is shown as the sentence Rust returned, never as `$0`.

## Budgets

- Per-task iteration cap, token/cost cap (from `usage-updated`'s
  `AgentUsage.totalCost`), and a Tavily credit cap (from `usage.credits` with
  `include_usage`). Hitting a cap aborts the run and says so.
- Credit/per-month soft caps and domain include/exclude lists are Rust-side
  settings.
