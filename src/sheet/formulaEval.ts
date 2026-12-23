import { createMemo, mapArray, untrack, type Accessor } from "solid-js";
import { changedAny, pageChangeKey } from "../changeKeys";
import { formatForBlock, type Node as StoreNode } from "../document";
import { facetsFromDto, facetsOf } from "../render/facets";
import { evaluate, parseFormula, type Ast, type FormulaValue, type ParseResult } from "./formula";
import type { LookupRow, LookupSource } from "./formula/functions/lookup";
import {
  errorValue,
  nullValue,
  numberValue,
  textValue,
  booleanValue,
  parseDateValue,
} from "./formula/value";
import { isPlainDecimalNumber, isoDatePrefix } from "./typed";
import { fieldValueFromFacets, readField, type FieldId, type FieldValue } from "./fields";
import type { BlockDto, PageKind } from "../types";

import { appNow } from "../journal";
import { resolveResultRow } from "../components/queryResultIdentity";
export interface FormulaEvalRow {
  id: string;
  page: string;
  kind?: PageKind;
  path?: string;
  dto?: BlockDto;
  /** Evaluate from `dto` only, never the live document store: the static export
   *  computes a page it may not have loaded, and must not read a different one. */
  detached?: boolean;
}

export function formulaRowKey(row: Pick<FormulaEvalRow, "id" | "page" | "kind">): string {
  return row.kind ? `${row.kind}\0${row.page}\0${row.id}` : row.id;
}

export function liveFormulaRowNode(row: FormulaEvalRow, mode: "action" | "mount" = "action"): StoreNode | null {
  const source = resolveResultRow(row, mode);
  // Sheet field writers use row.id; a moved authored identity remains read-only
  // here until the requery supplies its current locator.
  return source?.id === row.id ? source as StoreNode : null;
}

interface FormulaResultsOptions {
  rows: Accessor<readonly FormulaEvalRow[]>;
  formulas: Accessor<ReadonlyMap<string, string>>;
  now?: Accessor<Date>;
  ownerId?: string;
  warnThreshold?: number;
  onEvaluate?: () => void;
}

interface FormulaFilterOptions<T extends FormulaEvalRow> {
  rows: Accessor<readonly T[]>;
  formulas: Accessor<ReadonlyMap<string, string>>;
  filter: Accessor<string | null>;
  now?: Accessor<Date>;
  ownerId?: string;
}

export interface FormulaFilterState<T extends FormulaEvalRow = FormulaEvalRow> {
  rows: readonly T[];
  error: string | null;
}

const BUILTIN_FIELD_NAMES = new Set(["state", "priority", "scheduled", "deadline", "tags", "page"]);
const DEFAULT_EVAL_WARN_THRESHOLD = 10_000;
const parseCache = new Map<string, ParseResult>();

function parseCached(expr: string): ParseResult {
  const cached = parseCache.get(expr);
  if (cached) return cached;
  if (parseCache.size > 500) parseCache.clear(); // editor iterations must not grow this unbounded
  const parsed = parseFormula(expr);
  parseCache.set(expr, parsed);
  return parsed;
}

function fieldIdForName(name: string): FieldId {
  return BUILTIN_FIELD_NAMES.has(name) ? (name as FieldId) : `prop:${name}`;
}

export function formulaResultKey(row: string | FormulaEvalRow, formulaName: string): string {
  return `${typeof row === "string" ? row : formulaRowKey(row)}\0${formulaName}`;
}

export function readFormulaRowField(row: FormulaEvalRow, field: FieldId): FieldValue | null {
  if (field.startsWith("formula:")) return null;
  if (liveFormulaRowNode(row, "mount")) return readField(row.id, field);

  const f = row.dto ? facetsFromDto(row.dto) : null;
  if (!f) return null;
  return fieldValueFromFacets(f, field, row.page);
}

