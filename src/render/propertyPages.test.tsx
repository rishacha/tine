// A property page (Logseq's `property-cp`, gated by `:property-pages/enabled?`) is a place an
// author navigates to, and a date value names a day worth following. Tine's OWN record keys
// (ADR 0088's `at::`) are neither: nobody types them and nobody follows them, so they render as
// plain text — in the property rows and in a table cell — while every property an author writes
// keeps its page and the day link its value names.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { JSX } from "solid-js";
import { render } from "solid-js/web";
import { initParser } from "./parse";
import { PropertyRows } from "./PropertyRows";
import { FieldValueView } from "../components/SheetFieldValue";

beforeAll(initParser);
afterEach(() => { document.body.innerHTML = ""; });

function mount(view: () => JSX.Element) {
  const root = document.createElement("div");
  document.body.append(root);
  return { root, dispose: render(view, root) };
}

describe("record keys are not property pages (ADR 0088)", () => {
  it("keeps `at` out of the block's rows entirely, while an authored property keeps its page and day link", () => {
    const { root, dispose } = mount(() => (
      <PropertyRows entries={[["at", "2026-12-25 16:00"], ["due", "2026-12-25"]]} format="md" />
    ));
    const rows = [...root.querySelectorAll<HTMLElement>(".block-property")];
    // The record stamp is metadata: it lives in the properties zone, never as a grey line here —
    // so its presence can never depend on whether the block was just created or already edited.
    expect(rows.some((row) => row.textContent?.startsWith("at"))).toBe(false);
    const due = rows.find((row) => row.textContent?.startsWith("due"))!;
    expect(due.textContent).toContain("2026-12-25");
    expect(due.querySelector(".block-property-key .page-ref")).not.toBeNull();
    expect(due.querySelector(".date-chip .page-ref")).not.toBeNull();
    dispose();
  });

  it("shows an `at` table cell as its stamp, with no link to the day it names", () => {
    const { root, dispose } = mount(() => (
      <FieldValueView
        field="prop:at"
        fieldType="datetime"
        value={{ text: "2026-12-25 16:00", raw: "2026-12-25 16:00" }}
        page="Expense"
      />
    ));
    const chip = root.querySelector(".date-chip")!;
    expect(chip.textContent).toContain("2026-12-25 16:00");
    expect(chip.querySelector(".page-ref")).toBeNull();
    dispose();
  });
});
