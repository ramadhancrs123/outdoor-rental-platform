import type { FinancePeriodPreset, FinancePeriodSelection } from "./types";

const FINANCE_SOURCE_LABELS: Record<string, string> = {
  rental: "Penyewaan",
  reservation: "Reservasi",
  sale: "Penjualan Retail",
  purchase: "Pembelian Barang",
  pembelian: "Pembelian Barang",
  rental_payment: "Pembayaran Penyewaan",
  sales_payment: "Pembayaran Penjualan",
  pembayaran_penjualan: "Pembayaran Penjualan",
  expense: "Pengeluaran",
  expense_settlement: "Pelunasan Pengeluaran",
  finance_reversal: "Koreksi Keuangan",
  payment: "Pembayaran",
  maintenance: "Perawatan",
  operational: "Operasional",
  other: "Lainnya",
  manual: "Manual",
  transfer: "Transfer Akun",
  transfer_akun: "Transfer Antar Akun",
  stakeholder_cash_segregation: "Transfer Pribadi Pengelola",
  operator_withdrawal: "Pencairan Hasil Pengelola",
};

export function semanticFinanceLabel(value: string | null | undefined) {
  if (!value) return "-";
  const normalized = value.toLowerCase();
  return FINANCE_SOURCE_LABELS[normalized] ?? normalized
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function financeStatusVariant(): "default" | "secondary" | "destructive" | "outline" {
  return "secondary";
}

export function formatFinanceDate(value: string | null | undefined, timezone?: string) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", ...(timezone ? { timeZone: timezone } : {}) }).format(date);
}

export function formatFinanceDateTime(value: string | null | undefined, timezone?: string) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timezone ? { timeZone: timezone } : {}),
  }).format(date);
}

export function formatFinanceMoney(value: string | number | null | undefined, currency = "IDR") {
  if (value === null || value === undefined || value === "") return "-";
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return "-";
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(numeric);
}

export function sanitizeFinanceSearch(value: string) {
  return value.trim().replace(/[*,%(),]/g, " ").replace(/\s+/g, " ").slice(0, 120);
}

function businessDateParts(timezone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
  };
}

function toDateOnly(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function getFinanceBusinessDateOnly(timezone: string, now = new Date()) {
  const { year, month, day } = businessDateParts(timezone, now);
  return [String(year).padStart(4, "0"), String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
}

export function isValidFinanceDateOnly(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function addDays(dateOnly: string, days: number) {
  const date = new Date(dateOnly + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return toDateOnly(date);
}

export function getFinancePreviousDate(dateOnly: string) {
  return addDays(dateOnly, -1);
}

function startOfBusinessWeek(dateOnly: string) {
  const date = new Date(dateOnly + "T00:00:00Z");
  const weekday = date.getUTCDay();
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
  date.setUTCDate(date.getUTCDate() + mondayOffset);
  return toDateOnly(date);
}

export function getFinancePeriodSelection(
  timezone: string,
  preset: FinancePeriodPreset,
  customStartDate?: string,
  customEndDateInclusive?: string,
): FinancePeriodSelection {
  const { year, month, day } = businessDateParts(timezone);
  const today = [year.toString().padStart(4, "0"), month.toString().padStart(2, "0"), day.toString().padStart(2, "0")].join("-");

  if (preset === "today") {
    return { preset, startDate: today, endDateExclusive: addDays(today, 1) };
  }

  if (preset === "week") {
    const start = startOfBusinessWeek(today);
    return { preset, startDate: start, endDateExclusive: addDays(today, 1) };
  }

  if (preset === "custom") {
    const start = customStartDate || today;
    const inclusiveEnd = customEndDateInclusive || start;
    const validDates = isValidFinanceDateOnly(start) && isValidFinanceDateOnly(inclusiveEnd);
    const ordered = validDates && start <= inclusiveEnd;
    if (!ordered) {
      const safeStart = isValidFinanceDateOnly(start) ? start : today;
      const safeEnd = isValidFinanceDateOnly(inclusiveEnd) ? inclusiveEnd : safeStart;
      return {
        preset,
        startDate: start,
        endDateExclusive: addDays(safeEnd < safeStart ? safeStart : safeEnd, 1),
        valid: false,
        validationMessage: !validDates
          ? "Tanggal mulai dan selesai harus berupa tanggal yang valid."
          : "Tanggal mulai tidak boleh melewati tanggal selesai.",
      };
    }
    return { preset, startDate: start, endDateExclusive: addDays(inclusiveEnd, 1), valid: true, validationMessage: null };
  }

  const monthStart = [year.toString().padStart(4, "0"), month.toString().padStart(2, "0"), "01"].join("-");
  const nextMonth = month === 12
    ? [String(year + 1).padStart(4, "0"), "01", "01"].join("-")
    : [String(year).padStart(4, "0"), String(month + 1).padStart(2, "0"), "01"].join("-");
  return { preset: "month", startDate: monthStart, endDateExclusive: nextMonth };
}

export function formatFinancePeriodLabel(startDate: string, endDateExclusive: string, timezone: string) {
  const endInclusive = addDays(endDateExclusive, -1);
  return formatFinanceDate(startDate + "T00:00:00Z", timezone) + " – " + formatFinanceDate(endInclusive + "T00:00:00Z", timezone);
}

export function localDateTimeToUtcIso(value: string, timezone: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) throw new Error("Waktu pembayaran tidak valid.");

  const [, year, month, day, hour, minute, second = "00"] = match;
  const wallClockAsUtc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));

  function timezoneOffsetMs(instant: number) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(instant));

    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const zoneAsUtc = Date.UTC(
      Number(values.year),
      Number(values.month) - 1,
      Number(values.day),
      Number(values.hour),
      Number(values.minute),
      Number(values.second),
    );
    return zoneAsUtc - instant;
  }

  let instant = wallClockAsUtc;
  for (let i = 0; i < 4; i += 1) {
    const corrected = wallClockAsUtc - timezoneOffsetMs(instant);
    if (corrected === instant) break;
    instant = corrected;
  }
  return new Date(instant).toISOString();
}

export function formatDateTimeLocalInTimezone(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

export function formatFinanceTimezone(timezone: string) {
  try {
    const label = new Intl.DateTimeFormat("id-ID", { timeZone: timezone, timeZoneName: "short" })
      .formatToParts(new Date())
      .find((part) => part.type === "timeZoneName")?.value;
    return label ? timezone + " (" + label + ")" : timezone;
  } catch {
    return timezone;
  }
}
/**
 * Maximum amount that can leave one operational account while keeping the
 * business-wide operational balance at or above its configured minimum.
 */
export function getSafeCashTransferLimit(
  sourceAccountBalance: number,
  totalOperationalBalance: number,
  minimumReserve: number,
) {
  if (
    !Number.isFinite(sourceAccountBalance) ||
    !Number.isFinite(totalOperationalBalance) ||
    !Number.isFinite(minimumReserve)
  ) return 0;

  const availableAboveReserve = Math.max(0, totalOperationalBalance - Math.max(0, minimumReserve));
  return Math.max(0, Math.min(Math.max(0, sourceAccountBalance), availableAboveReserve));
}
