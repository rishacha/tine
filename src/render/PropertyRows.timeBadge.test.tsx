// A block's OWN property row, ADR 0088: a whole ISO date/time value reads as a TIME — a
// badge that LINKS to its day — with a pencil beside it that opens the calendar-and-clock
// picker. No schema is needed: the value itself is the type (Logseq's model). The key here is
// an AUTHORED one (`due`): Tine's own record keys (ADR 0088's `at::`) are metadata and never a
// row (render/recordKeys, PropertyRows) — they live in the properties zone.
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "./parse";
import { PropertyRows } from "./PropertyRows";
import { DatePicker } from "../components/DatePicker";
import { loadSingle } from "../document/workingSet";
import { resetStore } from "../document";
import { closeDatePicker } from "../ui";
import { clearTransientLayersForTest } from "../transientLayers";

const { openPage } = vi.hoisted(() => ({ openPage: vi.fn() }));
// A partial mock: the renderer graph reaches other router exports.
vi.mock("../router", async (importOriginal) => ({ ...(await importOriginal<typeof import("../router")>()), openPage }));

beforeAll(() => initParser());
beforeEach(() => openPage.mockClear());

it("shows a time as a badge that links to its day, with the picker beside it", async () => {
  loadSingle({
    name: "Journal", kind: "page", title: "Journal", format: "md", pre_block: null,
    // The DTO ships the parsed facets, and the picker seeds its draft from the block's
    // value through them — so the fixture must carry both.
    blocks: [{ id: "rec", raw: "Train ticket #Expense\ndue:: 2026-12-15 07:40:05", collapsed: false, children: [], properties: [["due", "2026-12-15 07:40:05"]] }],
  });
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <>
      <PropertyRows entries={[["due", "2026-12-15 07:40:05"]]} format="md" blockId="rec" onEditValue={() => {}} />
      <DatePicker />
    </>
  ), root);
  try {
    const badge = root.querySelector<HTMLElement>(".time-badge")!;
    expect(badge.dataset.hasTime).toBe("true");
    // The badge IS a LINKED REFERENCE: the app's own page link — named for the day, showing
    // the stored timestamp through its alias.
    const link = badge.querySelector<HTMLAnchorElement>("a.page-ref")!;
    expect(link.textContent).toBe("2026-12-15 07:40:05");
    expect(link.getAttribute("data-ref")).toBeTruthy();
    link.click();
    expect(openPage).toHaveBeenCalledWith("Dec 15th, 2026", expect.anything());
    // The pencil is the typed editor: the picker, seeded from the value, seconds included.
    root.querySelector<HTMLButtonElement>(".property-time-edit")!.click();
    await Promise.resolve();
    const picker = document.body.querySelector(".date-picker")!;
    expect(picker).not.toBeNull();
    expect(picker.querySelector<HTMLInputElement>(".dp-time-input")?.value).toBe("07:40:05");
  } finally {
    dispose();
    closeDatePicker();
    clearTransientLayersForTest();
    resetStore();
    document.body.innerHTML = "";
  }
});

it("gives a read-only projection the badge but no editor pencil", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <PropertyRows entries={[["due", "2026-12-15 07:40:05"]]} format="md" />, root);
  // A link is content — an embed, a search preview and the published export keep it; the
  // PENCIL is an editor, and only a writable row (an `onEditValue`) gets one.
  expect(root.querySelector(".time-badge a.page-ref")).not.toBeNull();
  expect(root.querySelector(".property-time-edit")).toBeNull();
  dispose();
  document.body.innerHTML = "";
});
