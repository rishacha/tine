import { Show, createEffect, createSignal, onCleanup, onMount, type JSX } from "solid-js";
import { viewportOf, windowOf } from "../windowRealm";
import { mapHover, hideMapHover } from "../map/hover";
import { MapSquare } from "./MapSquare";
import { placePopover } from "./popoverFit";

const GAP = 4;
const EDGE = 8;
const SIZE = 180;
/** Used until the card has been measured (and in a layout-less test host, where it never is). */
const ESTIMATED = { width: SIZE + 8, height: SIZE + 8 };

/** The map square a VALUE offers on hover or focus (ADR 0098) — the `location::` chip in an
 *  outline, or a geo-typed cell in a sheet. Drawn by the surface, not by the value: a chip
 *  is a small clipped box, so the square lives beside it and is placed by the app's own
 *  popover arithmetic (flip above when there is no room below, clamped to the viewport).
 *  It takes no pointer events, so the value under it keeps the pointer it had. */
export function MapHoverCard(): JSX.Element {
  let card: HTMLDivElement | undefined;
  const [style, setStyle] = createSignal<JSX.CSSProperties>({});
  const place = () => mapHover()?.place;
  // No square outlives the value it describes: a scroll, a wheel, a press anywhere or Escape
  // closes it, so a card can never be left floating over text it no longer belongs to. The
  // card itself takes no pointer events, so it is never the thing keeping itself open.
  onMount(() => {
    const view = windowOf(card);
    if (!view) return;
    const close = () => hideMapHover();
    const names: readonly (keyof WindowEventMap)[] = ["wheel", "scroll", "pointerdown"];
    for (const name of names) view.addEventListener(name, close, { capture: true, passive: true });
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") hideMapHover(); };
    view.addEventListener("keydown", onKey, true);
    onCleanup(() => {
      for (const name of names) view.removeEventListener(name, close, true);
      view.removeEventListener("keydown", onKey, true);
    });
  });
  createEffect(() => {
    const hover = mapHover();
    if (!hover || !card) return;
    const viewport = viewportOf(card);
    const height = viewport.visual?.height ?? viewport.height;
    const width = viewport.visual?.width ?? viewport.width;
    const needed = card.offsetHeight || ESTIMATED.height;
    const { flip } = placePopover(needed, height - hover.anchor.bottom - GAP - EDGE, hover.anchor.top - GAP - EDGE);
    const left = Math.max(EDGE, Math.min(hover.anchor.left, width - (card.offsetWidth || ESTIMATED.width) - EDGE));
    const top = flip ? Math.max(EDGE, hover.anchor.top - needed - GAP) : hover.anchor.bottom + GAP;
    setStyle({ left: `${left}px`, top: `${top}px` });
  });
  return (
    <Show when={place()}>
      {(point) => (
        <div
          class="map-hover"
          ref={card}
          style={{ ...style(), "--map-size": `${SIZE}px` }}
          data-map-hover
          onPointerLeave={hideMapHover}
        >
          <Show when={point().label}>
            {(label) => <div class="map-hover-label">{label()}</div>}
          </Show>
          <MapSquare point={point().point} label={point().label} size={SIZE} />
        </div>
      )}
    </Show>
  );
}
