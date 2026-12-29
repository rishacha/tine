import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { backend } from "../backend";
import { resetStore } from "../document";
import { setDoc } from "../document/model";
import { startEditing } from "../editorController";
import { initParser } from "../render/parse";
import { editorIn } from "../tests/editorDriver";
import { Block } from "./Block";

// ADR 0095/0087: a block whose tags DECLARE columns edits its BODY alone — the tag page's table
// and the block's own property rows are where those columns are edited, so they must not be text
// this buffer can break. The unit rule (editor/tagColumnHide.test.ts) is not enough: this is the
// wiring, through a mounted editor, with the tag page's real `tine.fields::` line.
beforeAll(async () => initParser());
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

const mount = (node: () => unknown) => {
  const root = document.createElement("div");
  document.body.append(root);
  return { root, dispose: render(node as never, root) };
};

const load = (blockRaw: string, withTagPage = true) =>
  setDoc({
    byId: {
      b: { id: "b", raw: blockRaw, collapsed: false, parent: null, page: "South India trip", children: [] },
    },
    pages: [
      { name: "South India trip", kind: "page", title: "South India trip", preBlock: null, roots: ["b"], format: "md" as const, readOnly: false, guide: false },
      ...(withTagPage
        ? [{
            name: "booking",
            kind: "page" as const,
            title: "booking",
            preBlock: "icon:: 🎫\ntine.tag-table:: true\ntine.fields:: trip=text;type=enum:flight,hotel;location=geo;confirmation=text;expense=number:amount;note=text",
            roots: [],
            format: "md" as const,
            readOnly: false,
            guide: false,
          }]
        : []),
    ],
    feed: ["South India trip"],
    loaded: true,
  });

const editorText = (raw: string, withTagPage = true): string => {
  load(raw, withTagPage);
  startEditing("b", 0);
  const { root, dispose } = mount(() => <Block id="b" />);
  try {
    return editorIn(root).value();
  } finally {
    dispose();
  }
};

describe("the editor's buffer for a block whose tags declare columns", () => {
  it("hides every declared property line, and the block's own tags line, keeping the title", () => {
    expect(editorText("South India\nlocation:: [[Ginger Mysuru]]\nexpense:: ((7065a337-6508-453e-985a-32e95ace6080))\nconfirmation:: PNR X8T2K\ntags:: booking\nid:: b")).toBe("South India");
  });

  it("loads the tag page it needs, then hides the columns that page declares", async () => {
    // The reported regression: with the tag page outside the working set the schema reads as
    // "declares nothing", so the block's own `location::`/`confirmation::` lines came back as
    // editable text. The editor now asks for the pages its tags name.
    vi.spyOn(backend(), "getPage").mockResolvedValue({
      id: "booking-page",
      name: "booking",
      kind: "page",
      title: "booking",
      pre_block: "tine.fields:: location=geo;confirmation=text;expense=number:amount",
      blocks: [],
    });
    load("South India\nlocation:: [[Ginger Mysuru]]\nconfirmation:: PNR X8T2K\ntags:: booking", false);
    startEditing("b", 0);
    const { root, dispose } = mount(() => <Block id="b" />);
    try {
      await vi.waitFor(() => expect(backend().getPage).toHaveBeenCalledWith("booking", "page"));
      await vi.waitFor(() => expect(editorIn(root).value()).toBe("South India"));
    } finally {
      dispose();
    }
  });

  it("keeps a property NO tag of this block declares", () => {
    // `mood` is nobody's declared column: nothing this app owns edits it, so the buffer shows it.
    expect(editorText("South India\nmood:: excited\ntags:: booking")).toBe("South India\nmood:: excited");
  });

  it("keeps a property line of an untagged block", () => {
    expect(editorText("South India\nmood:: excited")).toBe("South India\nmood:: excited");
  });
});
