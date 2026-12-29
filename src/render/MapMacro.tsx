import { Show, type JSX } from "solid-js";
import { MapSquare } from "../components/MapSquare";
import { node as docNode } from "../document";
import { parseGeoValue } from "../map/geo";
import { blockLocation, pageLocation } from "../map/place";

/** `{{map}}` — the embedded map square (ADR 0098). With no argument it reads the block's
 *  OWN place (`location:: 12.9716, 77.5946`) and, when the block carries none, the place its
 *  PAGE declares — which is what makes a place page's own `{{map}}` draw that page's location,
 *  and a trip's blocks show where they are without anyone retyping a coordinate; with a pair it
 *  shows that place, so a note can point at somewhere the block does not carry. A block with no
 *  place, and an argument that is not a pair, draw the literal macro text — the fallback every
 *  unreadable macro uses, because a square for a guessed place would be worse than none.
 *
 *  The explicit form takes the pair with WHITESPACE or a semicolon (`{{map 12.9716
 *  77.5946}}`): the parser splits a macro's arguments on commas, so a comma-separated pair
 *  inside a macro loses its tail — which is exactly why the documented spelling of a place
 *  is the block's own `location::` property, where a comma means nothing to the parser. */
export function MapMacro(props: { body: string; blockId?: string }): JSX.Element {
  /** The text after `map`, without the `}}` the reconstructed body may carry. */
  const argument = (): string => props.body.replace(/^map\b/i, "").replace(/}+$/, "").trim();
  const place = () =>
    argument() ? parseGeoValue(argument()) : blockLocation(props.blockId) ?? pageLocation(props.blockId ? docNode(props.blockId)?.page : null);
  return (
    <Show when={place()} fallback={<span class="macro">{`{{${props.body}}}`}</span>}>
      {(point) => (
        <div class="map-embed" data-map-embed>
          <MapSquare point={point().point} label={point().label} size={240} zoom={14} interactive />
        </div>
      )}
    </Show>
  );
}
