const TOKEN_PATTERN = /^[0-9a-f]{64}$/i;

export function createAkashaPortalLink(publicSiteUrl: string, token: string): string | null {
  if (!TOKEN_PATTERN.test(token)) return null;

  try {
    const url = new URL(publicSiteUrl);
    const isLocalhost = ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalhost)) return null;

    url.pathname = "/booking/portal";
    url.search = "";
    url.hash = "access=" + token.toLowerCase();
    return url.toString();
  } catch {
    return null;
  }
}


export type AkashaSmartBookingCustomerAccess = {
  accessCode: string;
  portalLinkToken: string;
  expiresAt: string;
};

const ACCESS_STORAGE_PREFIX = "akasha-smart-booking-access:";
const ACCESS_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{8}$/;
const volatileAccess = new Map<string, AkashaSmartBookingCustomerAccess>();

function validBookingId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validStoredAccess(value: unknown): value is AkashaSmartBookingCustomerAccess {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.accessCode === "string" && ACCESS_CODE_PATTERN.test(item.accessCode) &&
    typeof item.portalLinkToken === "string" && TOKEN_PATTERN.test(item.portalLinkToken) &&
    typeof item.expiresAt === "string" && Number.isFinite(Date.parse(item.expiresAt)) &&
    Date.parse(item.expiresAt) > Date.now();
}

/**
 * Keeps one-time customer credentials in the authenticated admin browser only.
 * sessionStorage is tab-scoped; the in-memory fallback supports restricted browsers.
 * Never pass this value into assistant messages, prompts, logs, or analytics.
 */
export function storeAkashaSmartBookingAccess(
  bookingId: string,
  accessCode: string,
  portalLinkToken: string,
  expiresAt: string,
): boolean {
  if (!validBookingId(bookingId)) return false;
  const value = { accessCode, portalLinkToken, expiresAt };
  if (!validStoredAccess(value)) return false;
  volatileAccess.set(bookingId, value);
  try {
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(ACCESS_STORAGE_PREFIX + bookingId, JSON.stringify(value));
    }
  } catch {
    // Keep the secret in the current authenticated app session, but never persist it elsewhere.
  }
  return true;
}

export function readAkashaSmartBookingAccess(
  bookingId: string,
): AkashaSmartBookingCustomerAccess | null {
  if (!validBookingId(bookingId)) return null;
  let value: unknown = volatileAccess.get(bookingId) ?? null;
  try {
    if (typeof window !== "undefined") {
      const stored = window.sessionStorage.getItem(ACCESS_STORAGE_PREFIX + bookingId);
      if (stored) value = JSON.parse(stored) as unknown;
    }
  } catch {
    // Fall back to the volatile in-memory value.
  }
  if (!validStoredAccess(value)) {
    volatileAccess.delete(bookingId);
    try {
      if (typeof window !== "undefined") window.sessionStorage.removeItem(ACCESS_STORAGE_PREFIX + bookingId);
    } catch { /* storage is unavailable */ }
    return null;
  }
  volatileAccess.set(bookingId, value);
  return value;
}

export function clearAkashaSmartBookingAccess(bookingId: string): void {
  if (!validBookingId(bookingId)) return;
  volatileAccess.delete(bookingId);
  try {
    if (typeof window !== "undefined") window.sessionStorage.removeItem(ACCESS_STORAGE_PREFIX + bookingId);
  } catch { /* storage is unavailable */ }
}
