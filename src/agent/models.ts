// The model catalogue, as the picker and the context meter see it.
//
// Rust fetches and trims it (`src-tauri/src/agent/models.rs`); this is the webview's
// copy of the shape, plus the two lookups the UI does with it. Prices are USD per
// **token**, exactly as the provider reports them — the display converts to a
// per-million figure, which is how models are actually compared.

/** One model, as `agent_models_catalog` answers. */
export interface ModelChoice {
  id: string;
  name: string;
  /** The context window, when the provider reported one. */
  contextLength?: number;
  promptPrice?: number;
  completionPrice?: number;
  /** Accepts image input. */
  vision: boolean;
  /** Accepts tool definitions. */
  tools: boolean;
}

/** How many rows the picker shows for a search. The catalogue runs to hundreds of
 *  entries, and a list nobody scrolls to the end of is worse than a filtered one. */
export const MAX_PICKER_RESULTS = 60;

/** The choice for a model id, when the catalogue knows it. */
export function findModel(models: readonly ModelChoice[], id: string): ModelChoice | undefined {
  return models.find((model) => model.id === id);
}

/**
 * The list to show when the catalogue cannot be read.
 *
 * The model in use is the one entry that must always be selectable — otherwise a
 * failure to fetch the list would leave the picker with nothing to click and no way
 * to see what the conversation is even using. Everything else can be typed.
 */
export function currentChoice(current: string, models: readonly ModelChoice[] = []): ModelChoice[] {
  const known = findModel(models, current);
  if (known) return [known];
  return [{ id: current, name: current, vision: false, tools: false }];
}

/** The models matching a search, in catalogue order. An empty search matches all. */
export function searchModels(
  models: readonly ModelChoice[],
  query: string,
  limit: number = MAX_PICKER_RESULTS,
): ModelChoice[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return models.slice(0, limit);
  return models
    .filter(
      (model) =>
        model.id.toLowerCase().includes(needle) || model.name.toLowerCase().includes(needle),
    )
    .slice(0, limit);
}

/** A price as a plain decimal string, in USD per million tokens: the unit people
 *  compare. `null` when the provider did not price the model. The currency symbol
 *  belongs to the catalog message, not here, so a translation can place it. */
export function pricePerMillion(perToken: number | undefined): string | null {
  if (perToken === undefined) return null;
  if (perToken <= 0) return "0";
  const perMillion = perToken * 1_000_000;
  return perMillion >= 10 ? perMillion.toFixed(0) : perMillion.toFixed(2);
}

/** A context window as a short label ("200k", "1M"). */
export function contextLabel(contextLength: number | null | undefined): string | null {
  if (!contextLength) return null;
  if (contextLength >= 1_000_000) return `${Math.round(contextLength / 100_000) / 10}M`;
  return `${Math.round(contextLength / 1000)}k`;
}

/** Tokens as a short label ("1.2k", "34k", "512"). */
export function tokenLabel(tokens: number): string {
  if (tokens < 1000) return String(tokens);
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(tokens < 10_000 ? 1 : 0)}k`;
  return `${(tokens / 1_000_000).toFixed(1)}M`;
}

/** USD as a short label ("$0.0034", "$1.20"). The cost of a task is small enough
 *  that rounding to cents would show every run as free. */
export function costLabel(cost: number): string {
  if (cost <= 0) return "$0";
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(2)}`;
}
