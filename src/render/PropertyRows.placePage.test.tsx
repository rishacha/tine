// A place is a PAGE (ADR 0098/0099): the page owns the coordinate pair in its own `location::` and
// carries a `{{map}}` block, so a record names the page (`location:: [[Fort Kochi]]`). The block's
// own property row must therefore offer THAT page's place on hover — reading the pair through the
// same location-key contract — and must ask for the page when it is not in the working set, instead
// of offering nothing for a value that names a real place.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { Block } from "../components/Block";
import { MapHoverCard } from "../components/MapHoverCard";
import { backend } from "../backend";
import { setDoc, pageByName } from "../document/model";
import { hideMapHover, mapHover } from "../map/hover";
import { initParser } from "./parse";

beforeAll(() => initParser());
afterEach(() => {
  vi.restoreAllMocks();
  hideMapHover();
  document.body.innerHTML = "";
});

const FORT_KOCHI = {
  name: "Fort Kochi",
  kind: "page" as const,
  title: "Fort Kochi",
  id: "pages/Fort Kochi.md",
  pre_block: "icon:: 📍\ncolor:: teal\nlocation:: 9.9658, 76.2421 @ Fort Kochi",
  blocks: [{ id: "fort-map", raw: "{{map}}", collapsed: false, children: [] }],
  format: "md" as const,
};

function mount(raw: string) {
  setDoc({
    byId: { b: { id: "b", raw, collapsed: false, parent: null, page: "Trip", children: [] } },
    pages: [{ name: "Trip", kind: "page", title: "Trip", preBlock: null, roots: ["b"], format: "md", readOnly: false, guide: false }],
    feed: ["Trip"],
    loaded: true,
  });
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <><Block id="b" /><MapHoverCard /></>, root);
  return { root, dispose };
}

it("offers the place a `location::` page link names, once that page has been read", async () => {
  const read = vi.spyOn(backend(), "getPage").mockResolvedValue(FORT_KOCHI);
  const { root, dispose } = mount("The old quarter\nlocation:: [[Fort Kochi]]");
  try {
    expect(mapHover()).toBeNull();
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith("Fort Kochi", "page"));
    // The page is in the working set only once the read's result has landed, so wait for the store
    // itself: the row reads the pair from there.
    await vi.waitFor(() => expect(pageByName("Fort Kochi")).toBeTruthy());
    const value = root.querySelector<HTMLElement>(".block-property-val")!;
    expect(value.textContent).toContain("Fort Kochi");
    value.dispatchEvent(new Event("pointerenter"));
    expect(mapHover()?.place).toEqual({ point: { lat: 9.9658, lng: 76.2421 }, label: "Fort Kochi" });
  } finally {
    dispose();
  }
});

it("leaves a `location::` that names no place alone", () => {
  const read = vi.spyOn(backend(), "getPage");
  const { root, dispose } = mount("Somewhere\nlocation:: somewhere near the palace");
  try {
    // Prose is not a place and names no page: no read, and no square.
    expect(read).not.toHaveBeenCalled();
    root.querySelector<HTMLElement>(".block-property-val")!.dispatchEvent(new Event("pointerenter"));
    expect(mapHover()).toBeNull();
  } finally {
    dispose();
  }
});
