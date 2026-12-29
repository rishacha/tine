import { Match, Switch, type JSX } from "solid-js";
import type { SheetView } from "../sheet/config";
import { SheetBoard } from "./SheetBoard";
import { SheetContainer } from "./SheetContainer";
import { SheetGrid } from "./SheetGrid";
import { SheetMap } from "./SheetMap";
import { SheetTable } from "./SheetTable";

/** The child-backed sheet views: the kinds that draw a block's OWN children as a surface rather
 *  than as an outline. One place lists them, so Block's dispatch and its "does this block have a
 *  view to draw" test can never disagree (ADR 0083, ADR 0102). */
const CHILD_SHEET_VIEWS = new Set<SheetView>(["grid", "table", "board", "map"]);

/** Is this view kind one that draws the block's children as a sheet? */
export function isChildSheetView(view: SheetView | null): boolean {
  return view !== null && CHILD_SHEET_VIEWS.has(view);
}

/** A block's child-backed sheet view — the grid, table, board or map its children render as.
 *  `tine.fit:: true` keeps the view under its block: no breakout, so a wide view scrolls inside
 *  the indent instead of using the pane's free space (still the default for a view wider than the
 *  block's own column). */
export function SheetChildView(props: { id: string; view: SheetView | null; fit: boolean; groupBy: string | null }): JSX.Element {
  return (
    <Switch>
      <Match when={props.view === "grid"}>
        <SheetContainer allowBreakout={!props.fit}><SheetGrid id={props.id} /></SheetContainer>
      </Match>
      <Match when={props.view === "table"}>
        <SheetContainer allowBreakout={!props.fit}><SheetTable ownerId={props.id} rowSource="children" /></SheetContainer>
      </Match>
      <Match when={props.view === "board"}>
        <SheetContainer allowBreakout={!props.fit}><SheetBoard ownerId={props.id} rowSource="children" groupBy={props.groupBy} /></SheetContainer>
      </Match>
      <Match when={props.view === "map"}>
        <SheetContainer allowBreakout={!props.fit}><SheetMap ownerId={props.id} /></SheetContainer>
      </Match>
    </Switch>
  );
}
