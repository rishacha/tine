import { Show, type JSX } from "solid-js";

/** The ONE date chip: a badge whose first control OPENS the day and whose pencil EDITS the
 *  date (ADR 0088/0091). A block's `SCHEDULED`/`DEADLINE` chips and every sheet `date`/
 *  `datetime` cell render THIS, so the two can never drift apart — the same split (follow the
 *  day, or open the picker) everywhere a date is shown.
 *
 *  The "open" control is the caller's, because it differs by surface: a `<button
 *  class="date-chip-open">` naming the day on a block, a page reference inside a table cell,
 *  or the bare value when the text is not a whole day. The pencil is built here: editing a
 *  date is one gesture, and one gesture should look the same in every surface. O(1). */
export function DateChip(props: {
  /** The tone (`scheduled`/`deadline`) or any extra badge class. */
  tone?: string;
  /** Extra class(es) on the badge itself (e.g. `sheet-time-chip-link`). */
  extraClass?: string;
  /** The pencil's tooltip and aria label. Omit `onEdit` to render no pencil. */
  editTitle?: string;
  onEdit?: (e: MouseEvent) => void;
  onDblClick?: (e: MouseEvent) => void;
  /** What the chip shows before the pencil: the open control, or the bare value. */
  children: JSX.Element;
}): JSX.Element {
  const label = () => props.editTitle ?? "";
  return (
    <span
      class={["date-chip", props.tone, props.extraClass].filter(Boolean).join(" ")}
      onDblClick={props.onDblClick}
    >
      {props.children}
      <Show when={props.onEdit}>
        {(onEdit) => (
          <button
            type="button"
            class="date-chip-edit"
            aria-label={label()}
            title={label()}
            onClick={(e) => {
              e.stopPropagation();
              onEdit()(e);
            }}
          >✎</button>
        )}
      </Show>
    </span>
  );
}
