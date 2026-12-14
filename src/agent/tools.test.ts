import { describe, expect, it } from "vitest";
import { t } from "../i18n";
import {
  NEVER_AUTO,
  READ_TOOLS,
  WRITE_TOOLS,
  refusalLabelId,
  takesRun,
  toolByName,
  toolLabelId,
  toolPolicies,
  toolsForMode,
} from "./tools";

/**
 * The verbs Rust answers. Pinned here as literals because the two sides must agree:
 * a tool whose verb is not in Rust's allow-list is a tool that always fails, and a
 * *write* verb appearing in the read list is the one thing that must never ship
 * unnoticed. (`src-tauri/src/agent/tools.rs` is the other half of this list.)
 */
const READ_VERBS = ["page.show", "journal", "block.show", "refs", "search", "query", "pages"];

/** The verbs that change the graph. Exactly the write tools' verbs, and nothing else. */
const WRITE_VERBS = [
  "block.add",
  "block.edit",
  "block.prop",
  "block.move",
  "block.delete",
  "page.create",
  "page.rename",
  "page.delete",
];

/**
 * What each verb parses, and which of those it cannot do without.
 *
 * Pinned here because the two sides must line up: a tool naming an argument the verb
 * does not parse is a call that always fails with `bad-args` while looking perfectly
 * reasonable in the transcript. The Rust half is the `Deserialize` structs in
 * `owner/{write,add,pages}.rs` plus `git_run::run_of`, which reads `run` and `author`
 * out of **every** write verb's arguments.
 */
const VERB_ARGS: Record<string, { args: string[]; required: string[] }> = {
  "page.show": { args: ["name"], required: ["name"] },
  // Absent means today, so the date is genuinely optional.
  journal: { args: ["date"], required: [] },
  "block.show": { args: ["uuid", "max_nodes"], required: ["uuid"] },
  refs: { args: ["target", "block"], required: ["target"] },
  search: { args: ["text", "pages", "blocks"], required: ["text"] },
  query: { args: ["text", "tql"], required: ["text"] },
  pages: { args: ["namespace"], required: [] },
  // Writes. `author` is the commit identity *and* (for `block.add`) the block's
  // `tine.author::`; `author_property` is the property alone, on `block.edit` only.
  "block.add": {
    args: ["under", "after", "before", "page", "journal", "content", "author", "rev"],
    required: ["content"],
  },
  "block.edit": {
    args: ["handle", "text", "rev", "author_property", "author", "run"],
    required: ["handle", "text"],
  },
  "block.prop": {
    args: ["handle", "key", "value", "rev", "author", "run"],
    required: ["handle", "key"],
  },
  "block.move": {
    args: ["handle", "to", "at", "rev", "author", "run"],
    required: ["handle", "to", "at"],
  },
  "block.delete": { args: ["handle", "rev", "yes", "author", "run"], required: ["handle"] },
  "page.create": { args: ["name", "rev", "yes", "author", "run"], required: ["name"] },
  // `page.rename` parses `rev` and `run` only to **refuse** them (a rename rewrites
  // references graph-wide, which no single-page revision guard covers).
  "page.rename": { args: ["old", "new", "rev", "run"], required: ["old", "new"] },
  "page.delete": { args: ["name", "rev", "yes", "author", "run"], required: ["name"] },
};

/**
 * What each tool offers the model, keyed by **tool name** rather than by verb: two
 * write tools share `block.prop` and two share `block.edit`, and they offer different
 * arguments (only `set_property` offers `value`).
 *
 * An argument a verb parses but a tool does not offer is deliberate: `author` and `run`
 * are the host's to stamp, `yes` on `page.delete` is satisfied by the approval the user
 * gives, and `author_property` is left alone so an edit cannot overwrite who wrote a
 * block the user wrote.
 */
const TOOL_OFFERS: Record<string, { verb: string; offered: string[]; required: string[] }> = {
  read_page: { verb: "page.show", offered: ["name"], required: ["name"] },
  read_block: { verb: "block.show", offered: ["uuid", "max_nodes"], required: ["uuid"] },
  read_journal: { verb: "journal", offered: ["date"], required: [] },
  search: { verb: "search", offered: ["text", "pages", "blocks"], required: ["text"] },
  run_query: { verb: "query", offered: ["text", "tql"], required: ["text"] },
  backlinks: { verb: "refs", offered: ["target", "block"], required: ["target"] },
  list_graph_pages: { verb: "pages", offered: ["namespace"], required: [] },
  insert_blocks: {
    verb: "block.add",
    offered: ["under", "after", "before", "page", "journal", "content", "rev"],
    required: ["content"],
  },
  edit_block: { verb: "block.edit", offered: ["handle", "text", "rev"], required: ["handle", "text"] },
  set_property: {
    verb: "block.prop",
    offered: ["handle", "key", "value", "rev"],
    required: ["handle", "key", "value"],
  },
  remove_property: { verb: "block.prop", offered: ["handle", "key", "rev"], required: ["handle", "key"] },
  move_block: {
    verb: "block.move",
    offered: ["handle", "to", "at", "rev"],
    required: ["handle", "to", "at"],
  },
  edit_tasks: { verb: "block.edit", offered: ["handle", "text", "rev"], required: ["handle", "text"] },
  create_page: { verb: "page.create", offered: ["name", "rev"], required: ["name"] },
  rename_page: { verb: "page.rename", offered: ["old", "new"], required: ["old", "new"] },
  delete_block: { verb: "block.delete", offered: ["handle", "rev", "yes"], required: ["handle"] },
  delete_page: { verb: "page.delete", offered: ["name", "rev"], required: ["name"] },
};

