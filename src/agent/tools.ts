// The agent's graph tools: what the model may ask of the graph, and the rules each
// one keeps.
//
// The catalogue mirrors `.plans/agent/03-tools.md` and every tool is a thin name over
// an owner verb: the tool's input is the verb's arguments, and its answer is that
// verb's text projection, capped (`src-tauri/src/agent/tools.rs`). Nothing here decides
// an approval, because approvals are not a frontend decision: Rust refuses a write in
// Plan mode, and refuses one that arrives without the approval the SDK collected.
//
// Two sets, and the split is the point:
//
//   * `READ_TOOLS` are advertised in both modes and run without asking — they cannot
//     change the graph, so asking would be theatre.
//   * `WRITE_TOOLS` are advertised in Act only, and always ask. Plan's rule is code
//     rather than a promise: `toolsForMode("plan")` can never return a write.
//
// The names are the model's interface, so they are stable and English. The *panel's*
// label for a row comes from the catalog (`toolLabelId`).
//
// The descriptions and argument descriptions below are **provider-facing prose**, the
// same category as the system prompt in `runtime/loop.ts` and the SDK's own error
// strings: no user reads them as UI. They are accepted literal sites in the
// localization ratchet for that reason (`src/i18n/literals-baseline.json`), and the
// panel's own text is not written here at all.

import type { MessageId } from "../i18n";
import type { AgentMode } from "./settings";

/** A tool's class: reads never change the graph; writes always ask, and never exist
 *  in Plan. */
export type AgentToolClass = "read" | "write";

export interface GraphToolSpec {
  /** The name the model calls (`read_page`). */
  name: string;
  /** The owner verb that answers it. */
  verb: string;
  class: AgentToolClass;
  /** The model's instructions. Say what it returns, not only what it looks up. */
  description: string;
  /** JSON Schema, as the provider expects it. */
  inputSchema: Record<string, unknown>;
}

