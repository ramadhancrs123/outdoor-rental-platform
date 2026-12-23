import { estimateSmartBookingTotal, type ModuleTableReader } from "./module-tools.ts";

type JsonObject = Record<string, unknown>;

export type OperationalToolContext = {
  usahaId: string;
  adminId: string;
  timezone: string;
};

export type OperationalTableReader = (
  resource: string,
  params: URLSearchParams,
) => Promise<{ rows: JsonObject[]; total: number }>;

export type OperationalRpcReader = (
  name: string,
  args: JsonObject,
) => Promise<unknown>;

export const OPERATIONAL_TOOL_DEFINITIONS = [
  {
    name: "get_daily_operational_brief",
    description: "Buat briefing operasional harian untuk Usaha aktif. Gabungkan antrean Smart Booking, pickup rental, pengembalian jatuh tempo/terlambat, unit menunggu pemeriksaan, perawatan aktif, kapasitas inventaris, dan notifikasi admin belum dibaca. Setiap bagian mempunyai status sumber sendiri; bagian yang gagal dibaca tidak boleh dianggap kosong.",
    parameters: { type: "object", properties: { date: { type: "string", description: "Tanggal bisnis YYYY-MM-DD. Default hari ini menurut zona waktu Usaha." } }, required: [] },
  },
  {
    name: "list_rentals",
    description: "Cari rental dengan filter status, tanggal mulai, dan nomor penyewaan. Hasil membedakan jadwal pickup, jatuh tempo, toleransi, keterlambatan dalam toleransi, dan lewat toleransi. Tidak menyertakan data kontak pelanggan.",
    parameters: { type: "object", properties: {
      status: { type: "string", enum: ["all", "active", "return_in_progress", "completed", "cancelled"] },
      date_from: { type: "string", description: "Tanggal awal YYYY-MM-DD dalam zona waktu Usaha." },
      date_until: { type: "string", description: "Tanggal akhir YYYY-MM-DD, inklusif." },
      search: { type: "string", description: "Nomor penyewaan, maksimal 80 karakter." },
      limit: { type: "integer", description: "1–50, default 20." },
      offset: { type: "integer", description: "0–1000." },
    }, required: [] },
  },
  {
    name: "get_rental_operational_detail",
    description: "Baca detail satu rental, periode, item/varian, jumlah, penetapan unit, dan status serah-terima. Informasi kontak pelanggan dan rincian pembayaran disaring dari hasil model.",
    parameters: { type: "object", properties: { rental_id: { type: "string", description: "UUID penyewaan." } }, required: ["rental_id"] },
  },
  {
    name: "list_return_queue",
    description: "Tampilkan antrean rental aktif yang perlu dikembalikan. Klasifikasi memisahkan belum jatuh tempo, jatuh tempo, terlambat dalam toleransi, dan melewati toleransi. Ini bukan bukti kondisi fisik unit.",
    parameters: { type: "object", properties: {
      due_state: { type: "string", enum: ["all", "not_due", "due", "late_within_tolerance", "tolerance_expired"] },
      search: { type: "string", description: "Nomor penyewaan, maksimal 80 karakter." },
      limit: { type: "integer", description: "1–50, default 20." },
      offset: { type: "integer", description: "0–1000." },
    }, required: [] },
  },
  {
    name: "get_return_operational_detail",
    description: "Baca workspace pengembalian satu rental: unit yang ditugaskan, data return, inspeksi terakhir, perawatan terakhir, dan readiness state dari backend. Nama dan nomor telepon pelanggan tidak diteruskan ke model.",
    parameters: { type: "object", properties: { rental_id: { type: "string", description: "UUID penyewaan." } }, required: ["rental_id"] },
  },
  {
    name: "list_inspection_queue",
    description: "Cari unit yang menunggu pemeriksaan berdasarkan status unit inspection_pending dan detail pengembalian berstatus pending/in_progress. Hasil disatukan menjadi satu pekerjaan per unit.",
    parameters: { type: "object", properties: {
      search: { type: "string", description: "Kode unit atau nama produk, maksimal 80 karakter." },
      limit: { type: "integer", description: "1–50, default 20." },
      offset: { type: "integer", description: "0–1000." },
    }, required: [] },
  },
  {
    name: "get_inspection_detail",
    description: "Baca hasil pemeriksaan dan temuan yang dicatat petugas. AI merangkum temuan dan keputusan operasional yang sudah tersimpan; AI tidak melakukan pemeriksaan fisik.",
    parameters: { type: "object", properties: { inspection_id: { type: "string", description: "UUID pemeriksaan." } }, required: ["inspection_id"] },
  },
  {
    name: "list_maintenance_queue",
    description: "Baca antrean perawatan planned/in_progress dan hasil readiness verification terakhir. Perawatan completed tidak otomatis berarti unit ready.",
    parameters: { type: "object", properties: {
      status: { type: "string", enum: ["all", "planned", "in_progress", "completed"] },
      search: { type: "string", description: "Nama pekerjaan, produk, atau kode unit, maksimal 80 karakter." },
      limit: { type: "integer", description: "1–50, default 20." },
      offset: { type: "integer", description: "0–1000." },
    }, required: [] },
  },
  {
    name: "get_maintenance_detail",
    description: "Baca detail satu pekerjaan perawatan, unit, hasil inspeksi sumber, biaya, dan event verifikasi readiness. Tidak mengubah status unit.",
    parameters: { type: "object", properties: { maintenance_id: { type: "string", description: "UUID perawatan." } }, required: ["maintenance_id"] },
  },
  {
    name: "get_inventory_unit_detail",
    description: "Baca detail unit fisik berdasarkan UUID atau kode unit. Pisahkan status unit, status produk/varian, lokasi, dan kondisi ringkas. Catatan internal dan nomor serial tidak diberikan ke model.",
    parameters: { type: "object", properties: {
      unit_id: { type: "string", description: "UUID unit_barang bila diketahui." },
      search: { type: "string", description: "Kode unit, maksimal 80 karakter." },
    }, required: [] },
  },
  {
    name: "list_inventory_attention_queue",
    description: "Tampilkan unit dengan status lifecycle inspection_pending, maintenance, damaged, atau lost. Unit inactive dan sold tidak termasuk kapasitas operasional aktif.",
    parameters: { type: "object", properties: {
      status: { type: "string", enum: ["all", "inspection_pending", "maintenance", "damaged", "lost"] },
      search: { type: "string", description: "Kode unit atau nama produk, maksimal 80 karakter." },
      limit: { type: "integer", description: "1–50, default 20." },
      offset: { type: "integer", description: "0–1000." },
    }, required: [] },
  },
  {
    name: "get_notification_digest",
    description: "Ringkas notifikasi belum dibaca khusus admin aktif. Hanya membaca, tidak mengubah status dibaca dan tidak mengirim push.",
    parameters: { type: "object", properties: { limit: { type: "integer", description: "1–50, default 20." } }, required: [] },
  },
  {
    name: "get_smart_booking_detail",
    description: "Baca detail AKASHA SMART BOOKING, item/varian, periode, estimasi total berbasis tarif dan durasi, status workflow, dan permintaan perubahan. Quote snapshot dipisahkan dari estimasi periode. Identitas kontak pelanggan disaring.",
    parameters: { type: "object", properties: { smart_booking_id: { type: "string", description: "UUID Smart Booking." } }, required: ["smart_booking_id"] },
  },
  {
    name: "get_smart_booking_calendar",
    description: "Baca kalender AKASHA SMART BOOKING untuk rentang tanggal. Tanggal menggunakan zona waktu Usaha.",
    parameters: { type: "object", properties: {
      date_from: { type: "string", description: "Tanggal awal YYYY-MM-DD." },
      date_until: { type: "string", description: "Tanggal akhir YYYY-MM-DD, inklusif." },
      selected_date: { type: "string", description: "Tanggal pilihan YYYY-MM-DD." },
    }, required: ["date_from", "date_until"] },
  },
  {
    name: "list_smart_booking_pending_actions",
    description: "Cari booking yang perlu tindakan admin: received, reviewing, customer_action_required, change_requested, cancellation_pending, atau ready_for_checkout. Ini hanya antrean baca, tidak mengubah status booking.",
    parameters: { type: "object", properties: {
      pickup_from: { type: "string", description: "Tanggal pickup awal YYYY-MM-DD." },
      pickup_until: { type: "string", description: "Tanggal pickup akhir YYYY-MM-DD." },
      limit: { type: "integer", description: "1–10, default 10." },
      offset: { type: "integer", description: "0–1000." },
    }, required: [] },
  },
] as const;