export function fieldValueToFormulaValue(field: FieldId, value: FieldValue | null): FormulaValue {
  if (!value) return nullValue();
  if (field === "tags") {
    return {
      kind: "list",
      values: (value.items ?? (value.raw ?? value.text).split(/\s+/))
        .map((tag) => tag.trim())
        .filter(Boolean)
        .map(textValue),
    };
  }

  const raw = (value.raw ?? value.text).trim();
  if (field === "scheduled" || field === "deadline") {
    // Planning facets carry OG's day-name (and sometimes repeater) tail —
    // "2026-07-08 Wed" — which the strict date parser rejects; without this
    // the flagship `deadline < today()` comparison degrades to text.
    const iso = isoDatePrefix(raw);
    const date = iso ? parseDateValue(iso) : null;
    if (date) return date;
    return raw ? textValue(raw) : nullValue();
  }
  if (isPlainDecimalNumber(raw)) return numberValue(Number(raw));
  const date = parseDateValue(raw);
  if (date) return date;
  const lower = raw.toLowerCase();
  if (lower === "true") return booleanValue(true);
  if (lower === "false") return booleanValue(false);
  return textValue(value.raw ?? value.text);
}

function formulaAstResolver(formulas: ReadonlyMap<string, string>): (name: string) => Ast | null {
  return (name) => {
    const expr = formulas.get(name);
    if (expr == null) return null;
    const parsed = parseCached(expr);
    if (!parsed.ok) throw new Error(`Parse error at ${parsed.error.offset}: ${parsed.error.message}`);
    return parsed.ast;
  };
}

function evaluateAstForRow(
  row: FormulaEvalRow,
  ast: Ast,
  formulas: ReadonlyMap<string, string>,
  now: Date,
  lookupRows?: LookupSource,
  chain: readonly string[] = []
): FormulaValue {
  const astFor = formulaAstResolver(formulas);
  return evaluate(ast, {
    field: (name) => fieldValueToFormulaValue(fieldIdForName(name), readFormulaRowField(row, fieldIdForName(name))),
    formulaAst: astFor,
    now,
    lookupRows,
    childFields: () => childFieldsForRow(row),
    // The chain qualifies cycle entries by block, so a lookup into another block's
    // formula joins the same DAG instead of colliding names (§9.6).
    blockKey: row.id,
  }, chain);
}

