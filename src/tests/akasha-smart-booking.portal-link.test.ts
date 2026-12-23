import { afterEach, describe, expect, it } from "vitest";
import {
  clearAkashaSmartBookingAccess,
  createAkashaPortalLink,
  readAkashaSmartBookingAccess,
  storeAkashaSmartBookingAccess,
} from "../features/akasha-smart-booking/portal-link";

const bookingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const accessCode = "ABCDEFG2";
const portalToken = "a".repeat(64);

afterEach(() => clearAkashaSmartBookingAccess(bookingId));

describe("Akasha Smart Booking private customer access", () => {
  it("stores one-time credentials in the current admin browser session and reads them for the detail page", () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    expect(storeAkashaSmartBookingAccess(bookingId, accessCode, portalToken, expiresAt)).toBe(true);
    expect(readAkashaSmartBookingAccess(bookingId)).toEqual({
      accessCode,
      portalLinkToken: portalToken,
      expiresAt,
    });
  });

  it("rejects malformed or expired credentials", () => {
    const expired = new Date(Date.now() - 60_000).toISOString();
    expect(storeAkashaSmartBookingAccess(bookingId, "invalid", portalToken, expired)).toBe(false);
    expect(storeAkashaSmartBookingAccess(bookingId, accessCode, portalToken, expired)).toBe(false);
    expect(readAkashaSmartBookingAccess(bookingId)).toBeNull();
  });

  it("builds the customer portal URL only from a valid HTTPS public-site URL and token", () => {
    expect(createAkashaPortalLink("https://akasha-outdoor.vercel.app", portalToken))
      .toBe("https://akasha-outdoor.vercel.app/booking/portal#access=" + portalToken);
    expect(createAkashaPortalLink("http://akasha-outdoor.vercel.app", portalToken)).toBeNull();
    expect(createAkashaPortalLink("https://akasha-outdoor.vercel.app", "invalid")).toBeNull();
  });
});
