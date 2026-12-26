import { beforeEach, describe, expect, it } from "vitest";
import { appZone, appNow, localDayKey, setBackendClock, setGraphZone, resyncCurrentDayForTest } from "./journal";
import { validZone, zoneAbbreviation, zoneLabel, instantOfWallInZone, zoneOffsetMinutes, zoneOffsetText, zoneWallClock } from "./appZone";

const deviceOffset = () => -new Date().getTimezoneOffset();

describe("the graph's declared time zone is the app's clock", () => {
  beforeEach(() => {
    setGraphZone(null);
    resyncCurrentDayForTest();
  });

  it("resolves only zones the platform knows", () => {
    expect(validZone("Europe/Berlin")).toBe(true);
    expect(validZone("UTC")).toBe(true);
    expect(validZone("Not/AZone")).toBe(false);
    expect(validZone("")).toBe(false);
    expect(validZone(null)).toBe(false);
  });

  it("reads a zone's offset and name from Intl, DST included", () => {
    // A January instant and a July one differ by an hour in Berlin: the platform's own
    // rule decides, so no table of ours can go stale.
    expect(zoneOffsetMinutes("Europe/Berlin", new Date("2026-01-15T12:00:00Z"))).toBe(60);
    expect(zoneOffsetMinutes("Europe/Berlin", new Date("2026-07-15T12:00:00Z"))).toBe(120);
    expect(zoneOffsetMinutes("UTC")).toBe(0);
    expect(zoneOffsetMinutes("Not/AZone")).toBeNull();
    expect(zoneAbbreviation("Europe/Berlin")).not.toBeNull();
    expect(zoneOffsetText(330)).toBe("+05:30");
    expect(zoneOffsetText(-480)).toBe("-08:00");
  });

  it("shifts the app's clock to the declared zone — the whole app follows one zone", () => {
    const before = appNow().getTime() - Date.now();
    setGraphZone("Pacific/Auckland");
    expect(appZone()).toBe("Pacific/Auckland");
    const offset = zoneOffsetMinutes("Pacific/Auckland");
    expect(appNow().getTime() - Date.now()).toBeCloseTo((offset! - deviceOffset()) * 60_000, -4);
    // …and the clock the rest of the app reads is that zone's wall clock.
    expect(appNow().getUTCHours()).toBe(new Date(Date.now() + (offset! - deviceOffset()) * 60_000).getUTCHours());
    // Back to the device's own zone.
    setGraphZone(null);
    expect(appZone()).toBeNull();
    expect(appNow().getTime() - Date.now()).toBeCloseTo(before, -4);
  });

  it("refuses a zone it cannot resolve, and a later clock sample cannot undo one it can", () => {
    setGraphZone("Not/AZone");
    expect(appZone()).toBeNull();
    setGraphZone("Asia/Tokyo");
    const tokyo = appNow().getTime() - Date.now();
    // The periodic backend sample carries the DEVICE's zone; the declared zone still wins.
    setBackendClock({ offset_minutes: deviceOffset(), unix_ms: Date.now() });
    expect(appZone()).toBe("Asia/Tokyo");
    expect(appNow().getTime() - Date.now()).toBeCloseTo(tokyo, -4);
    expect(localDayKey()).toBe(localDayKey(appNow()));
  });

  it("resolves a wall clock in another zone to the instant it names, DST and all", () => {
    // 09:30 in Berlin in January is 08:30Z (CET, UTC+1)…
    expect(instantOfWallInZone(2026, 0, 15, 9, 30, "Europe/Berlin")).toBe(Date.UTC(2026, 0, 15, 8, 30));
    // …and the SAME clock in July is 07:30Z (CEST, UTC+2): the platform's DST rule, not ours.
    expect(instantOfWallInZone(2026, 6, 15, 9, 30, "Europe/Berlin")).toBe(Date.UTC(2026, 6, 15, 7, 30));
    expect(instantOfWallInZone(2026, 0, 15, 9, 30, "Not/AZone")).toBeNull();
    expect(instantOfWallInZone(2026, 0, 15, 9, 30, "Australia/Lord_Howe")).not.toBeNull();
  });

  it("reads an instant back in a zone, and names the zone at that instant", () => {
    // EST is UTC-5, so 08:30Z is 03:30 in New York on that day.
    expect(zoneWallClock(Date.UTC(2026, 0, 15, 8, 30), "America/New_York")).toMatchObject({ y: 2026, m: 0, d: 15, hh: 3, mm: 30 });
    expect(zoneWallClock(Date.UTC(2026, 0, 15, 8, 30), "Not/AZone")).toBeNull();
    expect(zoneLabel("UTC", Date.UTC(2026, 0, 15, 8, 30))).toBe("UTC");
    // A zone with a name the platform knows: the abbreviation, never an empty string.
    expect(zoneLabel("Europe/Berlin", Date.UTC(2026, 0, 15, 8, 30))).toMatch(/^(CET|GMT\+1)$/);
    // Where the platform has no abbreviation it prints the offset — never a blank.
    expect(zoneLabel("Asia/Kolkata", Date.UTC(2026, 0, 15, 8, 30))).toMatch(/^(IST|GMT\+5:30)$/);
  });
});
