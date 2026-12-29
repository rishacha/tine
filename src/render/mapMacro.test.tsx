import { afterEach, beforeAll, expect, it } from "vitest";
import { render } from "solid-js/web";
import { Block } from "../components/Block";
import { MapHoverCard } from "../components/MapHoverCard";
import { setDoc } from "../document/model";
import { hideMapHover } from "../map/hover";
import { initParser } from "./parse";

// ADR 0098: `{{map}}` embeds a map square in a block, and a `location::` value offers the
// same square on hover — the tiles are OpenStreetMap's, read as plain `<img>`s, so the
// assertions are about the REQUEST (which tiles, which zoom) and about the two honest
// states (a square, or the place itself when the tiles cannot be had).
beforeAll(() => initParser());
afterEach(() => {
  hideMapHover();
  document.body.innerHTML = "";
});

const mount = (raw: string) => {
  setDoc({
    byId: { b: { id: "b", raw, collapsed: false, parent: null, page: "Trip", children: [] } },
    pages: [
      { name: "Trip", kind: "page", title: "Trip", preBlock: null, roots: ["b"], format: "md", readOnly: false, guide: false },
    ],
    feed: ["Trip"],
    loaded: true,
  });
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <><Block id="b" /><MapHoverCard /></>, root);
  return { root, dispose };
};

it("embeds the block's OWN location as a square of tiles, with the place marked", async () => {
  const { root, dispose } = mount("Mysuru {{map}}\nlocation:: 12.9716, 77.5946");
  try {
    await Promise.resolve();
    const embed = root.querySelector("[data-map-embed]")!;
    expect(embed).not.toBeNull();
    const tiles = embed.querySelectorAll<HTMLImageElement>("img.map-square-tile");
    expect(tiles.length).toBeGreaterThanOrEqual(4);
    expect(tiles.length).toBeLessThanOrEqual(9);
    for (const tile of tiles) expect(tile.getAttribute("src")).toMatch(/^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/);
    // The macro's own square is zoom 14 (a district): the block asked for a place, not a street.
    expect(tiles[0].getAttribute("src")).toContain("/14/");
    expect(embed.querySelector(".map-square-marker")).not.toBeNull();
    // The attribution the tile server's policy asks for, on the square itself.
    expect(embed.textContent).toContain("OpenStreetMap");
    expect(embed.querySelector<HTMLAnchorElement>(".map-square-attribution")!.getAttribute("href"))
      .toBe("https://www.openstreetmap.org/copyright");
  } finally {
    dispose();
  }
});

it("shows the place a macro names itself, label and all", async () => {
  // The pair is written with whitespace: a macro's arguments are split on commas by the
  // parser, so the documented spelling of a place is the block's `location::` property.
  const { root, dispose } = mount("Meeting {{map 51.5074 -0.1278 @ London}}");
  try {
    await Promise.resolve();
    expect(root.querySelector("[data-map-embed] [data-map-square]")!.getAttribute("data-map-square")).toBe("51.50740, -0.12780");
    // The label a person wrote travels with the value, never a looked-up place name.
    expect(root.querySelector("[data-map-embed] .map-square")!.getAttribute("title")).toBe("London · 51.50740, -0.12780");
  } finally {
    dispose();
  }
});

it("embeds the block's own place from a macro written on a line of its own", async () => {
  // How a trip actually reads: the macro sits on its own line and the block carries where
  // it is. The pair is never repeated, so the two can never disagree.
  const { root, dispose } = mount("Check in\n{{map}}\nlocation:: 12.9716, 77.5946 @ Ginger Mysuru");
  try {
    await Promise.resolve();
    const embed = root.querySelector("[data-map-embed]")!;
    expect(embed).not.toBeNull();
    expect(embed.querySelector("[data-map-square]")!.getAttribute("data-map-square")).toBe("12.97160, 77.59460");
    expect(root.textContent).toContain("Ginger Mysuru");
  } finally {
    dispose();
  }
});

it("keeps an unreadable macro argument as the literal text, never a guessed place", async () => {
  const { root, dispose } = mount("Where?\n{{map somewhere nice}}");
  try {
    await Promise.resolve();
    expect(root.querySelector("[data-map-embed]")).toBeNull();
    // The fallback every unreadable macro draws.
    expect(root.textContent).toContain("{{map somewhere nice}}");
  } finally {
    dispose();
  }
});

it("opens the window's one map square for a location:: row on hover, and closes it after", async () => {
  const { root, dispose } = mount("Mysuru\nlocation:: 12.9716, 77.5946");
  try {
    await Promise.resolve();
    expect(document.body.querySelector("[data-map-hover]")).toBeNull();
    const value = root.querySelector(".block-property-val") as HTMLElement;
    expect(value).not.toBeNull();
    value.dispatchEvent(new Event("pointerenter", { bubbles: false }));
    await Promise.resolve();
    const card = document.body.querySelector("[data-map-hover]")!;
    expect(card).not.toBeNull();
    expect(card.querySelector("[data-map-square]")).not.toBeNull();
    value.dispatchEvent(new Event("pointerleave", { bubbles: false }));
    await Promise.resolve();
    expect(document.body.querySelector("[data-map-hover]")).toBeNull();
  } finally {
    dispose();
  }
});

it("offers no square for a value that is not a place", async () => {
  const { root, dispose } = mount("Mysuru\nlocation:: near the palace");
  try {
    await Promise.resolve();
    const value = root.querySelector(".block-property-val") as HTMLElement;
    value.dispatchEvent(new Event("pointerenter", { bubbles: false }));
    await Promise.resolve();
    expect(document.body.querySelector("[data-map-hover]")).toBeNull();
  } finally {
    dispose();
  }
});
it("draws the place the block's PAGE declares when the block carries none (a place page)", async () => {
  setDoc({
    byId: { b: { id: "b", raw: "{{map}}", collapsed: false, parent: null, page: "Ginger Mysuru", children: [] } },
    pages: [
      {
        name: "Ginger Mysuru",
        kind: "page",
        title: "Ginger Mysuru",
        preBlock: "location:: 12.3045, 76.6589 @ Ginger Mysuru",
        roots: ["b"],
        format: "md",
        readOnly: false,
        guide: false,
      },
    ],
    feed: ["Ginger Mysuru"],
    loaded: true,
  });
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <><Block id="b" /><MapHoverCard /></>, root);
  try {
    await Promise.resolve();
    const embed = root.querySelector("[data-map-embed]")!;
    expect(embed).not.toBeNull();
    // The pair can only come from the PAGE: the block's own line carries no `location::`.
    expect(embed.querySelector("[data-map-square]")?.getAttribute("data-map-square")).toBe("12.30450, 76.65890");
    expect(embed.querySelectorAll("img.map-square-tile").length).toBeGreaterThan(0);
  } finally {
    dispose();
  }
});

