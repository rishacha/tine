// One autocomplete candidate in the block editor: the model behind the `/` menu, the
// `((block reference))` search, the template picker and the property key/value
// completion. A type-only module, on purpose: the editor component is an oversized
// production file the size ratchet forbids growing, and one candidate's shape is not
// the render path.
export interface AcItem {
  label: string;
  /** Secondary, dimmer line (e.g. the page a block-ref candidate lives on). */
  sub?: string;
  insert?: string;
  caret?: number;
  action?: import("../editor/autocomplete").CommandAction;
  taskMarker?: string;
  plugin?: { pluginId: string; contributionId: string; insertText?: string };
  templateNodes?: import("../types").BlockDto[];
  /** A `((block reference))` candidate. `uuid` finds the target; `externalId` is persisted. */
  blockRef?: { uuid: string; externalId: string; page: string; kind: import("../types").PageKind };
  /** Canonical property-name candidate, or a newly folded typed key. */
  propertyName?: string;
  /** Existing or newly typed value for the active canonical property. */
  propertyValue?: string;
  /** A TAG the `#` picker applies to the block (ADR 0095): the block's own `tags::` property,
   *  through the ONE property writer — never `#tag` in the text. An item carrying this inserts
   *  nothing into the sentence; it has no `insert`. */
  applyTag?: string;
}