function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function textValue(value: unknown, max = 160): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function checkedDate(value: unknown, fallback: string | null = null): string | null {
  if (value === undefined || value === null || value === "") return fallback;
  if (!isDateOnly(value)) throw new Error("TOOL_ARGUMENTS_INVALID");
  return value;
}

function checkedLimit(value: unknown, fallback = 20, max = 50): number {
  if (value === undefined || value === null) return fallback;
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > max) throw new Error("TOOL_ARGUMENTS_INVALID");
  return value as number;
}

function checkedOffset(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > 1000) throw new Error("TOOL_ARGUMENTS_INVALID");
  return value as number;
}

function checkedSearch(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > 80 || Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  })) throw new Error("TOOL_ARGUMENTS_INVALID");
  return value.trim() || null;
}

function ensureKeys(args: JsonObject, allowed: string[]): void {
  if (Object.keys(args).some((key) => !allowed.includes(key))) throw new Error("TOOL_ARGUMENTS_INVALID");
}

function localDate(now: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}

function zonedDayStart(dateOnly: string, timezone: string): string {
  const [year, month, day] = dateOnly.split("-").map(Number);
  const localNoon = new Date(Date.UTC(year, month - 1, day, 12));
  const zone = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "shortOffset" }).formatToParts(localNoon)
    .find((part) => part.type === "timeZoneName")?.value ?? "GMT+0";
  const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(zone);
  const offset = match ? (Number(match[2]) * 60 + Number(match[3] ?? 0)) * (match[1] === "-" ? -1 : 1) : 0;
  return new Date(Date.UTC(year, month - 1, day) - offset * 60_000).toISOString();
}

function addDays(dateOnly: string, count: number): string {
  const [year, month, day] = dateOnly.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + count)).toISOString().slice(0, 10);
}

function compactRental(row: JsonObject, nowMs: number): JsonObject {
  const status = textValue(row.status, 40);
  const returnAt = typeof row.jadwal_kembali === "string" ? Date.parse(row.jadwal_kembali) : NaN;
  const toleranceAt = typeof row.tolerance_deadline === "string" ? Date.parse(row.tolerance_deadline) : NaN;
  let dueState = "not_due";
  if (status === "completed") dueState = "completed";
  else if (status === "cancelled") dueState = "cancelled";
  else if ((status === "active" || status === "return_in_progress") && Number.isFinite(returnAt)) {
    if (nowMs > returnAt) dueState = Number.isFinite(toleranceAt) && nowMs <= toleranceAt ? "late_within_tolerance" : "tolerance_expired";
    else if (nowMs >= returnAt - 60_000) dueState = "due";
  }
  return {
    rental_id: isUuid(row.penyewaan_id) ? row.penyewaan_id : null,
    rental_number: textValue(row.nomor_penyewaan, 50),
    status,
    start_at: typeof row.jadwal_mulai === "string" ? row.jadwal_mulai : null,
    due_at: typeof row.jadwal_kembali === "string" ? row.jadwal_kembali : null,
    tolerance_deadline: typeof row.tolerance_deadline === "string" ? row.tolerance_deadline : null,
    actual_pickup_at: typeof row.actual_pickup_at === "string" ? row.actual_pickup_at : null,
    actual_return_started_at: typeof row.actual_return_started_at === "string" ? row.actual_return_started_at : null,
    actual_return_completed_at: typeof row.actual_return_completed_at === "string" ? row.actual_return_completed_at : null,
    total_amount: typeof row.total_amount === "number" ? row.total_amount : null,
    currency_code: textValue(row.currency_code, 8) || "IDR",
    due_state: dueState,
  };
}

function compactBooking(raw: unknown, estimate?: JsonObject): JsonObject {
  if (!isObject(raw)) throw new Error("ASSISTANT_DOMAIN_RESPONSE_INVALID");
  const booking = isObject(raw.booking) ? raw.booking : raw;
  const result: JsonObject = {};
  const allowed = [
    "smart_booking_id", "reference_code", "workflow_status", "revision",
    "requested_pickup_date", "requested_return_date", "requested_pickup_at",
    "requested_return_at", "currency_code", "line_count",
    "created_at", "updated_at", "confirmed_at", "fulfilled_at", "cancelled_at",
    "dp_amount", "dp_status", "source",
  ];
  for (const key of allowed) {
    const value = booking[key];
    if (value === null || ["string", "number", "boolean"].includes(typeof value)) result[key] = value;
  }
  const lines = Array.isArray(raw.lines) ? raw.lines : Array.isArray(raw.items) ? raw.items : [];
  result.quote_snapshot_total = typeof booking.quote_total === "number" ? booking.quote_total :
    typeof booking.quote_total === "string" ? Number(booking.quote_total) : null;
  result.items = lines.filter(isObject).slice(0, 40).map((line) => ({
    line_id: isUuid(line.line_id ?? line.smart_booking_line_id) ? line.line_id ?? line.smart_booking_line_id : null,
    kind: textValue(line.kind, 16),
    barang_id: isUuid(line.barang_id) ? line.barang_id : null,
    varian_barang_id: isUuid(line.varian_barang_id) ? line.varian_barang_id : null,
    paket_sewa_id: isUuid(line.paket_sewa_id) ? line.paket_sewa_id : null,
    product_name: textValue(line.product_name ?? line.barang_nama ?? line.name, 120) || null,
    variant_name: textValue(line.variant_name ?? line.varian_nama ?? line.variant, 100) || null,
    quantity: typeof line.quantity === "number" ? line.quantity : typeof line.jumlah === "number" ? line.jumlah : null,
    subtotal: typeof line.subtotal === "number" ? line.subtotal : null,
  }));
  if (estimate) result.estimate = estimate;
  result.privacy = "Nama, nomor telepon, alamat, dan access credential pelanggan dikeluarkan.";
  return result;
}

