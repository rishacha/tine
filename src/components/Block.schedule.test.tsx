import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { initParser } from "../render/parse";
import { resetStore } from "../document";
import { type FeedPage, type Node as StoreNode } from "../document/model";
import { setDoc } from "../document/model";
import { closeDatePicker, datePicker } from "../ui";
import { localCalendarDate, localDayKey } from "../journal";
import { dayPageTitle } from "../calendar/dates";
import { journalFace, journalRevealBlock, setJournalFace, setJournalRevealBlock } from "../calendar/journalView";
import { Block } from "./Block";

// The jump-to-day path calls the router; mock only openPage so the click is observable without
// a mounted pane layout.
const { openPage } = vi.hoisted(() => ({ openPage: vi.fn() }));
vi.mock("../router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../router")>()),
  openPage,
}));

beforeAll(async () => {
  await initParser();
});

afterEach(() => {
  closeDatePicker();
  resetStore();
  document.body.innerHTML = "";
  setJournalFace("outline");
  setJournalRevealBlock(null);
  openPage.mockClear();
});

describe("scheduled date chrome", () => {
  it("stays clickable when the block has body text after the planning line (#75)", () => {
    const id = "scheduled-with-body";
    const page: FeedPage = {
      name: "Schedule",
      kind: "page",
      title: "Schedule",
      preBlock: null,
      roots: [id],
      format: "md",
      readOnly: false,
      guide: false,
    };
    const node: StoreNode = {
      id,
      raw: "Task\nSCHEDULED: <2026-07-13 Mon>\nnotes after the schedule",
      collapsed: false,
      parent: null,
      page: page.name,
      children: [],
    };
    setDoc({ byId: { [id]: node }, pages: [page], feed: [], loaded: true });

    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <Block id={id} />, host);
    try {
      const chip = host.querySelector<HTMLElement>(".date-chip.scheduled");
      expect(chip?.textContent).toContain("2026-07-13 Mon");
      const pencil = host.querySelector<HTMLElement>(".date-chip.scheduled .date-chip-edit")!;
      pencil?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      pencil?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      pencil?.click();
      expect(datePicker()).toMatchObject({ blockId: id, which: "scheduled" });
    } finally {
      dispose();
    }
  });
});

describe("scheduled/deadline jump to the day's calendar (ADR 0091)", () => {
  function mountBlock(id: string, raw: string): { host: HTMLElement; dispose: () => void } {
    const page: FeedPage = {
      name: "Jump", kind: "page", title: "Jump", preBlock: null, roots: [id],
      format: "md", readOnly: false, guide: false,
    };
    const node: StoreNode = { id, raw, collapsed: false, parent: null, page: page.name, children: [] };
    setDoc({ byId: { [id]: node }, pages: [page], feed: [], loaded: true });
    const host = document.createElement("div");
    document.body.appendChild(host);
    return { host, dispose: render(() => <Block id={id} />, host) };
  }

  it("opens that day's Day-view calendar and reveals the block when the DEADLINE date is clicked", () => {
    const id = "jump-deadline";
    const { host, dispose } = mountBlock(id, "Task\nDEADLINE: <2026-07-13 Mon>");
    try {
      host.querySelector<HTMLElement>(".date-chip.deadline .date-chip-open")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(journalFace()).toBe("day");
      expect(journalRevealBlock()).toBe(id);
      expect(openPage).toHaveBeenCalledWith(dayPageTitle(localDayKey(localCalendarDate(2026, 6, 13)!)), "journal");
      // The date click did NOT also open the editor; the pencil does that.
      expect(datePicker()).toBeNull();
      host.querySelector<HTMLElement>(".date-chip.deadline .date-chip-edit")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(datePicker()).toMatchObject({ blockId: id, which: "deadline" });
    } finally {
      dispose();
    }
  });

  it("opens the day from the SCHEDULED date too", () => {
    const id = "jump-scheduled";
    const { host, dispose } = mountBlock(id, "Task\nSCHEDULED: <2026-07-13 Mon 09:30>");
    try {
      host.querySelector<HTMLElement>(".date-chip.scheduled .date-chip-open")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(journalFace()).toBe("day");
      expect(journalRevealBlock()).toBe(id);
      expect(datePicker()).toBeNull();
    } finally {
      dispose();
    }
  });
});
