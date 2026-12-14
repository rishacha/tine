import { For, Show, createSignal, type JSX } from "solid-js";
import { t } from "../i18n";
import { contextLabel, pricePerMillion, searchModels, type ModelChoice } from "../agent";

/**
 * The model picker: a button that opens a searchable list of the live OpenRouter
 * catalogue.
 *
 * Two details make it usable rather than merely present. The search box doubles as a
 * free-text entry — if what you typed is not an id the catalogue knows, the first row
 * offers to use it anyway, so a model OpenRouter added this morning is selectable
 * before the cached list refreshes. And when the catalogue could not be read at all,
 * the current model is still listed and the typed-id row is still there: the picker
 * degrades to what it can do instead of becoming an empty box.
 */
export function AgentModelPicker(props: {
  current: string;
  models: readonly ModelChoice[];
  /** The catalogue could not be read: show the note, keep the fallbacks. */
  failed: boolean;
  disabled?: boolean;
  onChoose: (choice: ModelChoice) => void;
}): JSX.Element {
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  let search: HTMLInputElement | undefined;

  const rows = () => searchModels(props.models, query());

  /** What the user typed, when it is not a model the catalogue already lists. */
  const typedId = (): string => {
    const value = query().trim();
    if (!value || props.models.some((model) => model.id === value)) return "";
    return value;
  };

  const choose = (choice: ModelChoice) => {
    props.onChoose(choice);
    setOpen(false);
    setQuery("");
  };

  const meta = (model: ModelChoice): string[] => {
    const parts: string[] = [];
    const context = contextLabel(model.contextLength);
    if (context) parts.push(t("agent-model-context", { size: context }));
    const price = pricePerMillion(model.promptPrice);
    if (price !== null) parts.push(t("agent-model-price", { price }));
    return parts;
  };

  return (
    <div class="agent-model">
      <button
        class="agent-model-button"
        type="button"
        data-agent-model
        title={t("agent-model-label")}
        aria-label={t("agent-model-label")}
        aria-haspopup="listbox"
        aria-expanded={open()}
        disabled={props.disabled}
        onClick={() => {
          setOpen((value) => !value);
          queueMicrotask(() => search?.focus());
        }}
      >
        {props.current}
      </button>
      <Show when={open()}>
        <div
          class="agent-model-menu"
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
          }}
        >
          <input
            ref={search}
            class="agent-model-search"
            type="text"
            data-agent-model-search
            spellcheck={false}
            placeholder={t("agent-model-search")}
            aria-label={t("agent-model-search")}
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
          <Show when={props.failed}>
            <div class="agent-model-note">{t("agent-model-list-unavailable")}</div>
          </Show>
          <div class="agent-model-list" role="listbox" aria-label={t("agent-model-label")}>
            <Show when={typedId()}>
              {(id) => (
                <button
                  type="button"
                  class="agent-model-option agent-model-option-typed"
                  data-agent-model-option={id()}
                  role="option"
                  aria-selected="false"
                  onClick={() => choose({ id: id(), name: id(), vision: false, tools: false })}
                >
                  <span class="agent-model-option-name">
                    {t("agent-model-use-id", { id: id() })}
                  </span>
                </button>
              )}
            </Show>
            <For each={rows()}>
              {(model) => (
                <button
                  type="button"
                  class="agent-model-option"
                  classList={{ active: model.id === props.current }}
                  data-agent-model-option={model.id}
                  role="option"
                  aria-selected={model.id === props.current}
                  onClick={() => choose(model)}
                >
                  <span class="agent-model-option-name">{model.name}</span>
                  <span class="agent-model-option-id">{model.id}</span>
                  <Show when={meta(model).length > 0}>
                    <span class="agent-model-option-meta">{meta(model).join(" · ")}</span>
                  </Show>
                </button>
              )}
            </For>
            <Show when={!props.failed && rows().length === 0 && !typedId()}>
              <div class="agent-model-note">{t("agent-model-none")}</div>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}