function compactBookingList(raw: unknown, max = 10): JsonObject {
  if (!isObject(raw)) throw new Error("ASSISTANT_DOMAIN_RESPONSE_INVALID");
  const rows = Array.isArray(raw.items) ? raw.items : [];
  const items = rows.filter(isObject).slice(0, max).map((row) => ({
    smart_booking_id: isUuid(row.smart_booking_id) ? row.smart_booking_id : null,
    reference_code: textValue(row.reference_code, 40),
    workflow_status: textValue(row.workflow_status, 48),
    pickup_date: isDateOnly(row.requested_pickup_date) ? row.requested_pickup_date : null,
    return_date: isDateOnly(row.requested_return_date) ? row.requested_return_date : null,
    quote_snapshot_total: typeof row.quote_total === "number" || typeof row.quote_total === "string" ? row.quote_total : null,
    currency_code: textValue(row.currency_code, 8) || "IDR",
    line_count: Number.isSafeInteger(row.line_count) ? row.line_count : null,
    items: (Array.isArray(row.line_summary) ? row.line_summary : []).filter(isObject).slice(0, 5).map((line) => ({
      kind: textValue(line.kind, 16),
      name: textValue(line.name, 100),
      variant: textValue(line.variant, 80) || null,
      quantity: typeof line.quantity === "number" ? line.quantity : null,
    })),
    pending_change_count: Number.isSafeInteger(row.pending_change_count) ? row.pending_change_count : 0,
  }));
  return {
    total: Number.isSafeInteger(raw.total) ? raw.total : items.length,
    limit: max,
    offset: Number.isSafeInteger(raw.offset) ? raw.offset : 0,
    has_more: Number.isSafeInteger(raw.total) && Number.isSafeInteger(raw.offset) ? (raw.offset as number) + items.length < (raw.total as number) : false,
    items,
    privacy: "Nama dan nomor telepon pelanggan tidak disertakan.",
  };
}

function compactRentalWorkspace(raw: unknown): JsonObject {
  if (!isObject(raw) || !isObject(raw.rental)) throw new Error("ASSISTANT_DOMAIN_RESPONSE_INVALID");
  const rental = raw.rental;
  const lines = Array.isArray(raw.lines) ? raw.lines : [];
  return {
    rental: {
      rental_id: rental.penyewaan_id,
      rental_number: textValue(rental.nomor_penyewaan, 50),
      status: textValue(rental.status, 40),
      start_at: rental.jadwal_mulai ?? null,
      due_at: rental.jadwal_kembali ?? null,
      tolerance_deadline: rental.tolerance_deadline ?? null,
      actual_pickup_at: rental.actual_pickup_at ?? null,
      actual_return_started_at: rental.actual_return_started_at ?? null,
      actual_return_completed_at: rental.actual_return_completed_at ?? null,
      total_amount: typeof rental.total_amount === "number" ? rental.total_amount : null,
      currency_code: textValue(rental.currency_code, 8) || "IDR",
    },
    lines: lines.filter(isObject).slice(0, 50).map((line) => ({
      detail_id: line.detail_penyewaan_id,
      product_name: textValue(line.barang_nama, 120) || null,
      variant_name: textValue(line.varian_nama, 100) || null,
      package_name: textValue(line.paket_nama, 120) || null,
      quantity: typeof line.jumlah === "number" ? line.jumlah : null,
      subtotal: typeof line.subtotal === "number" ? line.subtotal : null,
      assigned_units: (Array.isArray(line.assignments) ? line.assignments : []).filter(isObject).slice(0, 80).map((unit) => ({
        unit_id: unit.unit_barang_id,
        unit_code: textValue(unit.kode_unit, 80),
        assignment_status: textValue(unit.status, 32),
      })),
    })),
    privacy: "Nama, nomor telepon pelanggan, dan rincian referensi pembayaran disaring.",
  };
}

function compactReturnWorkspace(raw: unknown): JsonObject {
  if (!isObject(raw) || !isObject(raw.rental)) throw new Error("ASSISTANT_DOMAIN_RESPONSE_INVALID");
  return {
    rental: {
      rental_id: isUuid(raw.rental.penyewaan_id) ? raw.rental.penyewaan_id : null,
      rental_number: textValue(raw.rental.nomor_penyewaan, 50),
      status: textValue(raw.rental.status, 40),
      start_at: typeof raw.rental.jadwal_mulai === "string" ? raw.rental.jadwal_mulai : null,
      due_at: typeof raw.rental.jadwal_kembali === "string" ? raw.rental.jadwal_kembali : null,
      tolerance_deadline: typeof raw.rental.tolerance_deadline === "string" ? raw.rental.tolerance_deadline : null,
      actual_pickup_at: typeof raw.rental.actual_pickup_at === "string" ? raw.rental.actual_pickup_at : null,
      actual_return_started_at: typeof raw.rental.actual_return_started_at === "string" ? raw.rental.actual_return_started_at : null,
      actual_return_completed_at: typeof raw.rental.actual_return_completed_at === "string" ? raw.rental.actual_return_completed_at : null,
      total_amount: typeof raw.rental.total_amount === "number" ? raw.rental.total_amount : null,
      currency_code: textValue(raw.rental.currency_code, 8) || "IDR",
    },
    units: (Array.isArray(raw.units) ? raw.units : []).filter(isObject).slice(0, 80).map((unit) => ({
      unit_id: isUuid(unit.unit_barang_id) ? unit.unit_barang_id : null,
      unit_code: textValue(unit.kode_unit, 80),
      unit_status: textValue(unit.unit_status, 32),
      condition_summary: textValue(unit.kondisi_ringkas, 160) || null,
      assignment: isObject(unit.assignment) ? { id: unit.assignment.penetapan_unit_id, status: textValue(unit.assignment.status, 32) } : null,
      return: isObject(unit.return) ? {
        received_at: unit.return.diterima_at ?? null,
        condition: textValue(unit.return.kondisi_awal, 120) || null,
        inspection_status: textValue(unit.return.status_pemeriksaan, 32),
        note: textValue(unit.return.catatan, 180) || null,
      } : null,
      inspection: isObject(unit.inspection) ? {
        inspection_id: unit.inspection.pemeriksaan_id,
        result: textValue(unit.inspection.hasil, 40),
        decision: textValue(unit.inspection.keputusan_operasional, 48),
        inspected_at: unit.inspection.diperiksa_at ?? null,
        finding_count: Number(unit.inspection.finding_count) || 0,
        note: textValue(unit.inspection.catatan, 180) || null,
      } : null,
      maintenance: isObject(unit.maintenance) ? {
        maintenance_id: unit.maintenance.perawatan_id,
        type: textValue(unit.maintenance.jenis_perawatan, 80),
        status: textValue(unit.maintenance.status, 32),
        started_at: unit.maintenance.dimulai_at ?? null,
        completed_at: unit.maintenance.selesai_at ?? null,
        cost: typeof unit.maintenance.biaya === "number" ? unit.maintenance.biaya : null,
      } : null,
      readiness_state: textValue(unit.readiness_state, 40),
    })),
    privacy: "Nama dan nomor telepon pelanggan tidak disertakan.",
    limitation: "Readiness state merupakan hasil aturan backend dan bukan observasi fisik baru.",
  };
}

