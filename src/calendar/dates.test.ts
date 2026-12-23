import { describe, expect, it } from "vitest";
import {
  MINUTES_PER_DAY, MONTH_ROWS, WEEK_DAYS, addDays, addMonths, cursorOf, cursorOfNow, cursorStartKey, dayKeyOfIso, dayPageTitle,
  dayTimeOfIso, dayTitle, hourLabel, minutesOfDay, monthGrid, monthTitle, todayKey, weekDays, weekStartOf, weekTitle, weekdayHeads,
} from "./dates";
import { localCalendarDate, localDateFromDayKey, localDayKey, journalTitle } from "../journal";

/** A day fixture as the app's own key. */
function keyOf(iso: string): number {
  const key = dayKeyOfIso(iso);
  if (key === null) throw new Error(`Bad day fixture ${iso}`);
  return key;
}

describe("calendar day frame (phase 3.1–3.2)", () => {
  it("reads an ISO date/time value as the app's own day key", () => {
    const day = localCalendarDate(2026, 11, 14)!;
    expect(dayKeyOfIso("2026-12-14")).toBe(localDayKey(day));
    // A time of day does not move an item to another cell.
    expect(dayKeyOfIso("2026-12-14 21:30")).toBe(localDayKey(day));
  });

  it("refuses a value that is not a whole date rather than guessing a day", () => {
    expect(dayKeyOfIso("")).toBeNull();
    expect(dayKeyOfIso("yesterday")).toBeNull();
    expect(dayKeyOfIso(null)).toBeNull();
  });

  it("takes today from the app clock, not the host's instant", () => {
    const now = localCalendarDate(2026, 0, 15)!;
    now.setHours(23, 59, 0, 0);
    expect(todayKey(now)).toBe(localDayKey(localCalendarDate(2026, 0, 15)!));
  });

  it("draws six week rows starting on the requested weekday", () => {
    // December 2026 starts on a Tuesday.
    const cursor = cursorOf(localDayKey(localCalendarDate(2026, 11, 14)!));
    const monday = monthGrid(cursor, { weekStart: 1, today: localDayKey(localCalendarDate(2026, 11, 14)!) });
    expect(monday).toHaveLength(MONTH_ROWS * WEEK_DAYS);
    expect(monday[0].date.getDay()).toBe(1); // Monday first
    expect(monday[0].date.getDate()).toBe(30); // Nov 30 borrows the first cell
    expect(monday[0].inMonth).toBe(false);
    expect(monday[1].date.getDate()).toBe(1);
    expect(monday[1].inMonth).toBe(true);
    expect(monday.filter((cell) => cell.inMonth)).toHaveLength(31);
    expect(monday.filter((cell) => cell.today)).toHaveLength(1);

    const sunday = monthGrid(cursor, { weekStart: 0, today: 0 });
    expect(sunday[0].date.getDay()).toBe(0);
    // A different week start shifts the grid, never the month's own days.
    expect(sunday.filter((cell) => cell.inMonth).map((cell) => cell.key))
      .toEqual(monday.filter((cell) => cell.inMonth).map((cell) => cell.key));
  });

  it("steps months across a year boundary", () => {
    expect(addMonths({ year: 2026, month: 0 }, -1)).toEqual({ year: 2025, month: 11 });
    expect(addMonths({ year: 2026, month: 11 }, 1)).toEqual({ year: 2027, month: 0 });
    expect(addMonths({ year: 2026, month: 5 }, 12)).toEqual({ year: 2027, month: 5 });
  });

  it("names the month and its columns in the active locale", () => {
    expect(monthTitle({ year: 2026, month: 11 }, "en")).toContain("December");
    expect(monthTitle({ year: 2026, month: 11 }, "en")).toContain("2026");
    const heads = weekdayHeads("en", 1);
    expect(heads).toHaveLength(WEEK_DAYS);
    expect(heads[0]).toMatch(/^Mon/);
  });

  it("names the day's journal page with the graph's title format", () => {
    const key = localDayKey(localCalendarDate(2026, 11, 14)!);
    expect(dayPageTitle(key)).toBe(journalTitle(localCalendarDate(2026, 11, 14)!));
  });

  it("honours the graph's first day of week, and normalizes anything outside 0..6", () => {
    const cursor = cursorOf(0);
    expect(monthGrid(cursor, { weekStart: 6, today: 0 })[0].date.getDay()).toBe(6); // Saturday
    // A boolean-ish or out-of-range setting can never mis-align a column.
    expect(monthGrid(cursor, { weekStart: 7, today: 0 })[0].date.getDay()).toBe(0);
    expect(monthGrid(cursor, { weekStart: -1, today: 0 })[0].date.getDay()).toBe(6);
    expect(weekdayHeads("en", 6)[0]).toMatch(/^Sat/);
  });

  it("takes the current month from the clock", () => {
    const now = localCalendarDate(2026, 6, 4)!;
    expect(cursorOfNow(now)).toEqual({ year: 2026, month: 6 });
  });
});

