// A `datetime` record property's picker edits the date AND the clock time, seconds
// included: the value lands as `YYYY-MM-DD HH:MM:SS` (`.plans/lifeos.md` §2.1).
import { afterEach, beforeAll, expect, it } from "vitest";
import { render } from "solid-js/web";
import { DatePicker } from "./DatePicker";
import { initParser } from "../render/parse";
import { loadSingle } from "../document/workingSet";
import { blockProperty, resetStore } from "../document";
import { closeDatePicker, openDatePicker } from "../ui";
import { clearTransientLayersForTest } from "../transientLayers";

beforeAll(() => initParser());
afterEach(() => {
  closeDatePicker();
  resetStore();
  clearTransientLayersForTest();
  document.body.innerHTML = "";
});

async function openPickerOnRecord(raw = "Train ticket #Expense", fields: [string, string][] = []): Promise<void> {
  loadSingle({
    name: "Expense", kind: "page", title: "Expense", format: "md",
    pre_block: "tine.fields:: at=datetime;amount=number",
    // A DTO seeds the store's facet cache from what the backend parsed, so the stored
    // `at` must be in the facets as well as in the raw text.
    blocks: [{ id: "rec", raw, collapsed: false, children: [], tags: ["Expense"], ...(fields.length ? { properties: fields } : {}) }],
  });
  openDatePicker("rec", { field: "prop:at", fieldType: "datetime" }, 8, 8);
  const root = document.createElement("div");
  document.body.append(root);
  render(() => <DatePicker />, root);
  await Promise.resolve();
}

const timeInput = () => document.querySelector<HTMLInputElement>(".dp-time-input")!;
const addTime = () => document.querySelector<HTMLButtonElement>(".dp-addtime")!.click();
const pickDay = (day: number) => document.querySelector<HTMLButtonElement>(`[data-day="${day}"]`)!.click();

it("writes the date with the clock time and seconds for a datetime property", async () => {
  await openPickerOnRecord();
  addTime(); // seeds the current time, seconds included
  const input = timeInput();
  expect(input.getAttribute("placeholder")).toBe("HH:mm:ss");
  expect(input.value).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  input.value = "07:40:05";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  pickDay(15);
  await Promise.resolve();
  expect(blockProperty("rec", "at")).toMatch(/^\d{4}-\d{2}-15 07:40:05$/);
});

it("keeps a stored timestamp's seconds when another day is picked", async () => {
  await openPickerOnRecord("Train ticket #Expense\nat:: 2026-12-14 13:15:30", [["at", "2026-12-14 13:15:30"]]);
  expect(timeInput().value).toBe("13:15:30");
  pickDay(16);
  await Promise.resolve();
  expect(blockProperty("rec", "at")).toMatch(/^\d{4}-\d{2}-16 13:15:30$/);
});