/** Every tool, in both sets: what a conversation may call in Act. */
const ALL_TOOLS = [...READ_TOOLS, ...WRITE_TOOLS];

/** A tool's JSON Schema, as these tests read it. */
type Schema = {
  type: string;
  properties: Record<string, unknown>;
  required: string[];
  additionalProperties: boolean;
  anyOf?: { required: string[] }[];
};
function schemaOf(tool: { inputSchema: Record<string, unknown> }): Schema {
  return tool.inputSchema as Schema;
}

describe("the tool catalogue", () => {
  it("maps every read tool to a read verb Rust answers, and nowhere else", () => {
    expect(READ_TOOLS.map((tool) => tool.verb).sort()).toEqual([...READ_VERBS].sort());
    expect(READ_TOOLS.every((tool) => tool.class === "read")).toBe(true);
  });

  it("maps every write tool to a write verb, and leaves no write verb unexposed", () => {
    // Not a bijection — two tools share `block.prop` and two share `block.edit` — so
    // this pins the *sets*: nothing outside the write list, and nothing missing from it.
    expect([...new Set(WRITE_TOOLS.map((tool) => tool.verb))].sort()).toEqual(
      [...WRITE_VERBS].sort(),
    );
    expect(WRITE_TOOLS.every((tool) => tool.class === "write")).toBe(true);
  });

  it("spells every tool's arguments the way the verb parses them", () => {
    // A mismatch is not a bad description: it is a tool call that always fails with
    // `bad-args` while looking perfectly reasonable in the transcript.
    for (const tool of ALL_TOOLS) {
      const schema = schemaOf(tool);
      const verb = VERB_ARGS[tool.verb];
      expect(verb, tool.name).toBeDefined();
      expect(schema.type, tool.name).toBe("object");
      expect(schema.additionalProperties, tool.name).toBe(false);
      expect(Object.keys(schema.properties).sort(), tool.name).toEqual(
        [...TOOL_OFFERS[tool.name].offered].sort(),
      );
      expect(schema.required, tool.name).toEqual(TOOL_OFFERS[tool.name].required);
      // Every argument a tool offers is one the verb parses.
      for (const key of Object.keys(schema.properties)) {
        expect(verb.args, `${tool.name}.${key}`).toContain(key);
      }
      // …and every argument the verb cannot do without is one the tool asks for, so the
      // model can always satisfy it.
      for (const key of verb.required) {
        expect(schema.required, `${tool.name}.${key}`).toContain(key);
      }
      for (const key of schema.required) {
        expect(Object.keys(schema.properties), tool.name).toContain(key);
      }
    }
  });

  it("pins the anchors `insert_blocks` offers to the five the verb accepts", () => {
    // The verb takes exactly one anchor (`bad-args` otherwise), and the schema says so
    // with `anyOf` — `oneOf` is the exact keyword, but not one every provider converts.
    const tool = WRITE_TOOLS.find((candidate) => candidate.name === "insert_blocks");
    expect(schemaOf(tool!).anyOf).toEqual([
      { required: ["under"] },
      { required: ["after"] },
      { required: ["before"] },
      { required: ["page"] },
      { required: ["journal"] },
    ]);
  });

  it("gives every tool a unique name and a description that says what it returns", () => {
    const names = ALL_TOOLS.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const tool of ALL_TOOLS) {
      expect(tool.description.length, tool.name).toBeGreaterThan(60);
      // The model needs to know both halves: what it looks up or changes, and what
      // comes back.
      expect(/return/i.test(tool.description), tool.name).toBe(true);
    }
  });

  it("finds a tool by the name the model called, and nothing outside the mode", () => {
    expect(toolByName("act", "read_page")?.verb).toBe("page.show");
    expect(toolByName("plan", "read_page")?.verb).toBe("page.show");
    expect(toolByName("act", "edit_block")?.verb).toBe("block.edit");
    // Plan may not see a write, so it may not name one either.
    expect(toolByName("plan", "edit_block")).toBeUndefined();
    expect(toolByName("act", "nonsense")).toBeUndefined();
  });
});

