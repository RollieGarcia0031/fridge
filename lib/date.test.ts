import { describe, expect, it } from "vitest";
import { addWeeksISO, getMondayISO, toLocalISODate } from "./date";

describe("toLocalISODate", () => {
  it("formats local calendar parts without UTC shifting", () => {
    expect(toLocalISODate(new Date(2026, 0, 1))).toBe("2026-01-01");
    expect(toLocalISODate(new Date(2026, 11, 31))).toBe("2026-12-31");
  });
});

describe("getMondayISO", () => {
  it("returns the Monday of the week for every weekday", () => {
    // Week of Mon 2026-12-07 .. Sun 2026-12-13
    const expected = "2026-12-07";
    for (let day = 7; day <= 13; day++) {
      expect(getMondayISO(new Date(2026, 11, day))).toBe(expected);
    }
  });

  it("treats Sunday as the last day of the previous week", () => {
    expect(getMondayISO(new Date(2026, 11, 13))).toBe("2026-12-07");
  });

  it("is idempotent for a Monday", () => {
    expect(getMondayISO(new Date(2026, 11, 7))).toBe("2026-12-07");
  });
});

describe("addWeeksISO", () => {
  it("moves forward and backward while keeping the weekday", () => {
    expect(addWeeksISO("2026-12-07", 1)).toBe("2026-12-14");
    expect(addWeeksISO("2026-12-07", -1)).toBe("2026-11-30");
    expect(addWeeksISO("2026-12-28", 1)).toBe("2027-01-04");
  });

  it("round-trips through getMondayISO", () => {
    for (let delta = -4; delta <= 4; delta++) {
      const week = addWeeksISO("2026-12-07", delta);
      expect(getMondayISO(new Date(`${week}T12:00:00`))).toBe(week);
    }
  });
});
