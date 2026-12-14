import { Show, createSignal, onCleanup, type JSX } from "solid-js";
import { msg, t, type MessageId } from "../i18n";
import { pushToast } from "../toasts";
import { dbg } from "../debug";
import { AgentHost, sharedAgentHost, type FeatureState } from "../agent";
import { Field, Toggle } from "./settingsField";

/** What this tab needs from the agent. `AgentHost` satisfies it structurally, and a
 *  test can fake it without a worker, Tauri or a keychain. */
export interface AgentSettingsHost {
  featureState(): Promise<FeatureState>;
  setEnabled(enabled: boolean): Promise<FeatureState>;
  setModel(model: string): Promise<FeatureState>;
  setKey(key: string): Promise<FeatureState>;
  clearKey(): Promise<FeatureState>;
}

/** One host per window, shared with the panel: a host owns the IPC event listeners,
 *  so one per render would leak them. Reading and writing settings never starts the
 *  worker (only `start()` does), so holding one costs nothing until a task runs. */
function settingsHost(): AgentHost {
  return sharedAgentHost();
}

/** Settings → Agent (ADR 0081): the flag, the OpenRouter key and the model.
 *
 *  The key is write-only here: Rust stores it in the operating system's credential
 *  store (or an owner-only file where no vault exists) and answers with a mask, so
 *  the webview never holds the secret (`.plans/agent/04-security.md`). */
export function AgentSettings(props: { host?: AgentSettingsHost } = {}): JSX.Element {
  const host = () => props.host ?? settingsHost();
  const [state, setState] = createSignal<FeatureState | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [draft, setDraft] = createSignal("");
  const [modelDraft, setModelDraft] = createSignal<string | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  // Read once, when the tab mounts. Every write below answers with the fresh state,
  // so nothing here polls.
  void (async () => {
    try {
      const loaded = await host().featureState();
      if (!disposed) setState(loaded);
    } catch (error) {
      dbg(`agent settings could not read its state: ${String(error)}`);
      if (!disposed) setFailure(String(error));
    }
  })();

  /** Run one write, then render what Rust reports.
   *  One path for every control, so a failure reads the same wherever it happens —
   *  and the reason is shown inline, never as a toast, because the reason is English
   *  prose from Rust (localizing those strings lands with the panel).
   *
   *  `savedId` is a message *id*, resolved here rather than a `Msg` passed in: a toast
   *  whose text arrived as an opaque value cannot be checked against the catalog
   *  (src/i18n/literals.test.ts). */
  const apply = async (write: () => Promise<FeatureState>, savedId?: MessageId) => {
    setBusy(true);
    setFailure(null);
    try {
      const next = await write();
      if (disposed) return;
      setState(next);
      if (savedId) pushToast(msg(savedId), "success");
    } catch (error) {
      if (disposed) return;
      setFailure(error instanceof Error ? error.message : String(error));
      pushToast(
        msg("preference-writes-could-not-save", { label: t("agent-key-label") }),
        "error",
      );
      dbg(`agent settings write failed: ${String(error)}`);
    } finally {
      if (!disposed) setBusy(false);
    }
  };

  const saveKey = async () => {
    const key = draft().trim();
    if (!key) {
      // Rust refuses an empty key too; this saves a round trip and a toast.
      setFailure(t("agent-key-empty"));
      return;
    }
    await apply(() => host().setKey(key), "agent-key-saved");
    if (!disposed) setDraft("");
  };

  const removeKey = () => apply(() => host().clearKey(), "agent-key-removed");

  const toggleEnabled = async () => {
    const current = state();
    if (current) await apply(() => host().setEnabled(!current.enabled));
  };

  const commitModel = async () => {
    const value = modelDraft();
    if (value === null) return;
    setModelDraft(null);
    if (value.trim() === state()?.model) return;
    await apply(() => host().setModel(value), "agent-model-saved");
  };

  /** The key's status as one line: saved (and where), missing, or unreadable. */
  const status = () => {
    const current = state();
    if (!current) return null;
    if (current.keyError) {
      return { warn: true, text: t("agent-key-unreadable", { reason: current.keyError }) };
    }
    if (!current.hasKey) return { warn: true, text: t("agent-key-missing") };
    const hint = current.keyHint ?? "";
    const fromEnvironment = current.keySource === "environment";
    const saved = fromEnvironment
      ? t("agent-key-set-environment", { hint })
      : t("agent-key-set-store", { hint });
    const kept = fromEnvironment
      ? null
      : current.backend === "os-vault"
        ? t("agent-key-kept-vault")
        : current.backend === "app-data-file"
          ? t("agent-key-kept-file")
          : null;
    // Two whole sentences; the join is a space, so a translation needs no glue of
    // its own.
    return { warn: false, text: kept ? `${saved} ${kept}` : saved };
  };

  // A stored key is removable; a key from the environment is not Tine's to remove.
  // `keySource === "store"` means a stored key exists *and* is the one in use (the
  // store wins over the environment), which is exactly when the button does anything.
  const removable = () => state()?.keySource === "store";

  return (
    <>
      <div class="settings-hint settings-field-hint">{t("agent-intro")}</div>
      <Field label={t("agent-enable-label")} hint={t("agent-enable-hint")}>
        <Toggle
          on={state()?.enabled ?? false}
          disabled={!state() || busy()}
          onClick={() => void toggleEnabled()}
        />
      </Field>
      <Field label={t("agent-key-label")} hint={t("agent-key-hint")}>
        <input
          class="settings-input"
          type="password"
          autocomplete="off"
          spellcheck={false}
          aria-label={t("agent-key-label")}
          placeholder={t("agent-key-placeholder")}
          value={draft()}
          disabled={busy()}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void saveKey();
          }}
        />
        <button
          class="settings-btn"
          type="button"
          disabled={busy()}
          onClick={() => void saveKey()}
        >
          {t("agent-key-save")}
        </button>
        <button
          class="settings-btn danger"
          type="button"
          disabled={busy() || !removable()}
          onClick={() => void removeKey()}
        >
          {t("agent-key-clear")}
        </button>
      </Field>
      <Show when={status()}>
        {(line) => <div class="settings-hint settings-field-hint">{line().text}</div>}
      </Show>
      <Show when={failure()}>
        {(message) => <div class="settings-hint settings-field-hint">{message()}</div>}
      </Show>
      <Field label={t("agent-model-label")} hint={t("agent-model-hint")}>
        <input
          class="settings-input"
          aria-label={t("agent-model-label")}
          value={modelDraft() ?? state()?.model ?? ""}
          disabled={busy()}
          onInput={(event) => setModelDraft(event.currentTarget.value)}
          onChange={() => void commitModel()}
          onBlur={() => void commitModel()}
        />
      </Field>
    </>
  );
}
