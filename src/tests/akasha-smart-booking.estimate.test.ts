import { describe, expect, it } from "vitest"
import {
  calculateSmartBookingDpEstimate,
  calculateSmartBookingLineEstimate,
  calculateSmartBookingTariffPeriods,
  estimateSmartBookingTotal,
  formatSmartBookingStayLabel,
  getSmartBookingStayNights,
  resolveSmartBookingTotalDisplay,
  type SmartBookingEstimateLineInput,
} from "@/features/akasha-smart-booking/estimate"

describe("Smart Booking estimate snapshots", () => {
  const dailyLine = {
    kind: "rental" as const,
    quantity: 1,
    unit_price: 15_000,
    durasi_unit_snapshot: "hari",
    durasi_nilai_snapshot: 1,
  }

  it("formats inclusive date stay labels and validates date-only input", () => {
    expect(getSmartBookingStayNights("2026-11-11", "2026-11-12")).toBe(1)
    expect(formatSmartBookingStayLabel("2026-11-11", "2026-11-12")).toBe("2 hari 1 malam")
    expect(getSmartBookingStayNights("2026-02-30", "2026-03-01")).toBeNull()
    expect(getSmartBookingStayNights("2026-11-12", "2026-11-11")).toBeNull()
  })

  it("uses saved daily and weekly tariff durations without querying live catalog prices", () => {
    expect(calculateSmartBookingTariffPeriods("2026-11-11", "2026-11-12", {
      durasi_unit: "hari", durasi_nilai: 1,
    })).toBe(1)
    expect(calculateSmartBookingTariffPeriods("2026-11-11", "2026-11-13", {
      durasi_unit: "hari", durasi_nilai: 1,
    })).toBe(2)
    expect(calculateSmartBookingTariffPeriods("2026-11-11", "2026-11-13", {
      durasi_unit: "hari", durasi_nilai: 2,
    })).toBe(1)
    expect(calculateSmartBookingTariffPeriods("2026-11-11", "2026-11-19", {
      durasi_unit: "minggu", durasi_nilai: 1,
    })).toBe(2)
  })

  it("uses exact timestamps for hourly tariffs and refuses to guess from dates only", () => {
    const hourly = { durasi_unit: "jam", durasi_nilai: "2" }
    expect(calculateSmartBookingTariffPeriods(
      "2026-11-11",
      "2026-11-11",
      hourly,
      "2026-11-11T08:00:00+07:00",
      "2026-11-11T14:00:00+07:00",
    )).toBe(3)
    expect(calculateSmartBookingTariffPeriods("2026-11-11", "2026-11-11", hourly)).toBeNull()
    expect(calculateSmartBookingTariffPeriods(
      "2026-11-11",
      "2026-11-11",
      hourly,
      "not-a-date",
      "2026-11-11T14:00:00+07:00",
    )).toBeNull()
    expect(calculateSmartBookingTariffPeriods(
      null,
      null,
      hourly,
      "2026-11-11T08:00:00+07:00",
      "2026-11-11T14:00:00+07:00",
    )).toBe(3)
    expect(calculateSmartBookingTariffPeriods(
      "2026-11-11",
      "2026-11-12",
      { durasi_unit: "hari", durasi_nilai: 1 },
      "2026-11-11T08:00:00+07:00",
      null,
    )).toBeNull()
  })

  it("keeps same-day daily rental to one minimum period", () => {
    expect(formatSmartBookingStayLabel("2026-11-11", "2026-11-11")).toBe("1 hari")
    expect(calculateSmartBookingTariffPeriods("2026-11-11", "2026-11-11", {
      durasi_unit: "hari", durasi_nilai: 1,
    })).toBe(1)
  })

  it("rejects invalid dates, unsupported duration units, and nonpositive tariffs", () => {
    expect(calculateSmartBookingTariffPeriods("2026-02-30", "2026-03-01", {
      durasi_unit: "hari", durasi_nilai: 1,
    })).toBeNull()
    expect(calculateSmartBookingTariffPeriods("2026-11-12", "2026-11-11", {
      durasi_unit: "hari", durasi_nilai: 1,
    })).toBeNull()
    expect(calculateSmartBookingTariffPeriods("2026-11-11", "2026-11-12", {
      durasi_unit: "bulan", durasi_nilai: 1,
    })).toBeNull()
    expect(calculateSmartBookingTariffPeriods("2026-11-11", "2026-11-12", {
      durasi_unit: "hari", durasi_nilai: 0,
    })).toBeNull()
  })

  it("multiplies quantity, unit price, and period count safely", () => {
    expect(calculateSmartBookingLineEstimate(2, 25_000, 3)).toBe(150_000)
    const overflow = estimateSmartBookingTotal([{
      kind: "sale", quantity: Number.MAX_VALUE, unit_price: Number.MAX_VALUE,
    }], null, null)
    expect(overflow.total).toBeNull()
  })

  it("regresses AK3UGLUH to Rp95,000 while purchase items are charged once", () => {
    const lines: SmartBookingEstimateLineInput[] = [
      { kind: "sale", quantity: 1, unit_price: 15_000 },
      {
        kind: "rental", quantity: 1, unit_price: 15_000,
        durasi_unit_snapshot: "hari", durasi_nilai_snapshot: 1,
      },
      {
        kind: "rental", quantity: 1, unit_price: 25_000,
        durasi_unit_snapshot: "hari", durasi_nilai_snapshot: 1,
      },
    ]

    const estimate = estimateSmartBookingTotal(lines, "2026-11-11", "2026-11-13")

    expect(estimate.unresolvedRentalCount).toBe(0)
    expect(estimate.lines.map((line) => line.periods)).toEqual([1, 2, 2])
    expect(estimate.lines.map((line) => line.subtotal)).toEqual([15_000, 30_000, 50_000])
    expect(estimate.total).toBe(95_000)
    // Production quote_total remains Rp55,000 until an authorized business
    // workflow changes it; display fallback is not a database write.
    expect(resolveSmartBookingTotalDisplay(estimate.total, 55_000)).toEqual({
      total: 95_000, source: "calculated",
    })
  })

  it("recalculates when dates, quantities, or line membership change", () => {
    const initialLines: SmartBookingEstimateLineInput[] = [
      dailyLine,
      { kind: "sale", quantity: 1, unit_price: 15_000 },
    ]

    expect(estimateSmartBookingTotal(initialLines, "2026-11-11", "2026-11-13").total).toBe(45_000)
    expect(estimateSmartBookingTotal(initialLines, "2026-11-11", "2026-11-12").total).toBe(30_000)
    expect(estimateSmartBookingTotal([
      { ...dailyLine, quantity: 2 },
      initialLines[1],
    ], "2026-11-11", "2026-11-13").total).toBe(75_000)
    expect(estimateSmartBookingTotal([
      ...initialLines,
      { ...dailyLine, quantity: 1, unit_price: 25_000 },
    ], "2026-11-11", "2026-11-13").total).toBe(95_000)
  })

  it("uses the immutable quote_total snapshot when dates or duration snapshots cannot resolve", () => {
    const unresolved: SmartBookingEstimateLineInput = {
      kind: "rental", quantity: 1, unit_price: 15_000,
    }
    const result = estimateSmartBookingTotal([unresolved], "2026-11-11", "2026-11-13")
    expect(result.total).toBeNull()
    expect(result.unresolvedRentalCount).toBe(1)
    expect(result.lines[0].subtotal).toBeNull()
    expect(resolveSmartBookingTotalDisplay(result.total, 55_000)).toEqual({
      total: 55_000, source: "snapshot",
    })
    expect(resolveSmartBookingTotalDisplay(null, Number.NaN)).toEqual({
      total: null, source: "unavailable",
    })
  })

  it("does not invent a total for empty or invalid item sets", () => {
    expect(estimateSmartBookingTotal([], "2026-11-11", "2026-11-13").total).toBeNull()
    expect(estimateSmartBookingTotal([{
      kind: "sale", quantity: 0, unit_price: 15_000,
    }], null, null).total).toBeNull()
  })

  it("calculates DP percentage and remaining from whichever amount is displayed", () => {
    expect(calculateSmartBookingDpEstimate(95_000, 10_000)).toEqual({
      percent: (10_000 / 95_000) * 100,
      remaining: 85_000,
      excess: 0,
    })
    expect(calculateSmartBookingDpEstimate(55_000, 10_000).remaining).toBe(45_000)
    expect(calculateSmartBookingDpEstimate(95_000, 0)).toEqual({
      percent: 0, remaining: 95_000, excess: 0,
    })
    expect(calculateSmartBookingDpEstimate(95_000, null)).toEqual({
      percent: null, remaining: null, excess: 0,
    })
  })
})
