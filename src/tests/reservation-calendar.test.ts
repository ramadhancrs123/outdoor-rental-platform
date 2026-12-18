import { describe, expect, it } from "vitest";
import {
  addCalendarDays,
  getReservationCalendarRange,
  shiftReservationCalendarMonth,
} from "@/pages/akasha-smart-booking/reservation-calendar-utils";

describe("reservation calendar date helpers", () => {
  it("builds a 42-cell Monday-first grid for a month beginning on Sunday", () => {
    const range = getReservationCalendarRange("2026-11");

    expect(range).toEqual({
      from: "2026-10-26",
      until: "2026-12-06",
    });
    expect(addCalendarDays(range.from, 41)).toBe(range.until);
  });

  it("keeps the full first and last weeks visible across year boundaries", () => {
    expect(getReservationCalendarRange("2027-01")).toEqual({
      from: "2026-12-28",
      until: "2027-02-07",
    });
  });

  it("adds calendar days without local timezone or DST drift", () => {
    expect(addCalendarDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addCalendarDays("2024-02-29", 1)).toBe("2024-03-01");
    expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("shifts month navigation across year boundaries", () => {
    expect(shiftReservationCalendarMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftReservationCalendarMonth("2027-01", -1)).toBe("2026-12");
  });
});
