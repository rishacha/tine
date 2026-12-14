/** The mock's graph read, kept in its own file: `src/mock.ts` is already past the
 *  size ratchet (`scripts/lib/og-enforcement.mjs`), so nothing may be added to it
 *  (PARITY-CAMPAIGN §3 "split along a seam first").
 *
 *  The mock is a fixture, not a graph, so this answers only the two reads its data can
 *  honestly support — and refuses the rest with a real refusal's shape (`{reason,
 *  message}`), which keeps the panel's error paths exercised in browser mode too. */

/** A page the fixture holds, as `mock.ts` keeps them. */
export interface MockAgentPage {
  name: string;
  blocks: unknown[];
}

/** A refusal in the shape Rust sends, so the panel's label path is the same one. */
function refusal(reason: string, message: string): never {
  throw { reason, message } satisfies { reason: string; message: string };
}

/** The write verbs, as Rust's allow-list has them (`src-tauri/src/agent/tools.rs`). */
const MOCK_WRITE_VERBS = [
  "block.add",
  "block.edit",
  "block.prop",
  "block.move",
  "block.delete",
  "page.create",
  "page.rename",
  "page.delete",
];

export async function mockAgentVerb(
  call: { verb: string; args: unknown; mode: string; approved?: boolean },
  pages: readonly MockAgentPage[],
): Promise<{ text: string; kind: string; truncated?: boolean; run?: string }> {
  if (call.verb === "page.show") {
    const name = String((call.args as { name?: unknown } | null)?.name ?? "");
    const page = pages.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
    if (!page) refusal("verb-failed", `not-found: no page named ${name}`);
    return { text: `# ${page.name}\n${page.blocks.length} top-level blocks\n`, kind: "page" };
  }
  if (call.verb === "pages") {
    return { text: `${pages.map((page) => page.name).join("\n")}\n`, kind: "pages" };
  }
  // A write. The mock cannot perform one, but the two checks that gate it are worth
  // exercising in browser mode, and they come first with the reasons Rust would give —
  // so the refusal the panel shows is the one it would show for real.
  if (MOCK_WRITE_VERBS.includes(call.verb)) {
    if (call.mode === "plan") {
      refusal(
        "plan-is-read-only",
        `\`${call.verb}\` changes the graph, and this conversation is in Plan mode: nothing may be changed.`,
      );
    }
    if (call.approved !== true) {
      refusal(
        "not-approved",
        `\`${call.verb}\` changes the graph, and the user has not approved it.`,
      );
    }
    refusal("verb-failed", `the mock graph does not write: ${call.verb} changed nothing`);
  }
  // A run verb: the mock has no git repository, so `run.begin` fails here exactly as it
  // fails on a graph that is not a work tree. The page then writes without a run and
  // offers no undo — which is the honest browser-mode behaviour, not a bug to hide.
  refusal("verb-failed", `not-found: the mock graph cannot answer ${call.verb}`);
}
