import { expect, it } from "vitest";
import { render } from "solid-js/web";
import { MapSquare } from "./MapSquare";

// ADR 0098: the square has exactly two states, and neither of them lies. When a tile does not
// arrive — offline, a blocked network, a refusing server — the square states the place and the
// way to see it rather than drawing a blank map with a marker on it.
it("states the place and the way out when the tiles cannot be fetched", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <MapSquare point={{ lat: 12.9716, lng: 77.5946 }} size={120} />, root);
  try {
    expect(root.querySelectorAll("img.map-square-tile").length).toBeGreaterThan(0);
    const tile = root.querySelector<HTMLImageElement>("img.map-square-tile")!;
    tile.dispatchEvent(new Event("error"));
    await Promise.resolve();
    const square = root.querySelector(".map-square")!;
    expect(square.classList.contains("map-square-offline")).toBe(true);
    // The coordinates, the note, and the link to the same place on openstreetmap.org.
    expect(square.textContent).toContain("12.97160, 77.59460");
    const open = square.querySelector<HTMLAnchorElement>(".map-square-fallback")!;
    expect(open.getAttribute("href"))
      .toBe("https://www.openstreetmap.org/?mlat=12.9716&mlon=77.5946#map=14/12.9716/77.5946");
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});

it("keeps the pointer on the value it describes unless the square is an embed", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <>
      <MapSquare point={{ lat: 1, lng: 2 }} />
      <MapSquare point={{ lat: 1, lng: 2 }} interactive />
    </>
  ), root);
  try {
    const squares = root.querySelectorAll(".map-square");
    expect(squares[0].classList.contains("map-square-interactive")).toBe(false);
    expect(squares[1].classList.contains("map-square-interactive")).toBe(true);
  } finally {
    dispose();
    document.body.innerHTML = "";
  }
});
