import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AGENT_DEFAULT_MODEL, AGENT_ENABLED_KEY, AGENT_MODEL_KEY } from "./settings";

// The webview's copy of Rust's names, read back out of the Rust source: a rename on
// one side alone would silently orphan a user's flag, their model choice, or a
// shipped secret envelope (the same cross-language check `src/copyImage.test.ts`
// makes for its raw-body path).
const rust = readFileSync("src-tauri/src/agent/mod.rs", "utf8");
const secrets = readFileSync("src-tauri/src/agent/secrets.rs", "utf8");

describe("the agent's settings and secret names are the same on both sides", () => {
  it("matches the Rust settings constants", () => {
    expect(rust).toContain(`pub(crate) const ENABLED_KEY: &str = "${AGENT_ENABLED_KEY}";`);
    expect(rust).toContain(`pub(crate) const MODEL_KEY: &str = "${AGENT_MODEL_KEY}";`);
    expect(rust).toContain(`pub(crate) const DEFAULT_MODEL: &str = "${AGENT_DEFAULT_MODEL}";`);
  });

  it("names the secret the way the store does, because sync keys envelopes by name", () => {
    expect(secrets).toContain(
      'pub(crate) const OPENROUTER_KEY: &str = "openrouter_api_key";',
    );
  });
});