function object(
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> {
  return { type: "object", properties, required, additionalProperties: false };
}

const text = { type: "string" } as const;

/** The read tools, in the order the model sees them. */
export const READ_TOOLS: readonly GraphToolSpec[] = [
  {
    name: "read_page",
    verb: "page.show",
    class: "read",
    description:
      "Read one page of the user's notes by name, including any unsaved text the app " +
      "is showing. Returns the page's outline as text: block addresses, text, and " +
      "properties. Use this before answering anything about what a page says.",
    inputSchema: object(
      {
        name: {
          ...text,
          description: "The page's name, exactly as it appears (without brackets).",
        },
      },
      ["name"],
    ),
  },
  {
    name: "read_block",
    verb: "block.show",
    class: "read",
    description:
      "Read one block and its descendants by its persisted `id::` UUID (not an " +
      "address like `1.2`). Returns the subtree as text with each block's address, " +
      "and says how many nodes were omitted if the subtree is huge.",
    inputSchema: object(
      {
        uuid: { ...text, description: "The block's `id::` UUID." },
        max_nodes: { type: "number", description: "Optional cap on nodes (1..2000)." },
      },
      ["uuid"],
    ),
  },
  {
    name: "read_journal",
    verb: "journal",
    class: "read",
    description:
      "Read a journal day and return its outline as text, with each block's address " +
      "and properties. Use this for \"today\", a date, or anything the user calls a day.",
    inputSchema: object({
      date: {
        ...text,
        description:
          'YYYY-MM-DD, YYYY_MM_DD, "today", or the graph\'s journal title. Absent means today.',
      },
    }),
  },
  {
    name: "search",
    verb: "search",
    class: "read",
    description:
      "Search the whole graph for text, exactly as the app's search box does. " +
      "Returns page and block hits. Use this to find where something is said when you " +
      "do not know the page's name.",
    inputSchema: object(
      {
        text: { ...text, description: "What to search for." },
        pages: {
          type: "number",
          description: "Max page hits (default 20, max 500; 0 switches pages off).",
        },
        blocks: {
          type: "number",
          description: "Max block hits (default 50, max 5000; 0 switches blocks off).",
        },
      },
      ["text"],
    ),
  },
  {
    name: "run_query",
    verb: "query",
    class: "read",
    description:
      "Run a Logseq query (a query block's body: simple or advanced/datalog) and " +
      "return its results. Use this for structured questions (\"pages with TODO\", " +
      "\"backlinks of X\"). Diagnostics are returned when part of the query was ignored.",
    inputSchema: object(
      {
        text: {
          ...text,
          description: "The query text as a query block holds it, without the wrapper around it.",
        },
        tql: {
          type: "boolean",
          description: "True for the TQL dialect, false (default) for a query-block body.",
        },
      },
      ["text"],
    ),
  },
  {
    name: "backlinks",
    verb: "refs",
    class: "read",
    description:
      "Find what links to a page, or (with `block`) to a block by its `id::` UUID. " +
      "Returns the referring blocks grouped by page.",
    inputSchema: object(
      {
        target: {
          ...text,
          description: "The page name, or a block's `id::` UUID when `block` is true.",
        },
        block: { type: "boolean", description: "True when `target` is a block UUID." },
      },
      ["target"],
    ),
  },
  {
    name: "list_graph_pages",
    verb: "pages",
    class: "read",
    description:
      "List the graph's pages and return their names, ids and whether each is a " +
      "journal, optionally only those under a namespace. Use this to see what exists " +
      "before naming a page.",
    inputSchema: object({
      namespace: {
        ...text,
        description: 'Only pages at or under this namespace, e.g. "project".',
      },
    }),
  },
];

/**
 * The write tools (Phase 2). Every one is a thin name over an owner verb, so its
 * input **is** the verb's arguments — there is no rename layer, which is why a
 * property here is spelled exactly as the verb parses it (`yes`, not `confirm…`).
 *
 * Four rules hold for all of them:
 *
 *   * **`rev` comes from the matching read.** A write on a stale revision fails
 *     `stale` instead of clobbering a change the model has not seen, and the reply
 *     carries the page's **new** `rev`, so the next edit chains from it.
 *   * **One change per turn.** A turn's tool calls are *all* approved before any of
 *     them runs (verified in the SDK: `prepareToolExecution` is awaited for every
 *     call, then the bodies run), so two writes to one page in a single turn would
 *     carry the same `rev` and the second would fail. Read again between changes.
 *   * **The host adds `run` and `author`.** Provenance is not the model's to guess:
 *     the page stamps the task's git run and `agent:<model>` on every write, so the
 *     task reverts as one unit and `tine.author::` says who wrote it.
 *   * **Every write asks.** The base policy already denies, and `NEVER_AUTO` pins the
 *     deletions so no policy can ever auto-approve one.
 *
 * `rename_page` is the exception that proves the first rule: the verb refuses `rev`
 * *and* `run` (a rename rewrites references graph-wide, which no single-page
 * revision guard can cover), so it is not revision-guarded and **cannot be undone by
 * the task's revert** — its description says so, and so does the approval card.
 */
export const WRITE_TOOLS: readonly GraphToolSpec[] = [
  {
    name: "insert_blocks",
    verb: "block.add",
    class: "write",
    description:
      "Add new blocks to the graph. Anchor it exactly one way: `under`, `after` or " +
      "`before` a block handle from a read, or `page`/`journal` to append to a page " +
      "(created if it does not exist) or a journal day. `content` is Logseq markdown — " +
      "one block per line, indentation for children. Returns the page's new rev and " +
      "the new blocks' handles.",
    inputSchema: {
      ...object(
        {
          under: { ...text, description: "Handle of the block to nest under." },
          after: { ...text, description: "Handle of the block to insert after." },
          before: { ...text, description: "Handle of the block to insert before." },
          page: { ...text, description: "Page name to append to, creating it if needed." },
          journal: {
            ...text,
            description: 'Journal day to append to: "today", YYYY-MM-DD, or the graph\'s title.',
          },
          content: { ...text, description: "The block(s) to add, as Logseq markdown." },
          rev: { ...text, description: "The page's rev from your read of it." },
        },
        ["content"],
      ),
      // `anyOf`, not `oneOf`: the verb refuses anything but one anchor, and `anyOf` is
      // the keyword every provider's schema converter accepts. The verb is the authority.
      anyOf: [
        { required: ["under"] },
        { required: ["after"] },
        { required: ["before"] },
        { required: ["page"] },
        { required: ["journal"] },
      ],
    },
  },
  {
    name: "edit_block",
    verb: "block.edit",
    class: "write",
    description:
      "Replace one block's own text, keeping its children and every property the new " +
      "text does not name. `handle` is the block's address from a read. Read the block " +
      "first and pass that read's `rev`: a stale rev is refused rather than overwriting " +
      "a change you have not seen. Returns the page's new rev and the block's handle.",
    inputSchema: object(
      {
        handle: { ...text, description: "The block's address from a read." },
        text: { ...text, description: "The block's new text, without its children." },
        rev: { ...text, description: "The page's rev from your read of it." },
      },
      ["handle", "text"],
    ),
  },
  {
    name: "set_property",
    verb: "block.prop",
    class: "write",
    description:
      "Set one property on a block, replacing it if it is already there. `handle` is " +
      "the block's address from a read. Returns the page's new rev. Read the block " +
      "first and pass that read's `rev`.",
    inputSchema: object(
      {
        handle: { ...text, description: "The block's address from a read." },
        key: { ...text, description: "The property's name, e.g. `status` or `tags`." },
        value: { ...text, description: "The property's new value." },
        rev: { ...text, description: "The page's rev from your read of it." },
      },
      ["handle", "key", "value"],
    ),
  },
  {
    name: "remove_property",
    verb: "block.prop",
    class: "write",
    description:
      "Remove one property from a block. Returns the page's new rev. Read the block " +
      "first and pass that read's `rev`. Use `set_property` to change a value instead.",
    inputSchema: object(
      {
        handle: { ...text, description: "The block's address from a read." },
        key: { ...text, description: "The property's name." },
        rev: { ...text, description: "The page's rev from your read of it." },
      },
      ["handle", "key"],
    ),
  },
  {
    name: "move_block",
    verb: "block.move",
    class: "write",
    description:
      "Move one block, with its children, to another place **on the same page**. " +
      "`handle` is the block being moved; `to` is the block it lands relative to, and " +
      "`at` is `under` (as its last child), `after` or `before`. A move across pages is " +
      "refused. Returns the page's new rev and the moved block's handle.",
    inputSchema: object(
      {
        handle: { ...text, description: "The block's address from a read." },
        to: { ...text, description: "The handle of the block it lands relative to." },
        at: {
          type: "string",
          enum: ["under", "after", "before"],
          description: "Where it lands relative to `to`.",
        },
        rev: { ...text, description: "The page's rev from your read of it." },
      },
      ["handle", "to", "at"],
    ),
  },
  {
    name: "edit_tasks",
    verb: "block.edit",
    class: "write",
    description:
      "Change a task block's marker, priority or dates by rewriting its text — the same " +
      "verb as `edit_block`, so Logbook and scheduling behave exactly as the app's own " +
      "edit does. Returns the page's new rev and the block's handle. Read the block " +
      "first and pass that read's `rev`.",
    inputSchema: object(
      {
        handle: { ...text, description: "The task block's address from a read." },
        text: { ...text, description: "The task's new text, marker and dates included." },
        rev: { ...text, description: "The page's rev from your read of it." },
      },
      ["handle", "text"],
    ),
  },
  {
    name: "create_page",
    verb: "page.create",
    class: "write",
    description:
      "Create a page that does not exist yet. It is refused if any page or alias " +
      "already owns the name — to add to an existing page, use `insert_blocks` with " +
      "`page` instead. Returns the new page's name, id and rev.",
    inputSchema: object(
      {
        name: { ...text, description: "The new page's name, without brackets." },
        rev: { ...text, description: "The page's rev, when you read a stub of it first." },
      },
      ["name"],
    ),
  },
  {
    name: "rename_page",
    verb: "page.rename",
    class: "write",
    description:
      "Rename a page everywhere: its file, its title, and every `[[reference]]` to it " +
      "in the graph. Returns the outcome and any referrer files it could not rewrite. " +
      "This one takes no revision and **cannot be undone by the task's revert**, so " +
      "confirm the new name with the user before calling it.",
    inputSchema: object(
      {
        old: { ...text, description: "The page's current name." },
        new: { ...text, description: "The name it should have." },
      },
      ["old", "new"],
    ),
  },
  {
    name: "delete_block",
    verb: "block.delete",
    class: "write",
    description:
      "Delete a block and its children. `handle` is the block's address from a read. " +
      "It is refused while other blocks reference it by `id::`, and that refusal says " +
      "how many; call again with `yes: true` once the user has agreed to break them. " +
      "Returns the deleted text so it can be restored, and the page's new rev.",
    inputSchema: object(
      {
        handle: { ...text, description: "The block's address from a read." },
        rev: { ...text, description: "The page's rev from your read of it." },
        yes: {
          type: "boolean",
          description: "True to confirm a deletion that would break references.",
        },
      },
      ["handle"],
    ),
  },
  {
    name: "delete_page",
    verb: "page.delete",
    class: "write",
    description:
      "Delete a whole page. It goes to the trash, never unlinked outright, so the user " +
      "can bring it back. Returns the page's name and how many references it broke. " +
      "This always asks the user for approval in the app before it runs.",
    inputSchema: object(
      {
        name: { ...text, description: "The page's name, exactly as it appears." },
        rev: { ...text, description: "The page's rev from your read of it." },
      },
      ["name"],
    ),
  },
];

/**
 * Tools whose approval can never be waived: a deletion always asks, whatever policy
 * the user has set for the others. Pinned here rather than in the panel, so a policy
 * write cannot reach around it.
 */
export const NEVER_AUTO: readonly string[] = ["delete_block", "delete_page"];

/** A tool's approval policy, as the SDK's `toolPolicies` takes it. */
export interface AgentToolPolicy {
  /** False takes the tool out of the run entirely (`Tool "x" is disabled by policy`). */
  enabled?: boolean;
  /** False means ask; true means run without asking. */
  autoApprove?: boolean;
}

/** The tools a conversation may call in a mode. Plan never sees a write. */
export function toolsForMode(mode: AgentMode): readonly GraphToolSpec[] {
  return mode === "plan" ? READ_TOOLS : [...READ_TOOLS, ...WRITE_TOOLS];
}

/**
 * The SDK's `toolPolicies`.
 *
 * The base entry is **deny-by-default** (`autoApprove: false`), which is what makes an
 * unlisted tool ask rather than run (docs/contracts/agent-tools.md — the SDK's own
 * default is enabled *and* auto-approved). Reads are then auto-approved by name: a read
 * cannot change the graph, so a card for one would be theatre. A write asks, and
 * [`NEVER_AUTO`]'s deletions ask whatever `overrides` says.
 *
 * `overrides` is the per-tool policy the user sets in Settings (Phase 2b). It can
 * disable a tool or auto-approve a write; it cannot waive a deletion's approval.
 */
export function toolPolicies(
  mode: AgentMode,
  overrides: Readonly<Record<string, AgentToolPolicy>> = {},
): Record<string, AgentToolPolicy> {
  const policies: Record<string, AgentToolPolicy> = { "*": { autoApprove: false } };
  for (const tool of toolsForMode(mode)) {
    const override = overrides[tool.name] ?? {};
    policies[tool.name] = {
      ...override,
      autoApprove: NEVER_AUTO.includes(tool.name)
        ? false
        : (override.autoApprove ?? tool.class === "read"),
    };
  }
  return policies;
}

/** The tool the model named, when the conversation's mode may call it. */
export function toolByName(mode: AgentMode, name: string): GraphToolSpec | undefined {
  return toolsForMode(mode).find((tool) => tool.name === name);
}

/** The catalog id for a tool row's label in the transcript. A tool this version does
 *  not know still gets a row ("Used a tool"), because the transcript must not silently
 *  drop something the model actually did. */
export function toolLabelId(name: string): MessageId {
  switch (name) {
    case "read_page":
      return "agent-tool-read-page";
    case "read_block":
      return "agent-tool-read-block";
    case "read_journal":
      return "agent-tool-read-journal";
    case "search":
      return "agent-tool-search";
    case "run_query":
      return "agent-tool-run-query";
    case "backlinks":
      return "agent-tool-backlinks";
    case "list_graph_pages":
      return "agent-tool-list-pages";
    case "insert_blocks":
      return "agent-tool-insert-blocks";
    case "edit_block":
      return "agent-tool-edit-block";
    case "set_property":
      return "agent-tool-set-property";
    case "remove_property":
      return "agent-tool-remove-property";
    case "move_block":
      return "agent-tool-move-block";
    case "edit_tasks":
      return "agent-tool-edit-tasks";
    case "create_page":
      return "agent-tool-create-page";
    case "rename_page":
      return "agent-tool-rename-page";
    case "delete_block":
      return "agent-tool-delete-block";
    case "delete_page":
      return "agent-tool-delete-page";
    default:
      return "agent-tool-unknown";
  }
}

/**
 * Whether a write verb's arguments take the task's run and author.
 *
 * `page.rename` is the exception, and it is why this is a function rather than a set
 * membership test: the verb **refuses** `run` outright (a rename rewrites references
 * graph-wide, which no single-page run commit can cover), so stamping one on it would
 * turn the write into a `rename-options` refusal.
 */
export function takesRun(verb: string): boolean {
  return verb !== "page.rename" && WRITE_TOOLS.some((tool) => tool.verb === verb);
}

/** The catalog id for the one thing an approval card must warn about, or `null` for a
 *  tool that needs no card at all (a read). Every write carries the same warning — a
 *  change made on an out-of-date reading is refused rather than forced — and the three
 *  that can surprise carry a sharper one. */
export function approvalNoteId(name: string): MessageId | null {
  switch (name) {
    case "rename_page":
      return "agent-approval-note-rename";
    case "delete_block":
      return "agent-approval-note-delete-block";
    case "delete_page":
      return "agent-approval-note-delete-page";
    default:
      return WRITE_TOOLS.some((tool) => tool.name === name) ? "agent-approval-note-write" : null;
  }
}

/** The catalog id for why a tool call was refused, or `null` when the refusal's own
 *  text is what should be shown (a provider or graph error). */
export function refusalLabelId(reason: string | undefined): MessageId | null {
  switch (reason) {
    case "plan-is-read-only":
      return "agent-tool-refusal-plan";
    case "not-approved":
      return "agent-tool-refusal-not-approved";
    case "no-graph":
      return "agent-tool-refusal-no-graph";
    case "verb-failed":
      return "agent-tool-refusal-failed";
    case "unknown":
    case "not-offered":
      return "agent-tool-refusal-unknown";
    default:
      return null;
  }
}
