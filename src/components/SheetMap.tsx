import { createEffect, createMemo, type JSX } from "solid-js";
import {
  blockRef,
  blockWritable,
  childIds,
  formatForBlock,
  insertEmptyChildBlock,
  node as docNode,
  setBlockProperty,
  withUndoUnit,
} from "../document";
import { visibleBody } from "../render/block";
import { formatGeoPoint, type GeoPoint } from "../map/geo";
import { recordLocation, recordLocationPages } from "../map/place";
import { ensurePlacePages } from "../map/placePages";
import { openRefTarget } from "../blockRefActions";
import { focusedPaneId } from "../panes";
import { MapView, type MapPin } from "./MapView";

/** The block's own first line, or "" — the words a pin shows for the record that owns it. O(raw). */
function firstLine(id: string): string {
  const node = docNode(id);
  return node ? visibleBody(node.raw, formatForBlock(id))[0]?.trim() ?? "" : "";
}

/** A `tine.view:: map` sheet view (ADR 0102): every child that names a place is a pin on one map.
 *  This is the calendar's own idea — many records, one view — applied to `location::`: a trip's
 *  bookings, a day's expenses, a list of venues all read together as places, and a click on a pin
 *  opens the record that owns it. The view is a READER until the reader chooses a place: with a
 *  writable page, clicking the map (or a search result) marks a new pin by writing a child block's
 *  `location::`, through the same guarded property path every other edit uses. */
export function SheetMap(props: { ownerId: string }): JSX.Element {
  const children = (): readonly string[] => childIds(props.ownerId);
  /** Every child that names a place, as a pin: its own pair, or the pair of the place page its
   *  `location::` names (a trip's bookings point at place pages, not at bare coordinates). */
  const pins = createMemo<MapPin[]>(() => {
    const out: MapPin[] = [];
    for (const id of children()) {
      const place = recordLocation(id);
      if (!place) continue;
      const name = firstLine(id);
      out.push({
        id,
        point: place.point,
        label: name || place.label,
        detail: name ? place.label : null,
      });
    }
    return out;
  });
  // A place page outside the working set has no coordinates to read until it is loaded: ask for the
  // ones the children name, exactly as a `geo` cell does, so a booking's pin appears once its place
  // page arrives (map/placePages).
  createEffect(() => {
    const names: string[] = [];
    for (const id of children()) names.push(...recordLocationPages(id));
    if (names.length) void ensurePlacePages(names);
  });

  const openPin = (pin: MapPin): void => openRefTarget(blockRef(pin.id), "default", focusedPaneId());
  /** Mark a place: a new child carrying `location::`, one undo step, through the guarded property
   *  path. A label a search gave the place is written beside the pair (the `@label` a `location::`
   *  value already carries), with the newlines and extra spaces a property line cannot hold removed. */
  const addPin = (point: GeoPoint, label?: string): void => {
    const node = docNode(props.ownerId);
    if (!node) return;
    const words = label?.replace(/\s+/g, " ").trim();
    const value = words ? `${formatGeoPoint(point)} @ ${words}` : formatGeoPoint(point);
    withUndoUnit("map:add-pin", [node.page], () => {
      const id = insertEmptyChildBlock(props.ownerId, childIds(props.ownerId).length);
      if (id) setBlockProperty(id, "location", value);
    });
  };

  return (
    <div class="sheet-map" data-sheet-map>
      <MapView
        pins={pins()}
        searchable
        pickable={blockWritable(props.ownerId)}
        onOpen={openPin}
        onPick={addPin}
      />
    </div>
  );
}
