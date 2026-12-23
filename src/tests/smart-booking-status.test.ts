import { describe, expect, it } from "vitest";
import { smartBookingStatusBadgeClasses, smartBookingStatusPresentation } from "@/components/reservasi/smart-booking-status";

describe("Smart Booking workflow status presentation", () => {
  it.each([
    ["received", "Menunggu Konfirmasi", "waiting"],
    ["reviewing", "Sedang Ditinjau", "review"],
    ["acknowledged", "Sudah Ditinjau", "review"],
    ["customer_action_required", "Menunggu Pelanggan", "action"],
    ["change_requested", "Perubahan Diminta", "danger"],
    ["cancellation_pending", "Pembatalan Diminta", "danger"],
    ["ready_for_checkout", "Siap Diproses", "ready"],
    ["expired", "Lewat Batas", "danger"],
    ["cancelled", "Dibatalkan", "neutral"],
    ["fulfilled", "Selesai", "neutral"],
  ] as const)("presents %s with a meaningful operator label and tone", (status, label, tone) => {
    expect(smartBookingStatusPresentation(status)).toEqual({ label, tone });
    expect(smartBookingStatusBadgeClasses(tone)).toContain("text-");
  });
});