describe("calendar times and weeks (phase 3.6)", () => {
  it("reads a time from every spelling the app and OG write", () => {
    expect(dayTimeOfIso("2026-12-14 09:30")).toEqual({ day: keyOf("2026-12-14"), time: "09:30" });
    expect(dayTimeOfIso("<2026-12-14 Mon 09:30>")).toEqual({ day: keyOf("2026-12-14"), time: "09:30" });
    expect(dayTimeOfIso("2026-12-14 Mon")).toEqual({ day: keyOf("2026-12-14"), time: null });
    expect(dayTimeOfIso("2026-12-14 09:30:45")).toEqual({ day: keyOf("2026-12-14"), time: "09:30" });
    expect(dayTimeOfIso("not a date")).toBeNull();
    expect(dayTimeOfIso(null)).toBeNull();
  });

  it("turns a time into minutes from midnight, refusing an impossible one", () => {
    expect(minutesOfDay("00:00")).toBe(0);
    expect(minutesOfDay("09:30")).toBe(570);
    expect(minutesOfDay("23:59")).toBe(MINUTES_PER_DAY - 1);
    expect(minutesOfDay("24:00")).toBeNull();
    expect(minutesOfDay("09:75")).toBeNull();
    expect(minutesOfDay(null)).toBeNull();
  });

  it("moves a day by whole days across month and year boundaries", () => {
    expect(addDays(keyOf("2026-12-31"), 1)).toBe(keyOf("2027-01-01"));
    expect(addDays(keyOf("2026-12-01"), -1)).toBe(keyOf("2026-11-30"));
    expect(addDays(keyOf("2026-12-14"), 7)).toBe(keyOf("2026-12-21"));
  });

  it("gives the week containing a day, from the graph's first day of week", () => {
    // 2026-12-14 is a Monday.
    const mondayFirst = weekDays(keyOf("2026-12-16"), 1);
    expect(mondayFirst).toHaveLength(WEEK_DAYS);
    expect(mondayFirst[0]).toBe(keyOf("2026-12-14"));
    expect(mondayFirst[WEEK_DAYS - 1]).toBe(keyOf("2026-12-20"));
    expect(weekStartOf(keyOf("2026-12-16"), 1)).toBe(keyOf("2026-12-14"));
    const sundayFirst = weekDays(keyOf("2026-12-16"), 0);
    expect(sundayFirst[0]).toBe(keyOf("2026-12-13"));
    expect(localDateFromDayKey(sundayFirst[0]).getDay()).toBe(0);
    // Both weeks contain the anchor day; they differ only in which neighbour they borrow.
    expect(sundayFirst).toContain(keyOf("2026-12-16"));
    expect(mondayFirst).toContain(keyOf("2026-12-16"));
    expect(mondayFirst).not.toContain(keyOf("2026-12-13"));
  });

  it("prints the week and its columns in the active locale", () => {
    const week = weekDays(keyOf("2026-12-16"), 1);
    expect(weekTitle(week, "en")).toContain("2026");
    expect(weekTitle(week, "en")).toContain("14");
    expect(dayTitle(week[0], "en")).toContain("Mon");
    expect(dayTitle(week[0], "en")).toContain("14");
    // Hours read as numbers, so the gutter never says "9 AM" beside a 24-hour time.
    expect(hourLabel(0)).toBe("00:00");
    expect(hourLabel(9)).toBe("09:00");
  });

  it("moves a month step to the new month's first day", () => {
    expect(cursorStartKey({ year: 2026, month: 11 })).toBe(keyOf("2026-12-01"));
    expect(addMonths({ year: 2026, month: 11 }, 1)).toEqual({ year: 2027, month: 0 });
  });
});
