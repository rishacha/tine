import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import type { Backend } from "../backend";
import type { FeatureState } from "../agent";
import { closeSettings, openSettings } from "../ui";
import { AgentSettings, type AgentSettingsHost } from "./AgentSettings";

// Mounting the whole Settings dialog touches graph-scoped backend commands that have
// no meaning in a DOM test, so they are stubbed. The agent's own reads go through its
// own IPC (never `backend()`), which simply fails without Tauri — the tab must still
// render its controls, which is exactly what the last test asserts.
const fake = vi.hoisted(() => ({
  getBackupKeep: vi.fn(async () => 12),
  listBackups: vi.fn(async () => []),
  setBackupKeep: vi.fn(),
  setAppBool: vi.fn(async () => undefined),
  getAppBool: vi.fn(async () => false),
  quickShareList: vi.fn(async () => {
    throw { kind: "disabled" };
  }),
}));

vi.mock("../backend", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../backend")>();
  return { ...actual, backend: () => fake as unknown as Backend, isTauri: () => false };
});

import { Settings } from "./Settings";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const LABEL = "OpenRouter API key";
const KEY = "sk-or-v1-0123456789abcdef";

/** A host that answers the way Rust does: the state, a mask, never the key. */
function fakeHost(initial: FeatureState) {
  let state = { ...initial };
  const saved: string[] = [];
  let cleared = 0;
  const host: AgentSettingsHost = {
    async featureState() {
      return { ...state };
    },
    async setKey(key) {
      saved.push(key);
      state = {
        ...state,
        hasKey: true,
        keySource: "store",
        backend: "os-vault",
        keyHint: "sk-o…cdef",
      };
      return { ...state };
    },
    async clearKey() {
      cleared += 1;
      state = { ...state, hasKey: false, keySource: undefined, keyHint: undefined };
      return { ...state };
    },
    async setEnabled(enabled) {
      state = { ...state, enabled };
      return { ...state };
    },
    async setModel(model) {
      state = { ...state, model };
      return { ...state };
    },
  };
  return { host, saved, cleared: () => cleared };
}

function mount(host: AgentSettingsHost) {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <AgentSettings host={host} />, root);
  return { root, dispose };
}

const keyField = (root: HTMLElement) =>
  root.querySelector<HTMLElement>(`[data-setting-label="${LABEL}"]`)!;
const keyInput = (root: HTMLElement) => keyField(root).querySelector<HTMLInputElement>("input")!;
const keyButtons = (root: HTMLElement) => [
  ...keyField(root).querySelectorAll<HTMLButtonElement>("button"),
];
const type = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

afterEach(() => {
  closeSettings();
  document.body.innerHTML = "";
});

describe("Settings → Agent: the OpenRouter key", () => {
  it("saves a pasted key and shows only a mask back", async () => {
    const rust = fakeHost({ enabled: true, hasKey: false, model: "openrouter/auto" });
    const { root, dispose } = mount(rust.host);
    await tick();
    expect(root.textContent).toContain("No key is saved yet");

    type(keyInput(root), KEY);
    keyButtons(root)[0].click();
    await tick();

    expect(rust.saved).toEqual([KEY]);
    // What the user reads back is a hint and where the key lives — never the key.
    expect(root.textContent).toContain("sk-o…cdef");
    expect(root.textContent).toContain("credential store");
    expect(root.textContent).not.toContain(KEY);
    dispose();
  });

  it("does not trouble Rust with an empty key, and says what to do", async () => {
    const rust = fakeHost({ enabled: true, hasKey: false, model: "openrouter/auto" });
    const { root, dispose } = mount(rust.host);
    await tick();

    type(keyInput(root), "   ");
    keyButtons(root)[0].click();
    await tick();

    expect(rust.saved).toEqual([]);
    expect(root.textContent).toContain("Paste a key first");
    dispose();
  });

  it("offers to remove a stored key, and not one that came from the environment", async () => {
    const stored = fakeHost({
      enabled: true,
      hasKey: true,
      model: "openrouter/auto",
      keySource: "store",
      backend: "os-vault",
      keyHint: "sk-o…cdef",
    });
    const first = mount(stored.host);
    await tick();
    // A stored key is Tine's to remove.
    expect(keyButtons(first.root)[1].disabled).toBe(false);
    keyButtons(first.root)[1].click();
    await tick();
    expect(stored.cleared()).toBe(1);
    expect(first.root.textContent).toContain("No key is saved yet");
    first.dispose();

    const fromEnvironment = fakeHost({
      enabled: true,
      hasKey: true,
      model: "openrouter/auto",
      keySource: "environment",
      keyHint: "sk-o…cdef",
    });
    const second = mount(fromEnvironment.host);
    await tick();
    // An environment key is not Tine's to remove, so the button is inert.
    expect(keyButtons(second.root)[1].disabled).toBe(true);
    expect(second.root.textContent).toContain("TINE_OPENROUTER_KEY");
    second.dispose();
  });

  it("reports a key it cannot read instead of claiming none is saved", async () => {
    const rust = fakeHost({
      enabled: true,
      hasKey: false,
      model: "openrouter/auto",
      keyError: "the credential store is locked",
    });
    const { root, dispose } = mount(rust.host);
    await tick();

    expect(root.textContent).toContain("cannot read the saved key");
    expect(root.textContent).toContain("the credential store is locked");
    dispose();
  });

  it("turns the flag on through the host", async () => {
    const rust = fakeHost({ enabled: false, hasKey: false, model: "openrouter/auto" });
    const { root, dispose } = mount(rust.host);
    await tick();

    const toggle = root.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    toggle.click();
    await tick();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    dispose();
  });
});

describe("Settings → Agent: the tab's own shape", () => {
  it("is opened by its tab id and shows the flag, the key and the model", async () => {
    const rust = fakeHost({ enabled: false, hasKey: false, model: "openrouter/auto" });
    const { root, dispose } = mount(rust.host);

    openSettings("agent");
    await tick();

    // The tab id resolves (SettingsTabId), and every control the tab promises is
    // there: the flag, the key field and the model.
    expect(rust.host.featureState).toBeTypeOf("function");
    expect(keyField(root)).not.toBeNull();
    expect(root.textContent).toContain("Enable the agent");
    expect(root.textContent).toContain("Model");
    dispose();
  });

  it("is reachable from the Settings dialog itself", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const dispose = render(() => <Settings />, root);
    openSettings("agent");
    await tick();
    // The dialog's own platform probe settles a turn later.
    await tick();

    // The path a user takes — Settings, the Agent tab — reaches the key field.
    expect(
      root.querySelector(`[data-setting-label="${LABEL}"]`),
      "Settings must offer the Agent tab with the key field in it",
    ).not.toBeNull();
    expect(root.textContent).toContain("Enable the agent");
    dispose();
  });
});
