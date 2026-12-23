import { For, Show, createSignal, type JSX } from "solid-js";
import { t } from "../i18n";
import { DialogActions } from "./DialogActions";
import { focusOnMount } from "../focusOnMount";
import { pushToast } from "../toasts";
import type { Slot } from "../calendar/drag";
import { QUICK_CREATE_KINDS, createCalendarBlock, type QuickCreateKind } from "../calendar/create";
import { dayPageTitle } from "../calendar/dates";

/** The quick-create popover (§6.4/§3.7): click an empty slot, say what it is, and the block
 *  is written to that day's journal page. It is anchored inside the panel rather than
 *  floating at the pointer — the panel is a narrow strip, and a popover that can be
 *  positioned off its edge is a popover a keyboard cannot reach.
 *
 *  It creates nothing until the form is submitted, and it never invents a property beyond
 *  the tag that names the kind and the `at::` that dates it (§6.9): an amount or a value is
 *  the user's to record. */
export function CalendarQuickCreate(props: {
  slot: Slot;
  /** Called once a block was written, so the panel can close this and let the calendar
   *  refresh from the store (it does not need a copy of the new block). */
  onCreated: () => void;
  onCancel: () => void;
}): JSX.Element {
  const [kind, setKind] = createSignal<QuickCreateKind>("task");
  const [title, setTitle] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy() || title().trim() === "") return;
    setBusy(true);
    try {
      const written = await createCalendarBlock(title(), kind(), props.slot);
      if (written) props.onCreated();
      else pushToast(t("calendar-create-failed"), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form class="calendar-create" role="dialog" aria-label={t("calendar-create-label")} onSubmit={submit}>
      <div class="calendar-create-where">{dayPageTitle(props.slot.day)}</div>
      <div class="calendar-create-kinds" role="radiogroup" aria-label={t("calendar-create-kind-label")}>
        <For each={QUICK_CREATE_KINDS}>
          {(option) => (
            <button
              type="button"
              class="calendar-create-kind"
              classList={{ "calendar-create-kind-active": kind() === option }}
              aria-pressed={kind() === option}
              data-calendar-create-kind={option}
              onClick={() => setKind(option)}
            >
              {t(`calendar-create-${option}`)}
            </button>
          )}
        </For>
      </div>
      <input
        class="calendar-create-title"
        type="text"
        value={title()}
        placeholder={t("calendar-create-title")}
        aria-label={t("calendar-create-title")}
        ref={(input) => focusOnMount(input)}
        onInput={(e) => setTitle(e.currentTarget.value)}
      />
      <DialogActions
        cancel={<button type="button" class="calendar-create-cancel" onClick={props.onCancel}>{t("calendar-create-cancel")}</button>}
        primary={
          <button type="submit" class="calendar-create-submit" disabled={busy() || title().trim() === ""}>
            {t("calendar-create-submit")}
          </button>
        }
      />
      <Show when={busy()}>
        <span class="calendar-create-busy">{t("calendar-create-working")}</span>
      </Show>
    </form>
  );
}