export function evaluateFormulaForRow(
  row: FormulaEvalRow,
  formulaName: string,
  formulas: ReadonlyMap<string, string>,
  now: Date,
  lookupRows?: LookupSource,
  chain: readonly string[] = []
): FormulaValue {
  const astFor = formulaAstResolver(formulas);
  let ast: Ast | null;
  try {
    ast = astFor(formulaName);
  } catch (err) {
    return errorValue(`Formula ${formulaName} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!ast) return errorValue(`Unknown formula ${formulaName}`);

  return evaluateAstForRow(row, ast, formulas, now, lookupRows, chain);
}

/** A row's tags, for `lookup(tag, …)` matching. Reads the same `tags` field a formula
 *  sees, so `#tag`/`tag` and property vs inline tags are answered once. */
function rowTags(row: FormulaEvalRow): string[] {
  const value = readFormulaRowField(row, "tags");
  if (!value) return [];
  return (value.items ?? (value.raw ?? value.text).split(/\s+/)).map((tag) => tag.trim()).filter(Boolean);
}

/** A `lookup` source over a fixed set of rows: each candidate exposes its tags and any
 *  field, resolved through the same field readers a formula uses, so a lookup can never
 *  disagree with a column about a value. With `derived` supplied, a lookup may also read
 *  a matched row's **formula** field: the evaluation re-enters the evaluator carrying the
 *  caller's chain, so cross-block reads join the DAG and a pair of blocks whose formulas
 *  read each other is a visible cycle, not a hang (§9.6). */
export function rowsLookupSource(
  rows: readonly FormulaEvalRow[],
  derived?: { formulas: ReadonlyMap<string, string>; now: Date },
): LookupSource {
  const source: LookupSource = (_tag, chain) => rows.map((row): LookupRow => ({
    tags: () => rowTags(row),
    field: (name) => {
      // A lookup names a DERIVED field with the `formula:` prefix (the field-id spelling
      // a schema uses). It must be tested on the NAME: `fieldIdForName` turns anything it
      // does not recognise into `prop:…`, so the mapped id would read as a stored column.
      if (derived && name.startsWith("formula:")) {
        return derivedLookupField(row, name.slice("formula:".length), chain, derived, source);
      }
      const field = fieldIdForName(name);
      return fieldValueToFormulaValue(field, readFormulaRowField(row, field));
    },
  }));
  return source;
}

/** One matched row's derived field, named by the lookup. The chain entry is
 *  `blockId::name` — the same form `evalFormulaRef` pushes — so the repeat that closes a
 *  cycle across blocks is recognized wherever it happens. */
function derivedLookupField(
  row: FormulaEvalRow,
  name: string,
  chain: readonly string[],
  opts: { formulas: ReadonlyMap<string, string>; now: Date },
  source: LookupSource,
): FormulaValue {
  const key = `${row.id}::${name}`;
  if (chain.includes(key)) {
    const from = chain.indexOf(key);
    const label = (entry: string) => {
      const cut = entry.indexOf("::");
      if (cut < 0) return entry;
      const owner = entry.slice(0, cut);
      const bare = entry.slice(cut + 2);
      return owner === row.id ? bare : `${bare} (in ${owner})`;
    };
    return errorValue(`Formula cycle: ${[...chain.slice(from), key].map(label).join(" -> ")}`);
  }
  if (chain.length >= 128) return errorValue("Formula references are nested too deeply");
  let ast: Ast | null;
  try {
    ast = formulaAstResolver(opts.formulas)(name);
  } catch (err) {
    return errorValue(`Formula ${name} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!ast) return errorValue(`Unknown formula ${name}`);
  return evaluateAstForRow(row, ast, opts.formulas, opts.now, source, [...chain, key]);
}

/** One field reader per child block, for rollups (§8.4). A live row reads its children
 *  from the document store by id; a dto-only row (the static export, a windowed query
 *  row) reads the children the DTO carries, so a rollup never reads a different block
 *  than the row it belongs to. */
export function childFieldsForRow(row: FormulaEvalRow): readonly ((name: string) => FormulaValue)[] {
  const node = liveFormulaRowNode(row, "mount");
  if (node) {
    return node.children.map(
      (childId) => (name: string) => fieldValueToFormulaValue(fieldIdForName(name), readField(childId, fieldIdForName(name))),
    );
  }
  const children = row.dto?.children ?? [];
  return children.map((child) => {
    const facets = facetsFromDto(child);
    return (name: string) =>
      facets ? fieldValueToFormulaValue(fieldIdForName(name), fieldValueFromFacets(facets, fieldIdForName(name), row.page)) : nullValue();
  });
}

function observeFormulaRow(row: FormulaEvalRow): void {
  const node = liveFormulaRowNode(row, "mount");
  if (node) {
    // Track the same fine-grained raw dependency ordinary sheet cells read.
    void facetsOf(node.raw, formatForBlock(row.id));
  }
}

/** Every formula value for every row: O(rows x formulas). The ONE evaluator loop
 *  for the live tables/boards and the static export; `onEvaluate` counts cells. */
export function computeFormulaResults(
  rows: readonly FormulaEvalRow[],
  formulas: ReadonlyMap<string, string>,
  now: Date,
  onEvaluate?: () => void,
  lookupRows?: LookupSource
): { results: Map<string, FormulaValue>; evaluations: number } {
  const names = [...formulas.keys()];
  const results = new Map<string, FormulaValue>();
  if (!names.length) return { results, evaluations: 0 };
  let evaluations = 0;
  for (const row of rows) {
    observeFormulaRow(row);
    for (const name of names) {
      evaluations += 1;
      onEvaluate?.();
      results.set(formulaResultKey(row, name), evaluateFormulaForRow(row, name, formulas, now, lookupRows));
    }
  }
  return { results, evaluations };
}

export function createFormulaResultsMemo(opts: FormulaResultsOptions): Accessor<ReadonlyMap<string, FormulaValue>> {
  let warned = false;
  // mapArray owns one computation per current row and disposes removed rows.
  // The evaluator can read only this row, formula definitions and time (including
  // .relative()); formula references also resolve in this same row context.
  // Keep provenance/hydration dependencies inside each computation as well.
  const cells = mapArray(() => opts.formulas().size ? opts.rows() : [], row => createMemo(() => {
    changedAny([`block:${row.id}`, pageChangeKey(row.page)]);
    // `lookup` resolves against the table's own rows (§8.2), so a cell re-evaluates when
    // that set changes — and never against data it cannot see. The read is UNTRACKED: the
    // `mapArray` above already owns the row-set dependency, and subscribing every cell to
    // the rows accessor as well would re-evaluate EVERY row's cells on a one-row edit —
    // the exact cost this memo exists to avoid. `derived` lets a lookup read a matched
    // row's formula too, cycle-checked across the block edge (§9.6).
    return computeFormulaResults([row], opts.formulas(), opts.now?.() ?? appNow(), opts.onEvaluate, rowsLookupSource(untrack(() => opts.rows()), {
      formulas: opts.formulas(),
      now: opts.now?.() ?? appNow(),
    }));
  }));
  return createMemo(() => {
    const results = new Map<string, FormulaValue>();
    let evaluations = 0;
    for (const cell of cells()) {
      const row = cell();
      evaluations += row.evaluations;
      for (const [key, value] of row.results) results.set(key, value);
    }
    const threshold = opts.warnThreshold ?? DEFAULT_EVAL_WARN_THRESHOLD;
    if (evaluations > threshold && !warned) {
      warned = true;
      console.warn("SheetTable evaluated many formula cells in one render pass");
    }
    return results;
  });
}

/** The rows a `tine.filter` keeps, or the filter's error with every row kept.
 *  Cost O(rows x expression); the ONE filter answer for the live tables/boards
 *  and the static export. */
export function filterFormulaRows<T extends FormulaEvalRow>(
  rows: readonly T[],
  expr: string | null,
  formulas: ReadonlyMap<string, string>,
  now: Date,
  ownerId?: string,
  lookupRows?: LookupSource
): FormulaFilterState<T> {
  const source = expr?.trim() ?? "";
  if (!source) return { rows, error: null };

  const parsed = parseCached(source);
  if (!parsed.ok) {
    return {
      rows,
      error: `Filter parse error at ${parsed.error.offset}: ${parsed.error.message}`,
    };
  }

  const kept: T[] = [];
  for (const row of rows) {
    observeFormulaRow(row);
    const value = evaluateAstForRow(row, parsed.ast, formulas, now, lookupRows);
    if (value.kind === "boolean") {
      if (value.value) kept.push(row);
      continue;
    }
    const detail = value.kind === "error" ? value.message : `returned ${value.kind}`;
    return {
      rows,
      error: `Filter disabled${ownerId ? ` for ${ownerId}` : ""}: ${detail}`,
    };
  }

  return { rows: kept, error: null };
}

export function createFormulaFilterMemo<T extends FormulaEvalRow>(
  opts: FormulaFilterOptions<T>
): Accessor<FormulaFilterState<T>> {
  const source = createMemo(() => opts.filter()?.trim() ?? "");
  const filtered = mapArray(() => source() ? opts.rows() : [], row => createMemo(() => {
    changedAny([`block:${row.id}`, pageChangeKey(row.page)]);
    // The rows read is UNTRACKED for the same reason as the results memo above: the
    // `mapArray` owns that dependency, and a per-cell subscription would re-filter every
    // row on a one-row edit.
    return filterFormulaRows([row], source(), opts.formulas(), opts.now?.() ?? appNow(), opts.ownerId, rowsLookupSource(untrack(() => opts.rows()), {
      formulas: opts.formulas(),
      now: opts.now?.() ?? appNow(),
    }));
  }));
  return createMemo(() => {
    const rows = opts.rows();
    if (!source()) { filtered(); return { rows, error: null }; }
    const current = filtered();
    // Parse errors must still be reported when there are no rows.
    const empty = filterFormulaRows([], source(), opts.formulas(), opts.now?.() ?? appNow(), opts.ownerId);
    if (empty.error) return { rows, error: empty.error };
    const kept: T[] = [];
    for (const result of current) {
      const state = result();
      if (state.error) return { rows, error: state.error };
      kept.push(...state.rows);
    }
    return { rows: kept, error: null };
  });
}

export function formulaValueText(value: FormulaValue | null | undefined): string {
  if (!value || value.kind === "null") return "";
  switch (value.kind) {
    case "text":
      return value.value;
    case "number":
      return String(value.value);
    case "boolean":
      return value.value ? "true" : "false";
    case "date":
      return value.source;
    case "duration":
      return `${value.n}${value.unit}`;
    case "list":
      return value.values.map((item) => formulaValueText(item)).join(",");
    case "error":
      return value.message;
  }
}

export function formulaValueToFieldValue(value: FormulaValue | null | undefined): FieldValue | null {
  if (!value || value.kind === "null") return null;
  const text = formulaValueText(value);
  return { text, raw: text };
}
