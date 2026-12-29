import { editorIn } from "../tests/editorDriver";
import { afterEach, expect, it } from "vitest";
import { render } from "solid-js/web";
import { Block } from "../components/Block";
import { startEditing, endEdit } from "../editorController";
import { loadSingle, resetStore } from "../document/workingSet";
import { doc } from "../document/model";

afterEach(() => { endEdit("page-navigation"); resetStore(); document.body.innerHTML = ""; });

function mount(raw: string, format: "md" | "org") {
  loadSingle({ name: "OwnProperties", title: "OwnProperties", kind: "page", format, pre_block: null,
    blocks: [{ id: "target", raw, collapsed: false, children: [] }] });
  startEditing("target", 0);
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <Block id="target" />, root);
  return { dispose, ta: editorIn(root) };
}

it("the Org editor hides the own ID after CLOSED planning", () => {
  const { ta, dispose } = mount("DONE Task\nCLOSED: [2026-09-30 Wed 09:00]\n:PROPERTIES:\n:id: own-id\n:END:\nbody", "org");
  try {
    // The marker is the editor's badge, not its text (ADR 0096), so the buffer is the title
    // without it; Org keeps its CLOSED planning line visible.
    expect(ta.value()).toBe("Task\nCLOSED: [2026-09-30 Wed 09:00]\nbody");
    expect(doc.byId.target.raw).toContain(":id: own-id");
  } finally { dispose(); }
});

it.each([
  ["md", "prose\nid:: own-id", 400],
  ["org", "Title\n:PROPERTIES:\n:id: own-id\n:END:", 400],
  // An org mixed drawer (a visible `owner` plus the hidden `id`) costs 1 per keystroke: the
  // editor's split alone. The block property panel used to sit beside every edit session and
  // added a parse for this shape; it now opens only when it is ASKED for (BlockPropertiesChrome),
  // so the drawer costs no property read of its own. Kept exact, not loosened.
  ["org", "Title\n:PROPERTIES:\n:owner: Jane\n:id: own-id\n:END:", 200],
] as const)("typing cost with hidden own metadata: %s / %s", (format, raw, misses) => {
  const { ta, dispose } = mount(raw, format);
  const w = window as unknown as { __tineBench?: boolean; __tineParseStats?: { calls: number; hits: number; misses: number } };
  w.__tineBench = true;
  w.__tineParseStats = { calls: 0, hits: 0, misses: 0 };
  try {
    for (let i = 0; i < 200; i++) {
      ta.replaceText(`x${ta.value()}`);
      ta.select(1, 1);
      ta.reportInput({ bubbles: true, inputType: "insertText", data: "x" });
    }
    console.info(`OG-R4B ${format} hidden metadata typing: ${JSON.stringify(w.__tineParseStats)}`);
    expect(w.__tineParseStats.misses).toBe(misses);
    expect(doc.byId.target.raw).toContain(format === "org" ? ":id: own-id" : "id:: own-id");
  } finally { dispose(); w.__tineBench = false; }
});
