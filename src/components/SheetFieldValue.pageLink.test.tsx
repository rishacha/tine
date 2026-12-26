// A tag page's table is a VIEW of blocks whose home is elsewhere (§2.4, ADR 0087), so
// its `page` column links the row to that home — the way the record's tag chip links
// back to the tag page.
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { FieldValueView } from "./SheetFieldValue";

const { openPage } = vi.hoisted(() => ({ openPage: vi.fn() }));
// A partial mock: the renderer graph behind `InlineText` reaches other router exports.
vi.mock("../router", async (importOriginal) => ({ ...(await importOriginal<typeof import("../router")>()), openPage }));

beforeAll(() => initParser());
// The router mock is module-wide, so each test starts from a clean call record.
beforeEach(() => openPage.mockClear());

it("links a date/datetime property chip to that day's journal", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <FieldValueView
      field="prop:due"
      fieldType="datetime"
      value={{ text: "2026-12-15 07:40:05", raw: "2026-12-15 07:40:05" }}
      page="Expense"
    />
  ), root);
  const chip = root.querySelector<HTMLElement>(".date-chip")!;
  expect(chip.classList.contains("sheet-time-chip-link")).toBe(true);
  // The chip holds a real page reference to the day, showing the stored timestamp.
  const link = chip.querySelector<HTMLAnchorElement>("a.page-ref")!;
  expect(link.textContent).toBe("2026-12-15 07:40:05");
  link.click();
  expect(openPage).toHaveBeenCalledWith("Dec 15th, 2026", expect.anything());
  dispose();
  document.body.innerHTML = "";
});

it("leaves a planning chip on its own control (OG's token, not the record's field)", () => {
  const control = vi.fn();
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <FieldValueView field="scheduled" value={{ text: "2026-12-15", raw: "2026-12-15" }} page="Expense" onControlClick={control} />
  ), root);
  const chip = root.querySelector<HTMLElement>(".date-chip")!;
  expect(chip.classList.contains("sheet-time-chip-link")).toBe(false);
  chip.click();
  expect(control).toHaveBeenCalled();
  expect(openPage).not.toHaveBeenCalled();
  dispose();
  document.body.innerHTML = "";
});

it("links the page cell to the row's home page", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => (
    <FieldValueView field="page" value={{ text: "Dec 15th, 2026", raw: "Dec 15th, 2026" }} page="Expense" />
  ), root);
  const link = root.querySelector<HTMLElement>(".sheet-page-link")!;
  expect(link.textContent).toBe("Dec 15th, 2026");
  link.click();
  expect(openPage).toHaveBeenCalledWith("Dec 15th, 2026", expect.anything());
  dispose();
  document.body.innerHTML = "";
});