describe("what a mode may call", () => {
  it("never lets Plan see a write tool", () => {
    // The structural half of Plan's restriction: a tool the model cannot see is a
    // request it cannot make, so Plan can advertise reads and nothing else.
    expect(toolsForMode("plan").every((tool) => tool.class === "read")).toBe(true);
    expect(toolsForMode("plan").map((tool) => tool.name)).toEqual(READ_TOOLS.map((tool) => tool.name));
  });

  it("advertises the reads and the writes in Act, and nothing twice", () => {
    expect(WRITE_TOOLS.length).toBeGreaterThan(0);
    expect(toolsForMode("act").map((tool) => tool.name)).toEqual(ALL_TOOLS.map((tool) => tool.name));
    expect(toolsForMode("act").length).toBe(READ_TOOLS.length + WRITE_TOOLS.length);
  });

  it("keeps every tool name clear of the names this codebase forbids", () => {
    // `list_pages` was a backend command that was deleted in favour of the one name
    // answerer (I-12/I-25, `src/pageIndex.guard.test.ts` lists it): a tool that
    // answered to the same name would read as its reintroduction. The tool that lists
    // pages is therefore `list_graph_pages`.
    const forbidden = ["list_pages", "page_aliases", "referenced_page_names"];
    for (const tool of ALL_TOOLS) {
      expect(forbidden, tool.name).not.toContain(tool.name);
      expect(tool.name, tool.name).not.toMatch(/[A-Z]/);
    }
  });

  it("denies by default, auto-approves exactly the reads, and asks for every write", () => {
    const policies = toolPolicies("act");
    // The base entry is the backstop: an unlisted tool asks (the SDK's own default is
    // enabled *and* auto-approved, which would be a silent write path).
    expect(policies["*"]).toEqual({ autoApprove: false });
    for (const tool of READ_TOOLS) {
      expect(policies[tool.name], tool.name).toEqual({ autoApprove: true });
    }
    for (const tool of WRITE_TOOLS) {
      expect(policies[tool.name], tool.name).toEqual({ autoApprove: false });
    }
    // Every tool the mode may call has an explicit entry, so nothing falls through to
    // the SDK's permissive default.
    expect(Object.keys(policies).sort()).toEqual(["*", ...ALL_TOOLS.map((t) => t.name)].sort());
  });

  it("never auto-approves a deletion, whatever a policy says", () => {
    // The user's per-tool policy (Phase 2b) may auto-approve a write. It may not
    // auto-approve a deletion: `NEVER_AUTO` is what makes "always asks" a fact rather
    // than an aspiration.
    expect(NEVER_AUTO).toEqual(["delete_block", "delete_page"]);
    const deletes = toolPolicies("act", {
      delete_block: { autoApprove: true },
      delete_page: { autoApprove: true },
    });
    expect(deletes["delete_block"]).toEqual({ autoApprove: false });
    expect(deletes["delete_page"]).toEqual({ autoApprove: false });
    // A write that is not a deletion takes the policy as given…
    expect(toolPolicies("act", { edit_block: { autoApprove: true } })["edit_block"]).toEqual({
      autoApprove: true,
    });
    // …and a policy can take a tool out of the run entirely.
    expect(toolPolicies("act", { create_page: { enabled: false } })["create_page"]).toEqual({
      enabled: false,
      autoApprove: false,
    });
  });

  it("stamps a run on every write except the one that refuses one", () => {
    // The host stamps `run` and `author` on a write's arguments, which is what makes a
    // task one revertible unit. `page.rename` refuses `run` outright, so stamping it
    // would turn a rename into a `rename-options` refusal.
    expect(takesRun("page.rename")).toBe(false);
    for (const tool of WRITE_TOOLS) {
      if (tool.verb === "page.rename") continue;
      expect(takesRun(tool.verb), tool.name).toBe(true);
    }
    // A read changes nothing, so there is nothing to stamp on it.
    for (const tool of READ_TOOLS) {
      expect(takesRun(tool.verb), tool.name).toBe(false);
    }
    expect(takesRun("nonsense")).toBe(false);
  });

  it("gives Plan no write to approve, even from an override", () => {
    // Plan advertises reads only, so its policy map must not carry a write either: an
    // override naming one cannot smuggle it in.
    const policies = toolPolicies("plan", { edit_block: { autoApprove: true } });
    expect(Object.keys(policies).sort()).toEqual(["*", ...READ_TOOLS.map((t) => t.name)].sort());
  });
});

describe("the labels the panel rows use", () => {
  it("names each tool with a real catalog message, and no two alike", () => {
    const labels = new Set<string>();
    for (const tool of ALL_TOOLS) {
      const id = toolLabelId(tool.name);
      // `t` returns the id itself when the catalog has no such message, so a
      // different string is what proves the id exists.
      expect(t(id), tool.name).not.toBe(id);
      expect(t(id).length, tool.name).toBeGreaterThan(0);
      expect(labels.has(t(id)), tool.name).toBe(false);
      labels.add(t(id));
    }
  });

  it("still gives an unknown tool a row, and localises every refusal reason", () => {
    expect(t(toolLabelId("some_future_tool"))).not.toBe("agent-tool-unknown");
    for (const reason of [
      "plan-is-read-only",
      "not-approved",
      "no-graph",
      "verb-failed",
      "unknown",
      "not-offered",
    ]) {
      const id = refusalLabelId(reason);
      expect(id, reason).not.toBeNull();
      if (id) expect(t(id), reason).not.toBe(id);
    }
    // A provider or transport error has no reason: its own text says what happened.
    expect(refusalLabelId(undefined)).toBeNull();
    expect(refusalLabelId("something-else")).toBeNull();
  });
});
