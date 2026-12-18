import { describe, expect, it } from "vitest"
import {
  isAkashaSmartBookingArchivableStatus,
  type AkashaSmartBookingStatus,
} from "@/features/akasha-smart-booking/types"

describe("Smart Booking archive policy", () => {
  it("allows unconfirmed, confirmed, and completed bookings to be archived", () => {
    const eligible: AkashaSmartBookingStatus[] = [
      "received",
      "reviewing",
      "acknowledged",
      "ready_for_checkout",
      "fulfilled",
    ]
    expect(eligible.every(isAkashaSmartBookingArchivableStatus)).toBe(true)
  })

  it("keeps customer-action, cancellation, and expired statuses out", () => {
    const ineligible: AkashaSmartBookingStatus[] = [
      "customer_action_required",
      "change_requested",
      "cancellation_pending",
      "cancelled",
      "expired",
    ]
    expect(ineligible.every((status) => !isAkashaSmartBookingArchivableStatus(status))).toBe(true)
  })
})
