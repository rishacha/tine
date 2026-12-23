// An inline `#tag` wears the colour its page declares (ADR 0087): the tag page
// carries `color::`, one reader resolves it, and every surface a tag appears on —
// here the inline render — reads the same `--tine-tag-color`.
import { afterEach, beforeAll, expect, it } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "./parse";
import { resetStore } from "../document";
import { setDoc, type FeedPage } from "../document/model";
import { Block } from "../components/Block";

beforeAll(() => initParser());
afterEach(() => {
  resetStore();
  document.body.innerHTML = "";
});

const page = (name: string, preBlock: string | null, roots: string[]): FeedPage =>
  ({ name, kind: "page", title: name, preBlock, roots, format: "md", readOnly: false, guide: false });

function mount(id: string) {
  const root = document.createElement("div");
  document.body.append(root);
  return { root, dispose: render(() => <Block id={id} />, root) };
}

it("renders an inline #tag in the colour its page declares", () => {
  setDoc({
    byId: { note: { id: "note", raw: "Note #spicy", page: "P", parent: null, children: [], collapsed: false } },
    pages: [page("P", null, ["note"]), page("spicy", "color:: #d64545", [])],
    feed: ["P"],
    loaded: true,
  });
  const { root, dispose } = mount("note");
  try {
    const tag = root.querySelector<HTMLAnchorElement>("a.tag")!;
    expect(tag).not.toBeNull();
    expect(tag.textContent).toBe("#spicy");
    expect(tag.style.getPropertyValue("--tine-tag-color")).toBe("#d64545");
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("leaves a page link, and a tag whose page declares no colour, uncoloured", () => {
  setDoc({
    byId: { note: { id: "note", raw: "Note #spicy and [[Plain]]", page: "P", parent: null, children: [], collapsed: false } },
    pages: [page("P", null, ["note"]), page("spicy", null, [])],
    feed: ["P"],
    loaded: true,
  });
  const { root, dispose } = mount("note");
  try {
    // A `[[page]]` is not a tag: it keeps the link colour, never a tag colour.
    expect(root.querySelector<HTMLAnchorElement>("a.page-ref")!.style.getPropertyValue("--tine-tag-color")).toBe("");
    // A tag with no `color::` on its page renders in the theme's tag colour.
    expect(root.querySelector<HTMLAnchorElement>("a.tag")!.style.getPropertyValue("--tine-tag-color")).toBe("");
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});