async function buildDailyBrief(
  context: OperationalToolContext,
  readTable: OperationalTableReader,
  readRpc: OperationalRpcReader,
  date: string,
): Promise<JsonObject> {
  const start = zonedDayStart(date, context.timezone);
  const end = zonedDayStart(addDays(date, 1), context.timezone);
  const now = new Date();
  const nowIso = now.toISOString();

  const results = await Promise.allSettled([
    readRpc("admin_get_akasha_smart_booking_summary", { p_usaha_id: context.usahaId }),
    readRpc("admin_list_akasha_smart_bookings", {
      p_usaha_id: context.usahaId, p_status: null, p_pickup_from: date,
      p_pickup_until: addDays(date, 14), p_search: null, p_limit: 10, p_offset: 0,
    }),
    readTable("penyewaan", new URLSearchParams({
      select: "penyewaan_id,nomor_penyewaan,status,jadwal_mulai,jadwal_kembali,tolerance_deadline,actual_pickup_at,actual_return_started_at,actual_return_completed_at,total_amount,currency_code",
      status: "in.(active,return_in_progress)", order: "jadwal_kembali.asc", limit: "200",
    })),
    readTable("unit_barang", new URLSearchParams({
      select: "unit_barang_id,kode_unit,status,barang_id,varian_barang_id,updated_at",
      status: "eq.inspection_pending", order: "updated_at.asc", limit: "50",
    })),
    readTable("perawatan", new URLSearchParams({
      select: "perawatan_id,unit_barang_id,jenis_perawatan,deskripsi_pekerjaan,status,dimulai_at,created_at,updated_at",
      status: "in.(planned,in_progress)", order: "created_at.asc", limit: "50",
    })),
    readRpc("akasha_assistant_inventory_overview", {
      p_usaha_id: context.usahaId, p_search: null, p_catalog_status: "active",
      p_inventory_mode: "serialized", p_unit_status: "all", p_limit: 1, p_offset: 0,
    }),
    readTable("pemberitahuan", new URLSearchParams({
      select: "pemberitahuan_id,jenis,prioritas,judul,sumber_type,sumber_id,action_target,created_at",
      penerima_akun_admin_id: "eq." + context.adminId, dibaca_at: "is.null",
      order: "created_at.desc", limit: "20",
    })),
  ]);

  const state = (index: number, transform: (value: unknown) => unknown) => {
    const result = results[index];
    if (result.status === "rejected") return { state: "unavailable", error: "Sumber tidak dapat dibaca." };
    try { return { state: "complete", data: transform(result.value) }; }
    catch { return { state: "invalid", error: "Format sumber tidak valid." }; }
  };

  const bookingSummary = state(0, (value) => value);
  const bookingQueue = state(1, (value) => compactBookingList(value, 10));
  const rentalQueue = state(2, (value) => {
    const rows = isObject(value) && Array.isArray(value.rows) ? value.rows.filter(isObject) : [];
    const items = rows.map((row) => compactRental(row, now.getTime()));
    const pickups = items.filter((row) => typeof row.start_at === "string" && Date.parse(String(row.start_at)) >= Date.parse(start) && Date.parse(String(row.start_at)) < Date.parse(end));
    const dueReturns = items.filter((row) => typeof row.due_at === "string" && Date.parse(String(row.due_at)) < Date.parse(end));
    return {
      active_total_matching: isObject(value) && typeof value.total === "number" && Number.isSafeInteger(value.total) ? value.total : items.length,
      pickup_on_date: pickups,
      due_or_overdue_returns: dueReturns,
      pickup_count: pickups.length,
      due_or_overdue_return_count: dueReturns.length,
      truncated: isObject(value) && typeof value.total === "number" && Number.isSafeInteger(value.total) ? value.total > rows.length : false,
    };
  });
  const inspectionQueue = state(3, (value) => {
    const rows = isObject(value) && Array.isArray(value.rows) ? value.rows.filter(isObject) : [];
    return {
      total_matching: isObject(value) && Number.isSafeInteger(value.total) ? value.total : rows.length,
      items: rows.slice(0, 15).map((row) => ({ unit_id: row.unit_barang_id, unit_code: textValue(row.kode_unit, 80), status: textValue(row.status, 32), updated_at: row.updated_at ?? null })),
      truncated: rows.length > 15,
    };
  });
  const maintenanceQueue = state(4, (value) => {
    const rows = isObject(value) && Array.isArray(value.rows) ? value.rows.filter(isObject) : [];
    return {
      total_matching: isObject(value) && Number.isSafeInteger(value.total) ? value.total : rows.length,
      items: rows.slice(0, 15).map((row) => ({
        maintenance_id: row.perawatan_id, unit_id: row.unit_barang_id,
        type: textValue(row.jenis_perawatan, 80), description: textValue(row.deskripsi_pekerjaan, 180),
        status: textValue(row.status, 32), created_at: row.created_at ?? null,
      })),
      truncated: rows.length > 15,
    };
  });
  const inventory = state(5, (value) => {
    if (!isObject(value) || !isObject(value.summary)) throw new Error("invalid");
    const summary = value.summary;
    return {
      active_products: Number(summary.active_products) || 0,
      ready_units: Number(summary.ready_units) || 0,
      rented_units: Number(summary.rented_units) || 0,
      inspection_pending_units: Number(summary.inspection_pending_units) || 0,
      maintenance_units: Number(summary.maintenance_units) || 0,
      damaged_units: Number(summary.damaged_units) || 0,
      lost_units: Number(summary.lost_units) || 0,
      inactive_units_excluded: Number(summary.inactive_units) || 0,
      as_of: typeof value.as_of === "string" ? value.as_of : null,
    };
  });
  const notifications = state(6, (value) => {
    const rows = isObject(value) && Array.isArray(value.rows) ? value.rows.filter(isObject) : [];
    return {
      unread_count: isObject(value) && Number.isSafeInteger(value.total) ? value.total : rows.length,
      items: rows.slice(0, 10).map((row) => ({
        notification_id: row.pemberitahuan_id, type: textValue(row.jenis, 60),
        priority: textValue(row.prioritas, 24), title: textValue(row.judul, 140),
        source_type: textValue(row.sumber_type, 60) || null, source_id: isUuid(row.sumber_id) ? row.sumber_id : null,
        action_target: textValue(row.action_target, 180) || null, created_at: row.created_at ?? null,
      })),
    };
  });

  return {
    date, timezone: context.timezone, generated_at: nowIso,
    sections: {
      smart_booking_summary: bookingSummary,
      smart_booking_pickup_queue: bookingQueue,
      rental_pickup_and_return: rentalQueue,
      inspection_queue: inspectionQueue,
      maintenance_queue: maintenanceQueue,
      inventory_capacity: inventory,
      unread_notifications: notifications,
    },
    sources: results.map((result, index) => ({
      source: ["Smart Booking summary","Smart Booking list","Rental queue","Inspection queue","Maintenance queue","Inventory overview","Admin notifications"][index],
      state: result.status === "fulfilled" ? "read" : "unavailable",
      as_of: nowIso,
    })),
    limitations: [
      "Smart Booking adalah permintaan dan tidak mengunci stok.",
      "Availability merupakan proyeksi, bukan jaminan; validasi akhir harus dilakukan workflow checkout.",
      "Database tidak membuktikan kondisi fisik unit; inspeksi membutuhkan petugas.",
      "Perawatan completed tidak otomatis berarti unit ready.",
      "Setiap bagian menampilkan status sumber; unavailable bukan berarti tidak ada pekerjaan.",
    ],
    navigation: {
      smart_booking: "/reservasi", rentals: "/penyewaan", returns: "/pengembalian",
      inspections: "/pemeriksaan", maintenance: "/perawatan", inventory: "/inventaris",
      notifications: "/pemberitahuan",
    },
  };
}

