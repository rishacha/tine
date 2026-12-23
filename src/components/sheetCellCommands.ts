// The editor commands a sheet cell must never run: a cell is not an outline parent, and
// the grid owns structural selection (`mod+a`, `mod+r`). Its own module because the
// block editor is an oversized production file the size ratchet forbids growing, and
// "which commands are refused here" is a table, not render logic.
export const SHEET_CELL_BLOCKED_EDITOR_COMMANDS = new Set([
  // A cell is not an outline parent; the grid also owns mod+r (fill right).
  "editor/comment",
  "editor/indent",
  "editor/outdent",
  "editor/move-block-up",
  "editor/move-block-down",
  "editor/select-block-up",
  "editor/select-block-down",
  // The grid owns mod+a (whole-grid selection) — a cell editor must not
  // escalate into outline block selection.
  "editor/select-all",
]);
