// Quick-create (phase 3.7): what the block says, and that an empty title creates nothing.
// The write itself goes through the document layer's own capture writer (covered by the
// store's capture tests), so what is worth pinning here is the SHAPE of what gets written.
import { describe, expect, it } from "vitest";
import { QUICK_CREATE_KINDS, cleanTitle, quickCreateMarkdown, slotBlockMarkdown } from "./create";
import { dayKeyOfIso, type DayKey } from "./dates";

const day = (iso: string): DayKey => dayKeyOfIso(iso)!;

describe("quick-create (phase 3.7)", () => {
  it("offers the plan's kinds", () => {
    expect(QUICK_CREATE_KINDS).toEqual(["task", "event", "expense", "workout", "metric"]);
  });

  it("writes the outline bullet, the kind's tag and the record's own timestamp", () => {
    expect(quickCreateMarkdown("Standup", "task", day("2026-12-14"), 570)).toBe("- TODO Standup\n  at:: 2026-12-14 09:30\n");
    expect(quickCreateMarkdown("Alex's birthday", "event", day("2027-03-02"), null)).toBe("- Alex's birthday #Event\n  at:: 2027-03-02\n");
    expect(quickCreateMarkdown("Lunch", "expense", day("2026-12-14"), null)).toBe("- Lunch #Expense\n  at:: 2026-12-14\n");
    expect(quickCreateMarkdown("Deadlift day", "workout", day("2026-12-14"), 450)).toBe("- Deadlift day #Workout\n  at:: 2026-12-14 07:30\n");
    expect(quickCreateMarkdown("Weight", "metric", day("2026-12-14"), null)).toBe("- Weight #BodyMetric\n  at:: 2026-12-14\n");
  });

  it("invents no property beyond the tag and the date", () => {
    // An amount or a value is the user's to record: a made-up one would be data the note
    // never claimed, and every aggregate over it would inherit the lie.
    const expense = quickCreateMarkdown("Lunch", "expense", day("2026-12-14"), null) ?? "";
    expect(expense).not.toContain("amount::");
    expect((quickCreateMarkdown("Weight", "metric", day("2026-12-14"), null) ?? "").split("\n").filter(Boolean)).toHaveLength(2);
  });

  it("collapses a title to one outline line, and refuses an empty one", () => {
    expect(cleanTitle("  Dentist\n\tTuesday  ")).toBe("Dentist Tuesday");
    expect(cleanTitle("- already a bullet")).toBe("already a bullet");
    expect(cleanTitle("# heading")).toBe("heading");
    expect(cleanTitle("   ")).toBeNull();
    expect(quickCreateMarkdown("  ", "task", day("2026-12-14"), null)).toBeNull();
  });

  it("writes an EMPTY bullet plus its timestamp for the click-to-type slot (ADR 0091)", () => {
    // No title is invented: the block exists with only its `at::`, and the user types the
    // text once the editor is focused.
    expect(slotBlockMarkdown(day("2026-12-15"), 570)).toBe("- \n  at:: 2026-12-15 09:30\n");
    expect(slotBlockMarkdown(day("2026-12-15"), null)).toBe("- \n  at:: 2026-12-15\n");
  });
});