export async function executeOperationalTool(input: {
  name: string;
  args: JsonObject;
  context: OperationalToolContext;
  readTable: OperationalTableReader;
  readRpc: OperationalRpcReader;
}): Promise<unknown> {
  const { name, args, context, readTable, readRpc } = input;
  const now = new Date();
  const nowIso = now.toISOString();
  const nowMs = now.getTime();

  if (name === "get_daily_operational_brief") {
    ensureKeys(args, ["date"]);
    const date = checkedDate(args.date, localDate(now, context.timezone));
    return await buildDailyBrief(context, readTable, readRpc, date!);
  }

  if (name === "list_rentals") {
    ensureKeys(args, ["status","date_from","date_until","search","limit","offset"]);
    const status = args.status === undefined ? "all" : args.status;
    if (!["all","active","return_in_progress","completed","cancelled"].includes(String(status))) throw new Error("TOOL_ARGUMENTS_INVALID");
    const from = checkedDate(args.date_from);
    const until = checkedDate(args.date_until);
    if (from && until && from > until) throw new Error("TOOL_ARGUMENTS_INVALID");
    const search = checkedSearch(args.search);
    const pageLimit = checkedLimit(args.limit, 20, 50);
    const pageOffset = checkedOffset(args.offset);
    const params = new URLSearchParams({
      select: "penyewaan_id,nomor_penyewaan,status,jadwal_mulai,jadwal_kembali,tolerance_deadline,actual_pickup_at,actual_return_started_at,actual_return_completed_at,total_amount,currency_code,created_at,updated_at",
      order: "jadwal_mulai.desc,created_at.desc", limit: String(pageLimit), offset: String(pageOffset),
    });
    if (status !== "all") params.set("status", "eq." + status);
    if (from) params.set("jadwal_mulai", "gte." + zonedDayStart(from, context.timezone));
    if (until) params.set("and", "(jadwal_mulai.lt." + zonedDayStart(addDays(until,1), context.timezone) + ")");
    if (search) params.set("nomor_penyewaan", "ilike.*" + search.replace(/[,*%()]/g," ") + "*");
    const result = await readTable("penyewaan", params);
    return {
      total: result.total, limit: pageLimit, offset: pageOffset,
      has_more: pageOffset + result.rows.length < result.total,
      items: result.rows.map((row) => compactRental(row, nowMs)),
      source: "penyewaan", as_of: nowIso, timezone: context.timezone,
    };
  }

  if (name === "get_rental_operational_detail") {
    ensureKeys(args, ["rental_id"]);
    if (!isUuid(args.rental_id)) throw new Error("TOOL_ARGUMENTS_INVALID");
    const raw = await readRpc("get_operational_rental_workspace", { p_usaha_id: context.usahaId, p_penyewaan_id: args.rental_id });
    return compactRentalWorkspace(raw);
  }

  if (name === "list_return_queue") {
    ensureKeys(args, ["due_state","search","limit","offset"]);
    const dueState = args.due_state === undefined ? "all" : args.due_state;
    if (!["all","not_due","due","late_within_tolerance","tolerance_expired"].includes(String(dueState))) throw new Error("TOOL_ARGUMENTS_INVALID");
    const search = checkedSearch(args.search);
    const pageLimit = checkedLimit(args.limit, 20, 50);
    const pageOffset = checkedOffset(args.offset);
    const params = new URLSearchParams({
      select: "penyewaan_id,nomor_penyewaan,status,jadwal_mulai,jadwal_kembali,tolerance_deadline,actual_return_completed_at,updated_at",
      status: "in.(active,return_in_progress)", order: "jadwal_kembali.asc", limit: "200",
    });
    if (search) params.set("nomor_penyewaan", "ilike.*" + search.replace(/[,*%()]/g," ") + "*");
    const result = await readTable("penyewaan", params);
    const items = result.rows.map((row) => {
      const dueAt = typeof row.jadwal_kembali === "string" ? Date.parse(row.jadwal_kembali) : NaN;
      const toleranceAt = typeof row.tolerance_deadline === "string" ? Date.parse(row.tolerance_deadline) : NaN;
      let state = "not_due";
      if (row.actual_return_completed_at) state = "completed";
      else if (Number.isFinite(dueAt) && dueAt <= nowMs) {
        if (!Number.isFinite(toleranceAt)) state = "due";
        else state = toleranceAt >= nowMs ? "late_within_tolerance" : "tolerance_expired";
      }
      return { ...compactRental(row, nowMs), due_state: state };
    }).filter((row) => dueState === "all" || row.due_state === dueState);
    const page = items.slice(pageOffset, pageOffset + pageLimit);
    return {
      total_matching: items.length, source_total_active_rentals: result.total,
      limit: pageLimit, offset: pageOffset, has_more: pageOffset + page.length < items.length || result.total > result.rows.length,
      items: page, source: "penyewaan", as_of: nowIso, timezone: context.timezone,
      note: "Pengembalian dinyatakan lengkap hanya bila actual_return_completed_at tercatat. Daftar ini tidak membuktikan kondisi fisik.",
    };
  }

  if (name === "get_return_operational_detail") {
    ensureKeys(args, ["rental_id"]);
    if (!isUuid(args.rental_id)) throw new Error("TOOL_ARGUMENTS_INVALID");
    const raw = await readRpc("get_operational_return_workspace", { p_usaha_id: context.usahaId, p_penyewaan_id: args.rental_id });
    return compactReturnWorkspace(raw);
  }

  if (name === "list_inspection_queue") {
    ensureKeys(args, ["search","limit","offset"]);
    const search = checkedSearch(args.search);
    const pageLimit = checkedLimit(args.limit,20,50);
    const pageOffset = checkedOffset(args.offset);
    const units = await readTable("unit_barang", new URLSearchParams({
      select: "unit_barang_id,kode_unit,barang_id,varian_barang_id,status,updated_at",
      status: "eq.inspection_pending", order: "updated_at.asc", limit: "200",
    }));
    const ids = units.rows.map((row) => row.unit_barang_id).filter(isUuid);
    if (!ids.length) return { total: 0, limit: pageLimit, offset: pageOffset, has_more: false, items: [], source: ["unit_barang","detail_pengembalian"], as_of: nowIso };
    const details = await readTable("detail_pengembalian", new URLSearchParams({
      select: "detail_pengembalian_id,pengembalian_id,unit_barang_id,diterima_at,status_pemeriksaan,updated_at",
      unit_barang_id: "in.(" + ids.join(",") + ")",
      status_pemeriksaan: "in.(pending,in_progress)", order: "diterima_at.asc", limit: "200",
    }));
    const pendingIds = new Set(details.rows.map((row) => row.unit_barang_id));
    const productIds = Array.from(new Set(units.rows.filter((row) => pendingIds.has(row.unit_barang_id)).map((row) => row.barang_id).filter(isUuid)));
    const variantIds = Array.from(new Set(units.rows.filter((row) => pendingIds.has(row.unit_barang_id)).map((row) => row.varian_barang_id).filter(isUuid)));
    const [products, variants] = await Promise.all([
      productIds.length ? readTable("barang", new URLSearchParams({ select: "barang_id,nama", barang_id: "in.(" + productIds.join(",") + ")", limit: "200" })) : Promise.resolve({rows:[],total:0}),
      variantIds.length ? readTable("varian_barang", new URLSearchParams({ select: "varian_barang_id,nama", varian_barang_id: "in.(" + variantIds.join(",") + ")", limit: "200" })) : Promise.resolve({rows:[],total:0}),
    ]);
    const productMap = new Map(products.rows.map((row) => [String(row.barang_id), textValue(row.nama,120)]));
    const variantMap = new Map(variants.rows.map((row) => [String(row.varian_barang_id), textValue(row.nama,100)]));
    const rows = units.rows.filter((row) => pendingIds.has(row.unit_barang_id)).map((row) => {
      const latest = details.rows.filter((item) => item.unit_barang_id === row.unit_barang_id)
        .sort((a,b) => String(b.diterima_at).localeCompare(String(a.diterima_at)))[0];
      return {
        unit_id: row.unit_barang_id, unit_code: textValue(row.kode_unit,80),
        product: productMap.get(String(row.barang_id)) ?? null,
        variant: row.varian_barang_id ? variantMap.get(String(row.varian_barang_id)) ?? null : null,
        unit_status: textValue(row.status,32),
        return_detail_id: latest?.detail_pengembalian_id ?? null,
        returned_at: latest?.diterima_at ?? null,
        inspection_status: textValue(latest?.status_pemeriksaan,32),
        unit_updated_at: row.updated_at ?? null,
      };
    }).filter((row) => !search || (row.unit_code + " " + (row.product ?? "") + " " + (row.variant ?? "")).toLocaleLowerCase("id").includes(search.toLocaleLowerCase("id")));
    const page = rows.slice(pageOffset,pageOffset+pageLimit);
    return { total: rows.length, limit: pageLimit, offset: pageOffset, has_more: pageOffset+page.length<rows.length || units.total>units.rows.length, items: page, source: ["unit_barang","detail_pengembalian","barang","varian_barang"], as_of: nowIso };
  }

  if (name === "get_inspection_detail") {
    ensureKeys(args, ["inspection_id"]);
    if (!isUuid(args.inspection_id)) throw new Error("TOOL_ARGUMENTS_INVALID");
    const result = await readTable("pemeriksaan", new URLSearchParams({
      select: "pemeriksaan_id,unit_barang_id,detail_pengembalian_id,diperiksa_at,hasil,kelengkapan_status,keputusan_operasional,catatan,updated_at",
      pemeriksaan_id: "eq." + args.inspection_id, limit: "1",
    }));
    if (!result.rows.length) return { found: false, source: "pemeriksaan" };
    const row = result.rows[0];
    const [findings, unit] = await Promise.all([
      readTable("temuan_pemeriksaan", new URLSearchParams({
        select: "jenis_temuan,deskripsi,tingkat,status_tindak_lanjut,nominal_potensi_biaya,currency_code",
        pemeriksaan_id: "eq." + args.inspection_id, order: "created_at.asc", limit: "50",
      })),
      readTable("unit_barang", new URLSearchParams({
        select: "unit_barang_id,kode_unit,status,barang_id,varian_barang_id",
        unit_barang_id: "eq." + row.unit_barang_id, limit: "1",
      })),
    ]);
    return {
      found: true,
      inspection: {
        id: row.pemeriksaan_id, result: textValue(row.hasil,40),
        completeness: textValue(row.kelengkapan_status,40),
        operational_decision: textValue(row.keputusan_operasional,48),
        inspected_at: row.diperiksa_at ?? null, note: textValue(row.catatan,220) || null,
      },
      unit: unit.rows[0] ? {
        id: unit.rows[0].unit_barang_id, code: textValue(unit.rows[0].kode_unit,80), status: textValue(unit.rows[0].status,32),
      } : null,
      findings: findings.rows.map((item) => ({
        type: textValue(item.jenis_temuan,60), description: textValue(item.deskripsi,240),
        severity: textValue(item.tingkat,24), follow_up_status: textValue(item.status_tindak_lanjut,40),
        potential_cost: typeof item.nominal_potensi_biaya === "number" ? item.nominal_potensi_biaya : null,
        currency: textValue(item.currency_code,8) || "IDR",
      })),
      sources: ["pemeriksaan","temuan_pemeriksaan","unit_barang"], as_of: nowIso,
      note: "AI merangkum catatan pemeriksaan petugas dan tidak membuat observasi fisik.",
    };
  }

  if (name === "list_maintenance_queue" || name === "get_maintenance_detail") {
    if (name === "list_maintenance_queue") ensureKeys(args, ["status","search","limit","offset"]);
    else ensureKeys(args, ["maintenance_id"]);
    const id = name === "get_maintenance_detail" ? args.maintenance_id : null;
    if (id !== null && !isUuid(id)) throw new Error("TOOL_ARGUMENTS_INVALID");
    const status = name === "list_maintenance_queue" ? (args.status ?? "all") : "all";
    if (!["all","planned","in_progress","completed"].includes(String(status))) throw new Error("TOOL_ARGUMENTS_INVALID");
    const search = checkedSearch(args.search);
    const pageLimit = name === "get_maintenance_detail" ? 1 : checkedLimit(args.limit,20,50);
    const pageOffset = name === "get_maintenance_detail" ? 0 : checkedOffset(args.offset);
    const params = new URLSearchParams({
      select: "perawatan_id,unit_barang_id,pemeriksaan_id,jenis_perawatan,deskripsi_pekerjaan,status,dimulai_at,selesai_at,biaya,currency_code,pelaksana,catatan,created_at,updated_at",
      order: "created_at.desc", limit: String(pageLimit), offset: String(pageOffset),
    });
    if (id) params.set("perawatan_id","eq."+id);
    else params.set("status", status === "all" ? "in.(planned,in_progress)" : "eq."+status);
    const rows = await readTable("perawatan",params);
    const unitIds = Array.from(new Set(rows.rows.map((row) => row.unit_barang_id).filter(isUuid)));
    const [units, events] = await Promise.all([
      unitIds.length ? readTable("unit_barang",new URLSearchParams({
        select: "unit_barang_id,kode_unit,status,barang_id,varian_barang_id",
        unit_barang_id: "in.("+unitIds.join(",")+")",limit:"100",
      })) : Promise.resolve({rows:[],total:0}),
      rows.rows.length ? readTable("riwayat_unit",new URLSearchParams({
        select: "sumber_id,jenis_kejadian,terjadi_at,catatan",sumber_type:"eq.perawatan",
        sumber_id: "in.("+rows.rows.map((row)=>String(row.perawatan_id)).join(",")+")",
        jenis_kejadian: "in.(maintenance_verification_passed,maintenance_verification_failed)",
        order:"terjadi_at.desc",limit:"100",
      })) : Promise.resolve({rows:[],total:0}),
    ]);
    const unitMap = new Map(units.rows.map((row)=>[String(row.unit_barang_id),row]));
    const eventMap = new Map<string,JsonObject>();
    for (const event of events.rows) if (!eventMap.has(String(event.sumber_id))) eventMap.set(String(event.sumber_id),event);
    const mapped = rows.rows.map((row)=>{
      const unit = unitMap.get(String(row.unit_barang_id));
      const event = eventMap.get(String(row.perawatan_id));
      return {
        maintenance_id: row.perawatan_id, type: textValue(row.jenis_perawatan,80),
        description: textValue(row.deskripsi_pekerjaan,240), status:textValue(row.status,32),
        started_at:row.dimulai_at??null,completed_at:row.selesai_at??null,
        cost:typeof row.biaya==="number"?row.biaya:null,currency:textValue(row.currency_code,8)||"IDR",
        executor:textValue(row.pelaksana,100)||null,note:textValue(row.catatan,180)||null,
        created_at:row.created_at??null,updated_at:row.updated_at??null,
        unit:unit?{id:unit.unit_barang_id,code:textValue(unit.kode_unit,80),status:textValue(unit.status,32)}:null,
        readiness_verification: event ? {
          result: event.jenis_kejadian==="maintenance_verification_passed"?"passed":"failed",
          occurred_at:event.terjadi_at??null,note:textValue(event.catatan,160)||null,
        } : null,
        inspection_id: isUuid(row.pemeriksaan_id)?row.pemeriksaan_id:null,
      };
    }).filter((row)=>!search || (row.type+" "+row.description+" "+(row.unit?.code??"")).toLocaleLowerCase("id").includes(search.toLocaleLowerCase("id")));
    if (id) return mapped[0] ? {found:true,...mapped[0],source:"perawatan/riwayat_unit",as_of:nowIso} : {found:false,source:"perawatan"};
    return {
      total:rows.total,limit:pageLimit,offset:pageOffset,
      has_more:pageOffset+rows.rows.length<rows.total,items:mapped,
      source:["perawatan","unit_barang","riwayat_unit"],as_of:nowIso,
      note:"Pekerjaan completed belum tentu readiness verification passed.",
    };
  }

  if (name === "get_inventory_unit_detail" || name === "list_inventory_attention_queue") {
    if (name === "get_inventory_unit_detail") ensureKeys(args, ["unit_id","search"]);
    else ensureKeys(args, ["status","search","limit","offset"]);
    const unitId = name==="get_inventory_unit_detail" ? args.unit_id : null;
    if (unitId!==null && unitId!==undefined && unitId!=="" && !isUuid(unitId)) throw new Error("TOOL_ARGUMENTS_INVALID");
    const status = name==="list_inventory_attention_queue" ? (args.status??"all") : "all";
    if (!["all","inspection_pending","maintenance","damaged","lost"].includes(String(status))) throw new Error("TOOL_ARGUMENTS_INVALID");
    const search = checkedSearch(args.search);
    const pageLimit=name==="get_inventory_unit_detail"?1:checkedLimit(args.limit,20,50);
    const pageOffset=name==="get_inventory_unit_detail"?0:checkedOffset(args.offset);
    const params = new URLSearchParams({
      select:"unit_barang_id,kode_unit,barang_id,varian_barang_id,lokasi_id,status,kondisi_ringkas,tanggal_diperoleh,updated_at",
      order:"updated_at.desc",limit:String(pageLimit),offset:String(pageOffset),
    });
    if (unitId) params.set("unit_barang_id","eq."+unitId);
    else if (name==="get_inventory_unit_detail") {
      if (!search) throw new Error("TOOL_ARGUMENTS_INVALID");
      params.set("kode_unit","ilike.*"+search.replace(/[,*%()]/g," ")+"*");
    } else params.set("status",status==="all"?"in.(inspection_pending,maintenance,damaged,lost)":"eq."+status);
    const rows=await readTable("unit_barang",params);
    const productIds=Array.from(new Set(rows.rows.map((row)=>row.barang_id).filter(isUuid)));
    const variantIds=Array.from(new Set(rows.rows.map((row)=>row.varian_barang_id).filter(isUuid)));
    const locationIds=Array.from(new Set(rows.rows.map((row)=>row.lokasi_id).filter(isUuid)));
    const [products,variants,locations]=await Promise.all([
      productIds.length?readTable("barang",new URLSearchParams({select:"barang_id,nama,status",barang_id:"in.("+productIds.join(",")+")",limit:"100"})):Promise.resolve({rows:[],total:0}),
      variantIds.length?readTable("varian_barang",new URLSearchParams({select:"varian_barang_id,nama,status",varian_barang_id:"in.("+variantIds.join(",")+")",limit:"100"})):Promise.resolve({rows:[],total:0}),
      locationIds.length?readTable("lokasi",new URLSearchParams({select:"lokasi_id,nama",lokasi_id:"in.("+locationIds.join(",")+")",limit:"100"})):Promise.resolve({rows:[],total:0}),
    ]);
    const productMap=new Map(products.rows.map((row)=>[String(row.barang_id),row]));
    const variantMap=new Map(variants.rows.map((row)=>[String(row.varian_barang_id),row]));
    const locationMap=new Map(locations.rows.map((row)=>[String(row.lokasi_id),textValue(row.nama,100)]));
    const items=rows.rows.map((row)=>{
      const product=productMap.get(String(row.barang_id));
      const variant=variantMap.get(String(row.varian_barang_id));
      return {
        unit_id:row.unit_barang_id,unit_code:textValue(row.kode_unit,80),
        product:product?textValue(product.nama,120):null,product_status:product?textValue(product.status,24):null,
        variant:variant?textValue(variant.nama,100):null,variant_status:variant?textValue(variant.status,24):null,
        status:textValue(row.status,32),condition_summary:textValue(row.kondisi_ringkas,160)||null,
        location:row.lokasi_id?locationMap.get(String(row.lokasi_id))??null:null,
        acquired_date:isDateOnly(row.tanggal_diperoleh)?row.tanggal_diperoleh:null,updated_at:row.updated_at??null,
      };
    });
    if (name==="get_inventory_unit_detail") return items[0]?{found:true,unit:items[0],source:"unit_barang",as_of:nowIso}:{found:false,source:"unit_barang"};
    return {total:rows.total,limit:pageLimit,offset:pageOffset,has_more:pageOffset+items.length<rows.total,items,source:["unit_barang","barang","varian_barang","lokasi"],as_of:nowIso,note:"Inactive dan sold tidak termasuk antrean perhatian aktif."};
  }

  if (name==="get_notification_digest") {
    ensureKeys(args,["limit"]);
    const pageLimit=checkedLimit(args.limit,20,50);
    const rows=await readTable("pemberitahuan",new URLSearchParams({
      select:"pemberitahuan_id,jenis,prioritas,judul,sumber_type,sumber_id,action_type,action_target,created_at",
      penerima_akun_admin_id:"eq."+context.adminId,dibaca_at:"is.null",
      order:"created_at.desc",limit:String(pageLimit),
    }));
    return {
      unread_total:rows.total,returned:rows.rows.length,has_more:rows.total>rows.rows.length,
      items:rows.rows.map((row)=>({
        id:row.pemberitahuan_id,type:textValue(row.jenis,60),priority:textValue(row.prioritas,24),
        title:textValue(row.judul,140),source_type:textValue(row.sumber_type,60)||null,
        source_id:isUuid(row.sumber_id)?row.sumber_id:null,action_type:textValue(row.action_type,48)||null,
        action_target:textValue(row.action_target,180)||null,created_at:row.created_at??null,
      })),
      source:"pemberitahuan",as_of:nowIso,
      note:"Notifikasi hanya dibaca dan tidak ditandai selesai/dibaca oleh AI.",
    };
  }

  if (name==="get_smart_booking_detail") {
    ensureKeys(args,["smart_booking_id"]);
    if (!isUuid(args.smart_booking_id)) throw new Error("TOOL_ARGUMENTS_INVALID");
    const raw=await readRpc("admin_get_akasha_smart_booking",{p_smart_booking_id:args.smart_booking_id});
    const estimate = await estimateSmartBookingTotal(raw, readTable as ModuleTableReader);
    return compactBooking(raw, estimate);
  }

  if (name==="get_smart_booking_calendar") {
    ensureKeys(args,["date_from","date_until","selected_date"]);
    const from=checkedDate(args.date_from);
    const until=checkedDate(args.date_until);
    const selected=checkedDate(args.selected_date);
    if (!from || !until || from>until || (selected && (selected<from || selected>until))) throw new Error("TOOL_ARGUMENTS_INVALID");
    return await readRpc("admin_get_akasha_smart_booking_calendar",{
      p_date_from:from,p_date_until:until,p_selected_date:selected,p_usaha_id:context.usahaId,
    });
  }

  if (name==="list_smart_booking_pending_actions") {
    ensureKeys(args,["pickup_from","pickup_until","limit","offset"]);
    const from=checkedDate(args.pickup_from);
    const until=checkedDate(args.pickup_until);
    if (from && until && from>until) throw new Error("TOOL_ARGUMENTS_INVALID");
    const pageLimit=checkedLimit(args.limit,10,10);
    const pageOffset=checkedOffset(args.offset);
    const pendingStates=["received","reviewing","customer_action_required","change_requested","cancellation_pending","ready_for_checkout"];
    const results=await Promise.all(pendingStates.map((status)=>readRpc("admin_list_akasha_smart_bookings",{
      p_usaha_id:context.usahaId,p_status:status,p_pickup_from:from,p_pickup_until:until,
      p_search:null,p_limit:pageLimit,p_offset:pageOffset,
    })));
    const pages=results.map((raw)=>compactBookingList(raw,pageLimit));
    const allItems=pages.flatMap((page)=>page.items as JsonObject[]);
    const statusPriority=new Map(pendingStates.map((status,index)=>[status,index]));
    allItems.sort((a,b)=>{
      const statusDelta=(statusPriority.get(String(a.workflow_status))??99)-(statusPriority.get(String(b.workflow_status))??99);
      if(statusDelta!==0)return statusDelta;
      return String(a.pickup_date??"9999-12-31").localeCompare(String(b.pickup_date??"9999-12-31"));
    });
    const total=pages.reduce((sum,page)=>sum+(Number(page.total)||0),0);
    return {
      total,limit:pageLimit,offset:pageOffset,
      has_more:pages.some((page)=>page.has_more===true)||allItems.length>pageLimit,
      items:allItems.slice(0,pageLimit),
      pending_action_states:pendingStates,
      source:"admin_list_akasha_smart_bookings",
      note:"Setiap status diambil terpisah agar antrean pending tidak tertutup booking fulfilled, cancelled, atau expired.",
    };
  }

  return null;
}

export function isOperationalTool(name: string): boolean {
  return OPERATIONAL_TOOL_DEFINITIONS.some((tool)=>tool.name===name);
}
