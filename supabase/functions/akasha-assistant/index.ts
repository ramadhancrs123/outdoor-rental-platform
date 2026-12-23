import { buildAssistantSystemPrompt, assistantOutputTokenBudget, inferRequiredDomainTool, normalizeAdminFacingAnswer, resolveAssistantDetailLevel, selectAssistantToolNames, type AssistantDetailLevel, type RequiredDomainTool } from "./assistant-policy.ts";
import { OPERATIONAL_TOOL_DEFINITIONS, executeOperationalTool, isOperationalTool } from "./operational-tools.ts";
import { MODULE_TOOL_DEFINITIONS, executeModuleTool, isModuleTool } from "./module-tools.ts";
import {
  isConversationMode,
  isObject,
  isProviderId,
  isSafeModelId,
  isUuid,
  normalizeGeminiCompletion,
  normalizeGeminiModel,
  normalizeOpenRouterCompletion,
  normalizeOpenRouterModel,
  normalizeUserMessage,
  type ConversationMode,
  type NormalizedModel,
  type NormalizedToolCall,
  type ProviderId,
} from "./contracts.ts";

type JsonObject = Record<string, unknown>;
type AdminContext = { authUserId: string; adminId: string; usahaId: string; usahaName: string; timezone: string; defaultToleranceHours: number | null; accessToken: string; requestId: string; conversationId: string | null; assistantActionResults: JsonObject[] };
type DomainReadResource = "barang" | "varian_barang" | "unit_barang" | "lokasi" | "v_admin_unit_history" | "penyewaan" | "detail_pengembalian" | "pemeriksaan" | "temuan_pemeriksaan" | "perawatan" | "pemberitahuan" | "riwayat_unit" | "kategori_barang" | "paket_sewa" | "komponen_paket" | "tarif_sewa" | "penyewa" | "pemasok" | "pembelian" | "detail_pembelian" | "penerimaan_pembelian" | "detail_penerimaan_pembelian" | "penjualan" | "reservasi" | "permintaan_sewa" | "promosi_katalog" | "promosi_paket_sewa" | "program_loyalitas" | "kebijakan_diskon_checkout" | "akun_keuangan" | "testimoni";
type DomainRpcName =
  | "admin_get_akasha_smart_booking_summary"
  | "admin_list_akasha_smart_bookings"
  | "admin_get_akasha_smart_booking_availability"
  | "admin_get_akasha_smart_booking_conversion"
  | "akasha_assistant_predict_booking_availability"
  | "akasha_assistant_inventory_overview"
  | "akasha_assistant_procurement_evidence"
  | "inventory_product_overview"
  | "get_operational_rental_workspace"
  | "get_operational_return_workspace"
  | "admin_get_akasha_smart_booking"
  | "admin_get_akasha_smart_booking_calendar"
  | "finance_account_summary"
  | "finance_dashboard_analytics"
  | "finance_transaction_page"
  | "finance_payment_page"
  | "finance_expense_page"
  | "get_operational_cash_policy"
  | "finance_summary"
  | "finance_expense_analysis"
  | "finance_recorded_income_by_product"
  | "finance_recorded_income_by_unit"
  | "finance_retail_analysis"
  | "finance_reconciliation"
  | "akasha_assistant_spreadsheet_sync_status"
  | "akasha_assistant_create_action_proposal"
  | "admin_create_akasha_smart_booking_from_assistant"
  | "admin_update_akasha_smart_booking_items_from_assistant";
type RpcName =
  | "akasha_assistant_get_settings"
  | "akasha_assistant_set_settings"
  | "akasha_assistant_open_conversation"
  | "akasha_assistant_list_conversations"
  | "akasha_assistant_list_messages"
  | "akasha_assistant_save_message"
  | "akasha_assistant_record_usage"
  | "akasha_assistant_delete_conversation";

type ProviderConfig = { apiKey: string | null; configured: boolean };

const MAX_REQUEST_BYTES = 32_000;
const MAX_UPSTREAM_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_CONTEXT_CHARS = 36_000;
const MAX_HISTORY_MESSAGES = 32;
const MAX_TOOL_ROUNDS = 4;
const MAX_TOOL_CALLS_PER_TURN = 6;
const MAX_TOOL_RESULT_CHARS = 18_000;
const PROVIDER_TIMEOUT_MS = 45_000;
const PROVIDER_TOOL_CALL_TIMEOUT_MS = 60_000;
const CATALOG_TIMEOUT_MS = 18_000;

const corsHeaders = {
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-request-id",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin",
};

class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function text(value: unknown, max = 200): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

const restrictedOrigins = new Set([
  "https://akasha-outdoor.vercel.app",
  "https://rental-web-din-media.vercel.app",
  "http://localhost:5173",
  "http://localhost:3000",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:3000",
]);

function isAllowedOrigin(origin: string): boolean {
  if (restrictedOrigins.has(origin)) return true;
  return /^https:\/\/outdoor-rental-platform(?:-[a-z0-9-]+)?(?:-din-media)?\.vercel\.app$/.test(origin);
}

function response(body: JsonObject, status: number, origin: string): Response {
  const headers = new Headers({
    ...corsHeaders,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
    Pragma: "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  if (origin && isAllowedOrigin(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return new Response(JSON.stringify(body), { status, headers });
}

function getServiceKey(): string {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (typeof parsed.default === "string" && parsed.default.length > 20) return parsed.default;
    } catch {
      // Fall back only to the legacy server-side secret below.
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

function getProviderConfig(provider: ProviderId): ProviderConfig {
  const apiKey = provider === "gemini"
    ? Deno.env.get("AKASHA_GEMINI_API_KEY") ?? ""
    : Deno.env.get("AKASHA_OPENROUTER_API_KEY") ?? "";
  return { apiKey: apiKey || null, configured: apiKey.length > 0 };
}

function supabaseEnvironment(): { url: string; serviceKey: string } {
  const url = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
  const serviceKey = getServiceKey();
  if (!url || !serviceKey) throw new HttpError(503, "ASSISTANT_BACKEND_NOT_CONFIGURED");
  return { url, serviceKey };
}

function serviceHeaders(serviceKey: string): HeadersInit {
  return {
    apikey: serviceKey,
    Authorization: "Bearer " + serviceKey,
    "Content-Type": "application/json",
  };
}

async function readJson(responseValue: Response): Promise<unknown> {
  const declaredLength = Number(responseValue.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_UPSTREAM_RESPONSE_BYTES) {
    await responseValue.body?.cancel();
    throw new HttpError(502, "UPSTREAM_RESPONSE_TOO_LARGE");
  }
  if (!responseValue.body) return null;

  const reader = responseValue.body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let received = 0;
  let raw = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      received += chunk.value.byteLength;
      if (received > MAX_UPSTREAM_RESPONSE_BYTES) {
        await reader.cancel();
        throw new HttpError(502, "UPSTREAM_RESPONSE_TOO_LARGE");
      }
      parts.push(decoder.decode(chunk.value, { stream: true }));
    }
    parts.push(decoder.decode());
    raw = parts.join("");
  } finally {
    reader.releaseLock();
  }
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

async function callDatabase<T>(
  url: string,
  serviceKey: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  let result: Response;
  try {
    const headers = new Headers(serviceHeaders(serviceKey));
    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    result = await fetch(url + path, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(12_000),
    });
  } catch {
    throw new HttpError(503, "ASSISTANT_DATABASE_UNAVAILABLE");
  }

  const payload = await readJson(result);
  if (!result.ok) {
    const databaseCode = isObject(payload) && typeof payload.code === "string" ? payload.code : "";
    if (result.status === 400) throw new HttpError(400, "ASSISTANT_DATABASE_VALIDATION_FAILED");
    if (result.status === 401 || result.status === 403) throw new HttpError(403, "ASSISTANT_DATABASE_ACCESS_DENIED");
    console.error("Akasha Assistant database request failed", databaseCode || "HTTP_" + result.status);
    throw new HttpError(503, "ASSISTANT_DATABASE_UNAVAILABLE");
  }
  return payload as T;
}

async function callRpc<T>(
  env: { url: string; serviceKey: string },
  name: RpcName,
  args: JsonObject,
): Promise<T> {
  return await callDatabase<T>(
    env.url,
    env.serviceKey,
    "/rest/v1/rpc/" + name,
    { method: "POST", body: JSON.stringify(args) },
  );
}

function getPublicApiKey(): string {
  const raw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (typeof parsed.default === "string" && parsed.default.length > 20) return parsed.default;
    } catch {
      // Continue to legacy publishable/anon variables below.
    }
  }
  return Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ??
    Deno.env.get("SUPABASE_ANON_KEY") ??
    "";
}

async function callUserRpc<T>(
  env: { url: string },
  context: AdminContext,
  name: DomainRpcName,
  args: JsonObject,
): Promise<T> {
  const apiKey = getPublicApiKey();
  if (!apiKey) throw new HttpError(503, "ASSISTANT_DOMAIN_BACKEND_NOT_CONFIGURED");

  let result: Response;
  try {
    result = await fetch(env.url + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: {
        apikey: apiKey,
        Authorization: "Bearer " + context.accessToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new HttpError(503, "ASSISTANT_DOMAIN_READ_FAILED");
  }

  const payload = await readJson(result);
  if (!result.ok) {
    const code = isObject(payload) && typeof payload.code === "string" ? payload.code : "";
    if (result.status === 401 || result.status === 403) {
      throw new HttpError(403, "ASSISTANT_DOMAIN_ACCESS_DENIED");
    }
    if (result.status === 400) throw new HttpError(400, "ASSISTANT_DOMAIN_QUERY_INVALID");
    console.error("Akasha Assistant domain read failed", name, code || "HTTP_" + result.status);
    throw new HttpError(503, "ASSISTANT_DOMAIN_READ_FAILED");
  }
  return payload as T;
}

async function callUserSelect<T>(
  env: { url: string },
  context: AdminContext,
  resource: DomainReadResource,
  params: URLSearchParams,
): Promise<{ rows: T[]; total: number }> {
  const apiKey = getPublicApiKey();
  if (!apiKey) throw new HttpError(503, "ASSISTANT_DOMAIN_BACKEND_NOT_CONFIGURED");
  params.set("usaha_id", "eq." + context.usahaId);

  let result: Response;
  try {
    result = await fetch(env.url + "/rest/v1/" + resource + "?" + params.toString(), {
      method: "GET",
      headers: {
        apikey: apiKey,
        Authorization: "Bearer " + context.accessToken,
        Prefer: "count=exact",
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new HttpError(503, "ASSISTANT_DOMAIN_READ_FAILED");
  }

  const payload = await readJson(result);
  if (!result.ok) {
    const code = isObject(payload) && typeof payload.code === "string" ? payload.code : "";
    if (result.status === 401 || result.status === 403) {
      throw new HttpError(403, "ASSISTANT_DOMAIN_ACCESS_DENIED");
    }
    if (result.status === 400) throw new HttpError(400, "ASSISTANT_DOMAIN_QUERY_INVALID");
    console.error("Akasha Assistant domain table read failed", resource, code || "HTTP_" + result.status);
    throw new HttpError(503, "ASSISTANT_DOMAIN_READ_FAILED");
  }

  const contentRange = result.headers.get("content-range") ?? "";
  const totalMatch = /\/(\d+|\*)$/.exec(contentRange);
  const total = totalMatch && totalMatch[1] !== "*" ? Number(totalMatch[1]) :
    Array.isArray(payload) ? payload.length : 0;
  if (!Array.isArray(payload)) throw new HttpError(503, "ASSISTANT_DOMAIN_RESPONSE_INVALID");
  return { rows: payload as T[], total: Number.isFinite(total) ? total : payload.length };
}

async function authenticateAdmin(request: Request, usahaId: string): Promise<AdminContext> {
  const authHeader = request.headers.get("Authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new HttpError(401, "AUTHENTICATION_REQUIRED");

  const env = supabaseEnvironment();
  let user: unknown;
  try {
    user = await callDatabase<unknown>(
      env.url,
      env.serviceKey,
      "/auth/v1/user",
      {
        method: "GET",
        headers: { Authorization: "Bearer " + match[1] },
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch (error) {
    if (error instanceof HttpError && error.code === "ASSISTANT_DATABASE_ACCESS_DENIED") {
      throw new HttpError(401, "INVALID_SESSION");
    }
    throw error;
  }
  if (!isObject(user) || !isUuid(user.id)) throw new HttpError(401, "INVALID_SESSION");

  const adminRows = await callDatabase<unknown>(
    env.url,
    env.serviceKey,
    "/rest/v1/akun_admin?auth_user_id=eq." + encodeURIComponent(user.id) +
      "&status=eq.active&select=akun_admin_id,role,status&limit=2",
    { method: "GET" },
  );
  if (!Array.isArray(adminRows) || adminRows.length !== 1) throw new HttpError(403, "ACTIVE_ADMIN_REQUIRED");
  const admin = adminRows[0];
  if (!isObject(admin) || !isUuid(admin.akun_admin_id) || admin.role !== "super_admin") {
    throw new HttpError(403, "ASSISTANT_ADMIN_ROLE_REQUIRED");
  }

  const membershipRows = await callDatabase<unknown>(
    env.url,
    env.serviceKey,
    "/rest/v1/keanggotaan_usaha?usaha_id=eq." + encodeURIComponent(usahaId) +
      "&akun_admin_id=eq." + encodeURIComponent(admin.akun_admin_id) +
      "&status=eq.active&revoked_at=is.null&select=keanggotaan_usaha_id&limit=2",
    { method: "GET" },
  );
  if (!Array.isArray(membershipRows) || membershipRows.length !== 1) {
    throw new HttpError(403, "ACTIVE_USAHA_MEMBERSHIP_REQUIRED");
  }

  const usahaRows = await callDatabase<unknown>(
    env.url,
    env.serviceKey,
    "/rest/v1/usaha?usaha_id=eq." + encodeURIComponent(usahaId) +
      "&status=eq.active&select=usaha_id,nama,timezone,default_tolerance_hours&limit=2",
    { method: "GET" },
  );
  if (!Array.isArray(usahaRows) || usahaRows.length !== 1 || !isObject(usahaRows[0])) {
    throw new HttpError(403, "ACTIVE_USAHA_REQUIRED");
  }
  const usaha = usahaRows[0];
  const defaultTolerance = usaha.default_tolerance_hours === null || usaha.default_tolerance_hours === undefined
    ? null
    : Number(usaha.default_tolerance_hours);
  let timezone = text(usaha.timezone, 80) || "Asia/Jakarta";
  try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date()); }
  catch { timezone = "Asia/Jakarta"; }

  return {
    authUserId: user.id,
    adminId: admin.akun_admin_id,
    usahaId,
    usahaName: text(usaha.nama, 120) || "Usaha aktif",
    timezone,
    defaultToleranceHours: Number.isFinite(defaultTolerance) ? defaultTolerance : null,
    accessToken: match[1],
    requestId: crypto.randomUUID(),
    conversationId: null,
    assistantActionResults: [],
  };
}

function providerApiError(status: number): HttpError {
  if (status === 401 || status === 403) return new HttpError(502, "PROVIDER_AUTHENTICATION_FAILED");
  if (status === 404) return new HttpError(503, "PROVIDER_NO_COMPLIANT_ENDPOINT");
  if (status === 429) return new HttpError(429, "PROVIDER_RATE_LIMITED");
  if (status >= 500) return new HttpError(502, "PROVIDER_UNAVAILABLE");
  return new HttpError(502, "PROVIDER_REQUEST_REJECTED");
}

async function providerFetch(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<unknown> {
  const providerHost = new URL(url).hostname;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let result: Response;
    try {
      result = await fetch(url, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const errorName = error instanceof Error ? error.name : "UNKNOWN";
      if (errorName === "TimeoutError" || errorName === "AbortError") {
        console.error("Akasha Assistant provider request timed out", {
          host: providerHost,
          timeoutMs,
        });
        throw new HttpError(504, "PROVIDER_TIMEOUT");
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        continue;
      }
      console.error("Akasha Assistant provider transport failed", {
        host: providerHost,
        errorName,
      });
      throw new HttpError(502, "PROVIDER_UNAVAILABLE");
    }

    const payload = await readJson(result);
    if (!result.ok) {
      const providerError = isObject(payload) && isObject(payload.error) ? payload.error : {};
      if (result.status === 503 && attempt === 0) {
        const retryAfterSeconds = Number(result.headers.get("retry-after") ?? "0");
        const retryDelayMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
          ? Math.max(300, Math.min(retryAfterSeconds * 1_000, 1_500))
          : 600;
        console.warn("Akasha Assistant provider temporarily unavailable; retrying once", {
          host: providerHost,
          httpStatus: result.status,
          providerStatus: text(providerError.status, 80) || null,
        });
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        continue;
      }
      console.error("Akasha Assistant provider returned an error", {
        host: providerHost,
        httpStatus: result.status,
        providerStatus: text(providerError.status, 80) || null,
        providerCode: typeof providerError.code === "number" ? providerError.code : null,
      });
      throw providerApiError(result.status);
    }
    if (!isObject(payload)) throw new HttpError(502, "PROVIDER_INVALID_RESPONSE");
    return payload;
  }
  throw new HttpError(502, "PROVIDER_UNAVAILABLE");
}

async function listProviderModels(provider: ProviderId): Promise<NormalizedModel[]> {
  const config = getProviderConfig(provider);
  if (!config.apiKey) throw new HttpError(503, "PROVIDER_NOT_CONFIGURED");

  if (provider === "gemini") {
    const payload = await providerFetch(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",
      {
        method: "GET",
        headers: { "x-goog-api-key": config.apiKey },
      },
      CATALOG_TIMEOUT_MS,
    );
    if (!isObject(payload)) throw new HttpError(502, "PROVIDER_INVALID_RESPONSE");
    const rows = Array.isArray(payload.models) ? payload.models : [];
    return rows
      .map(normalizeGeminiModel)
      .filter((model): model is NormalizedModel => model !== null)
      .sort((a, b) => a.recommendationRank - b.recommendationRank || a.name.localeCompare(b.name))
      .slice(0, 150);
  }

  const payload = await providerFetch(
    "https://openrouter.ai/api/v1/models?supported_parameters=tools",
    { method: "GET", headers: { Authorization: "Bearer " + config.apiKey } },
    CATALOG_TIMEOUT_MS,
  );
  if (!isObject(payload)) throw new HttpError(502, "PROVIDER_INVALID_RESPONSE");
  const rows = Array.isArray(payload.data) ? payload.data : [];
  const models = rows
    .map(normalizeOpenRouterModel)
    .filter((model): model is NormalizedModel => model !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
  return models.sort((a, b) => a.recommendationRank - b.recommendationRank || a.name.localeCompare(b.name));
}

type ChatMessage = { role: "user" | "assistant"; content: string };
type ProviderResult = {
  text: string;
  effectiveModel: string;
  usage: import("./contracts.ts").NormalizedUsage;
  toolCallCount: number;
};

type UsageAggregate = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  reportedCost: number;
  sawUsage: boolean;
  allInputTokensKnown: boolean;
  allOutputTokensKnown: boolean;
  allTotalTokensKnown: boolean;
  allCostsKnown: boolean;
  providerRequestId: string | null;
  effectiveModel: string | null;
};

function createUsageAggregate(): UsageAggregate {
  return {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    reportedCost: 0,
    sawUsage: false,
    allInputTokensKnown: true,
    allOutputTokensKnown: true,
    allTotalTokensKnown: true,
    allCostsKnown: true,
    providerRequestId: null,
    effectiveModel: null,
  };
}

function addUsage(aggregate: UsageAggregate, current: import("./contracts.ts").NormalizedUsage): void {
  aggregate.sawUsage = true;
  if (current.inputTokens === null) aggregate.allInputTokensKnown = false;
  else aggregate.inputTokens += current.inputTokens;
  if (current.outputTokens === null) aggregate.allOutputTokensKnown = false;
  else aggregate.outputTokens += current.outputTokens;
  if (current.totalTokens === null) aggregate.allTotalTokensKnown = false;
  else aggregate.totalTokens += current.totalTokens;
  if (current.reportedCost === null) aggregate.allCostsKnown = false;
  else aggregate.reportedCost += current.reportedCost;
  aggregate.providerRequestId = current.providerRequestId ?? aggregate.providerRequestId;
  aggregate.effectiveModel = current.effectiveModel ?? aggregate.effectiveModel;
}

function finishUsage(aggregate: UsageAggregate): import("./contracts.ts").NormalizedUsage {
  return {
    inputTokens: aggregate.sawUsage && aggregate.allInputTokensKnown ? aggregate.inputTokens : null,
    outputTokens: aggregate.sawUsage && aggregate.allOutputTokensKnown ? aggregate.outputTokens : null,
    totalTokens: aggregate.sawUsage && aggregate.allTotalTokensKnown ? aggregate.totalTokens : null,
    reportedCost: aggregate.sawUsage && aggregate.allCostsKnown ? aggregate.reportedCost : null,
    costCurrency: aggregate.sawUsage && aggregate.allCostsKnown ? "USD" : null,
    providerRequestId: aggregate.providerRequestId,
    effectiveModel: aggregate.effectiveModel,
  };
}

const TOOL_DEFINITIONS = [
  {
    name: "get_smart_booking_summary",
    description: "Ambil ringkasan jumlah dan status AKASHA SMART BOOKING pada Usaha aktif. Gunakan untuk pertanyaan ringkasan antrean atau kondisi reservasi.",
    parameters: { type: "object", properties: {}, required: [] },
  },
  {
    name: "list_smart_bookings",
    description: "Cari daftar AKASHA SMART BOOKING. Hasil hanya memuat kode referensi, status, jadwal, total, dan ringkasan item; nama serta nomor telepon pelanggan sengaja tidak diberikan ke model.",
    parameters: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["received", "reviewing", "acknowledged", "customer_action_required", "change_requested", "cancellation_pending", "ready_for_checkout", "cancelled", "expired", "fulfilled"],
          description: "Filter status booking; kosong berarti semua status.",
        },
        pickup_from: { type: "string", description: "Tanggal pickup awal dalam format YYYY-MM-DD." },
        pickup_until: { type: "string", description: "Tanggal pickup akhir dalam format YYYY-MM-DD." },
        search: { type: "string", description: "Pencarian kode referensi atau nama item, maksimal 80 karakter." },
        offset: { type: "integer", description: "Offset halaman, 0 sampai 1000. Satu halaman berisi maksimal 10 booking." },
      },
      required: [],
    },
  },
  {
    name: "get_smart_booking_availability",
    description: "Periksa proyeksi ketersediaan unit untuk satu booking. Hasil bukan lock stok dan bukan jaminan ketersediaan.",
    parameters: {
      type: "object",
      properties: {
        smart_booking_id: { type: "string", description: "UUID booking dari hasil daftar booking." },
      },
      required: ["smart_booking_id"],
    },
  },
  {
    name: "get_smart_booking_conversion",
    description: "Periksa apakah booking sudah dikonversi menjadi transaksi operasional dan referensi transaksi terkait.",
    parameters: {
      type: "object",
      properties: {
        smart_booking_id: { type: "string", description: "UUID booking dari hasil daftar booking." },
      },
      required: ["smart_booking_id"],
    },
  },
  {
    name: "get_procurement_evidence",
    description: "Ambil bukti database untuk konsultasi pengadaan satu produk atau varian yang aktif. Gunakan saat admin bertanya apakah perlu menambah atau membeli ulang barang tertentu. Hasil mencakup stok, rental selesai, puncak assignment yang teramati, penjualan retail, penerimaan pembelian, pemasok, dan saldo tepat Kas Operasional jika konfigurasi sah. Data ini adalah bukti historis, bukan prediksi permintaan atau rekomendasi jumlah beli otomatis. Kewajiban kas, cadangan minimum, paket, dan inbound belum tentu tercakup; ikuti catatan kualitas data.",
    parameters: {
      type: "object",
      properties: {
        search: { type: "string", description: "Nama produk yang aktif atau satu nama/kode varian secara spesifik; maksimal 80 karakter. Jangan mengarang nama barang." },
        lookback_days: { type: "integer", description: "Jendela historis rental dan penjualan dalam hari. Gunakan hanya 90, 180, atau 365; default 180." },
      },
      required: ["search"],
    },
  },
  {
    name: "predict_smart_booking_item_availability",
    description: "Prediksi ketersediaan produk rental untuk rentang tanggal Smart Booking. WAJIB gunakan ketika admin menanyakan apakah barang aktif dapat disewa/tersedia untuk rentang tanggal tertentu. Input tanggal adalah tanggal lokal Usaha (business timezone), bukan UTC. Hasil membedakan unit siap sekarang, unit rental yang mungkin kembali sebelum awal tanggal pickup setelah toleransi usaha, kunci reservasi terkonfirmasi, varian alternatif, dan permintaan Smart Booking belum terkonversi. Permintaan Smart Booking belum terkonversi adalah sinyal permintaan saja, bukan stok terkunci. Potensi kembali tidak dijamin karena unit masih harus dikembalikan dan lolos pemeriksaan. Tidak ada unit yang dialokasikan atau reservasi yang dibuat.",
    parameters: {
      type: "object",
      properties: {
        search: { type: "string", description: "Nama produk atau varian, kategori, atau kode varian; maksimal 80 karakter. Kosongkan untuk semua barang rental aktif." },
        pickup_date: { type: "string", description: "Tanggal pengambilan YYYY-MM-DD dalam zona waktu Usaha." },
        return_date: { type: "string", description: "Tanggal pengembalian YYYY-MM-DD dalam zona waktu Usaha, inklusif." },
        quantity: { type: "integer", description: "Jumlah unit yang dibutuhkan. Default 1." },
        limit: { type: "integer", description: "Jumlah produk/varian maksimal 1–50. Default 25." },
        offset: { type: "integer", description: "Offset pagination, 0–1000." },
      },
      required: ["pickup_date", "return_date"],
    },
  },
  {
    name: "search_inventory_catalog",
    description: "Cari data inventaris nyata langsung dari tabel database dengan filter status. WAJIB gunakan untuk permintaan cek barang nonaktif. Bila entity_type='all', periksa terpisah master produk barang, varian_barang, dan unit_barang; status nonaktif pada master produk/varian tidak sama dengan status unit fisik. Pencarian opsional dapat menggunakan nama barang/varian, kode unit, atau serial number. Hasil mencakup jumlah total matching, daftar terbatas, source dan waktu query.",
    parameters: {
      type: "object",
      properties: {
        search: { type: "string", description: "Nama produk/varian, kode unit, atau serial number; maksimal 80 karakter." },
        status: { type: "string", enum: ["inactive", "active", "all"], description: "Filter status pada setiap jenis entitas. Default inactive untuk permintaan barang nonaktif." },
        entity_type: { type: "string", enum: ["all", "product", "variant", "unit"], description: "Jenis entitas; gunakan all jika admin hanya berkata barang/item tanpa menjelaskan lapisannya." },
        limit: { type: "integer", description: "Jumlah maksimal tiap jenis entitas, 1 sampai 30. Default 20." },
        offset: { type: "integer", description: "Offset halaman, 0 sampai 1000. Gunakan jika total hasil melebihi jumlah yang ditampilkan." },
      },
      required: [],
    },
  },
  {
    name: "get_inventory_history",
    description: "Telusuri riwayat lifecycle unit dari v_admin_unit_history/riwayat_unit di database. Gunakan jika admin meminta riwayat/history inventaris. Bisa mencari berdasarkan nama produk, nama varian, kode unit, serial number, atau UUID unit; bisa membatasi periode dan jenis kejadian. Hasil merangkum status sebelum/sesudah, timestamp, lokasi sebelum/sesudah termasuk nama lokasi jika tersedia, sumber dan catatan. Tanpa filter waktu, tampilkan riwayat terbaru. Tool ini hanya riwayat unit inventaris, bukan riwayat semua modul atau audit seluruh database.",
    parameters: {
      type: "object",
      properties: {
        search: { type: "string", description: "Nama barang, kode unit, atau serial number; maksimal 80 karakter." },
        unit_id: { type: "string", description: "UUID unit_barang bila sudah diketahui." },
        date_from: { type: "string", description: "Tanggal awal inklusif YYYY-MM-DD." },
        date_until: { type: "string", description: "Tanggal akhir inklusif YYYY-MM-DD." },
        event_type: { type: "string", description: "Jenis kejadian persis seperti tercatat dalam database." },
        limit: { type: "integer", description: "Jumlah maksimal event, 1 sampai 30. Default 20." },
        offset: { type: "integer", description: "Offset halaman, 0 sampai 1000 untuk menelusuri riwayat lebih lama." },
      },
      required: [],
    },
  },
  {
    name: "get_inventory_product_overview",
    description: "Ambil ringkasan master produk dan unit inventaris serialized, termasuk jumlah total, ready, rented, dan kondisi perhatian. Ini bukan saldo stok barang quantity/POS.",
    parameters: {
      type: "object",
      properties: {
        search: { type: "string", description: "Filter nama produk atau kategori, maksimal 80 karakter." },
      },
      required: [],
    },
  },
] as const;

const ALL_TOOL_DEFINITIONS = [...TOOL_DEFINITIONS, ...OPERATIONAL_TOOL_DEFINITIONS, ...MODULE_TOOL_DEFINITIONS] as const;

const GEMINI_TOOL_DECLARATIONS = ALL_TOOL_DEFINITIONS.map((tool) => ({
  name: tool.name,
  description: tool.description,
  parameters: {
    type: "OBJECT",
    properties: Object.fromEntries(
      Object.entries(tool.parameters.properties).map(([key, property]) => [
        key,
        { ...property, type: property.type.toUpperCase() },
      ]),
    ),
    required: [...tool.parameters.required],
  },
}));

const OPENROUTER_TOOLS = ALL_TOOL_DEFINITIONS.map((tool) => ({
  type: "function",
  function: {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  },
}));

function hasOnlyAllowedKeys(value: Record<string, unknown>, allowed: string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function validDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function parseRequiredDate(value: unknown): string {
  if (!validDateOnly(value)) throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
  return value;
}

function normalizeToolSearch(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  const hasControlCharacter = typeof value === "string" &&
    Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    });
  if (typeof value !== "string" || value.trim().length > 80 || hasControlCharacter) {
    throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
  }
  return value.trim() || null;
}

function safeIlikePattern(value: string): string {
  const terms = value.normalize("NFKC").match(/[\p{L}\p{N}-]+/gu) ?? [];
  if (!terms.length) throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
  return "*" + terms.join("*").slice(0, 240) + "*";
}

function setIlikeOr(params: URLSearchParams, fields: string[], value: string | null): void {
  if (!value) return;
  const pattern = safeIlikePattern(value);
  if (pattern === "**") return;
  params.set("or", "(" + fields.map((field) => `${field}.ilike.${pattern}`).join(",") + ")");
}

function parsePositiveLimit(value: unknown, fallback: number, maximum: number): number {
  if (value === undefined || value === null) return fallback;
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > maximum) {
    throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
  }
  return value as number;
}

function parseOffset(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > 1_000) {
    throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
  }
  return value as number;
}

function compactCatalogRelation(value: unknown): JsonObject | null {
  if (!isObject(value)) return null;
  return { id: isUuid(value.barang_id) ? value.barang_id : null, name: text(value.nama, 120) || null, status: text(value.status, 24) || null };
}

function timezoneOffsetMinutes(date: Date, timezone: string): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    timeZoneName: "shortOffset",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const zone = formatter.formatToParts(date).find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(zone);
  if (!match) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === "+" ? minutes : -minutes;
}

function startOfZonedDayIso(dateOnly: string, timezone: string): string {
  const [year, month, day] = dateOnly.split("-").map(Number);
  const localNoonUtc = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const offset = timezoneOffsetMinutes(localNoonUtc, timezone);
  return new Date(Date.UTC(year, month - 1, day) - offset * 60_000).toISOString();
}

function nextDateOnly(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

function compactBookingList(raw: unknown): JsonObject {
  if (!isObject(raw)) throw new HttpError(503, "ASSISTANT_DOMAIN_RESPONSE_INVALID");
  const rows = Array.isArray(raw.items) ? raw.items : [];
  const items = rows.filter(isObject).slice(0, 10).map((row) => {
    const rawLines = Array.isArray(row.line_summary) ? row.line_summary : [];
    return {
      smart_booking_id: isUuid(row.smart_booking_id) ? row.smart_booking_id : null,
      reference_code: text(row.reference_code, 40),
      workflow_status: text(row.workflow_status, 48),
      requested_pickup_date: validDateOnly(row.requested_pickup_date) ? row.requested_pickup_date : null,
      requested_return_date: validDateOnly(row.requested_return_date) ? row.requested_return_date : null,
      quote_snapshot_total: typeof row.quote_total === "number" || typeof row.quote_total === "string" ? row.quote_total : null,
      currency_code: text(row.currency_code, 8) || "IDR",
      line_count: Number.isSafeInteger(row.line_count) ? row.line_count : null,
      line_summary: rawLines.filter(isObject).slice(0, 6).map((line) => ({
        kind: text(line.kind, 16),
        name: text(line.name, 100),
        variant: text(line.variant, 80) || null,
        quantity: typeof line.quantity === "number" ? line.quantity : null,
      })),
      pending_change_count: Number.isSafeInteger(row.pending_change_count) ? row.pending_change_count : 0,
    };
  });

  return {
    total: Number.isSafeInteger(raw.total) ? raw.total : items.length,
    limit: 10,
    offset: Number.isSafeInteger(raw.offset) ? raw.offset : 0,
    items,
    privacy: "Nama dan nomor telepon pelanggan tidak disertakan.",
  };
}

async function executeAssistantTool(
  env: { url: string; serviceKey: string },
  context: AdminContext,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  if (name === "get_smart_booking_summary") {
    if (!hasOnlyAllowedKeys(args, [])) throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    return await callUserRpc(env, context, "admin_get_akasha_smart_booking_summary", {
      p_usaha_id: context.usahaId,
    });
  }

  if (name === "list_smart_bookings") {
    if (!hasOnlyAllowedKeys(args, ["status", "pickup_from", "pickup_until", "search", "offset"])) {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }
    const statuses = new Set([
      "received", "reviewing", "acknowledged", "customer_action_required",
      "change_requested", "cancellation_pending", "ready_for_checkout",
      "cancelled", "expired", "fulfilled",
    ]);
    const status = args.status === undefined || args.status === null || args.status === ""
      ? null
      : typeof args.status === "string" && statuses.has(args.status) ? args.status : "__invalid__";
    if (status === "__invalid__") throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");

    const pickupFrom = args.pickup_from === undefined || args.pickup_from === null
      ? null : validDateOnly(args.pickup_from) ? args.pickup_from : "__invalid__";
    const pickupUntil = args.pickup_until === undefined || args.pickup_until === null
      ? null : validDateOnly(args.pickup_until) ? args.pickup_until : "__invalid__";
    if (pickupFrom === "__invalid__" || pickupUntil === "__invalid__") {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }
    if (pickupFrom && pickupUntil && pickupFrom > pickupUntil) {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }
    const search = normalizeToolSearch(args.search);
    const offset = args.offset === undefined ? 0 : args.offset;
    if (!Number.isSafeInteger(offset) || (offset as number) < 0 || (offset as number) > 1_000) {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }

    const result = await callUserRpc<unknown>(env, context, "admin_list_akasha_smart_bookings", {
      p_usaha_id: context.usahaId,
      p_status: status,
      p_pickup_from: pickupFrom,
      p_pickup_until: pickupUntil,
      p_search: search,
      p_limit: 10,
      p_offset: offset,
    });
    return compactBookingList(result);
  }

  if (name === "get_smart_booking_availability") {
    if (!hasOnlyAllowedKeys(args, ["smart_booking_id"]) || !isUuid(args.smart_booking_id)) {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }
    const result = await callUserRpc<unknown>(env, context, "admin_get_akasha_smart_booking_availability", {
      p_smart_booking_id: args.smart_booking_id,
    });
    if (!isObject(result)) throw new HttpError(404, "ASSISTANT_DOMAIN_RECORD_NOT_FOUND");
    return result;
  }

  if (name === "get_smart_booking_conversion") {
    if (!hasOnlyAllowedKeys(args, ["smart_booking_id"]) || !isUuid(args.smart_booking_id)) {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }
    const result = await callUserRpc<unknown>(env, context, "admin_get_akasha_smart_booking_conversion", {
      p_smart_booking_id: args.smart_booking_id,
    });
    if (result === null) return { converted: false, conversion: null };
    if (!isObject(result)) throw new HttpError(503, "ASSISTANT_DOMAIN_RESPONSE_INVALID");
    return {
      converted: true,
      conversion: {
        converted_at: typeof result.converted_at === "string" ? result.converted_at : null,
        source_command: text(result.source_command, 60) || null,
        checkout_number: text(result.checkout_number, 60) || null,
        rental_number: text(result.rental_number, 60) || null,
        sale_number: text(result.sale_number, 60) || null,
      },
    };
  }

  if (name === "get_procurement_evidence") {
    if (!hasOnlyAllowedKeys(args, ["search", "lookback_days"])) {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }
    const search = normalizeToolSearch(args.search);
    if (!search) throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    const lookbackDays = args.lookback_days === undefined || args.lookback_days === null
      ? 180 : args.lookback_days;
    if (![90, 180, 365].includes(lookbackDays as number)) throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");

    const overview = await callUserRpc<unknown>(env, context, "akasha_assistant_inventory_overview", {
      p_usaha_id: context.usahaId,
      p_search: search,
      p_catalog_status: "active",
      p_inventory_mode: "all",
      p_unit_status: "all",
      p_limit: 25,
      p_offset: 0,
    });
    if (!isObject(overview) || !Array.isArray(overview.items) || !isObject(overview.pagination)) {
      throw new HttpError(503, "ASSISTANT_DOMAIN_RESPONSE_INVALID");
    }

    const searchKey = search.normalize("NFKC").toLocaleLowerCase("id").trim();
    const products = overview.items.filter((item): item is JsonObject =>
      isObject(item) && item.status === "active" && isUuid(item.barang_id));
    const variantCandidates = products.flatMap((product) => {
      const variants = Array.isArray(product.variants) ? product.variants : [];
      return variants.filter((variant): variant is JsonObject =>
        isObject(variant) && variant.status === "active" && isUuid(variant.varian_barang_id))
        .map((variant) => ({ product, variant }));
    });
    const normalizeMatch = (value: unknown) => text(value, 160).normalize("NFKC").toLocaleLowerCase("id").trim();
    const exactVariantMatches = variantCandidates.filter(({ variant }) =>
      normalizeMatch(variant.nama) === searchKey || normalizeMatch(variant.kode_internal) === searchKey);
    const exactProductMatches = products.filter((product) => normalizeMatch(product.nama) === searchKey);
    const fuzzyVariantMatches = variantCandidates.filter(({ variant }) =>
      normalizeMatch(variant.nama).includes(searchKey) ||
      normalizeMatch(variant.kode_internal).includes(searchKey));
    const fuzzyProductMatches = products.filter((product) => normalizeMatch(product.nama).includes(searchKey));

    let selectedProduct: JsonObject | null = null;
    let selectedVariant: JsonObject | null = null;
    let candidateCount = 0;
    if (exactVariantMatches.length === 1) {
      selectedProduct = exactVariantMatches[0].product;
      selectedVariant = exactVariantMatches[0].variant;
      candidateCount = 1;
    } else if (exactVariantMatches.length > 1) {
      candidateCount = exactVariantMatches.length;
    } else if (exactProductMatches.length === 1) {
      selectedProduct = exactProductMatches[0];
      candidateCount = 1;
      const allVariants = Array.isArray(selectedProduct.variants) ? selectedProduct.variants.filter(isObject) : [];
      if (allVariants.some((variant) => variant.status !== "active")) {
        candidateCount = allVariants.filter((variant) => variant.status === "active").length;
        selectedProduct = null;
      }
    } else if (exactProductMatches.length > 1) {
      candidateCount = exactProductMatches.length;
    } else if (fuzzyVariantMatches.length === 1) {
      selectedProduct = fuzzyVariantMatches[0].product;
      selectedVariant = fuzzyVariantMatches[0].variant;
      candidateCount = 1;
    } else if (fuzzyVariantMatches.length > 1) {
      candidateCount = fuzzyVariantMatches.length;
    } else if (fuzzyProductMatches.length === 1) {
      selectedProduct = fuzzyProductMatches[0];
      candidateCount = 1;
      const allVariants = Array.isArray(selectedProduct.variants) ? selectedProduct.variants.filter(isObject) : [];
      if (allVariants.some((variant) => variant.status !== "active")) {
        candidateCount = allVariants.filter((variant) => variant.status === "active").length;
        selectedProduct = null;
      }
    } else {
      candidateCount = fuzzyProductMatches.length;
    }

    if (!selectedProduct || overview.pagination.has_more === true) {
      const productCandidateRows: JsonObject[] = [...exactProductMatches, ...fuzzyProductMatches].flatMap((product): JsonObject[] => {
        const allVariants = Array.isArray(product.variants) ? product.variants.filter(isObject) : [];
        const activeVariants = allVariants.filter((variant) => variant.status === "active");
        if (activeVariants.length && activeVariants.length < allVariants.length) {
          return activeVariants.map((variant) => ({
            product: text(product.nama, 120),
            variant: text(variant.nama, 100),
            code: text(variant.kode_internal, 80) || null,
          }));
        }
        return [{
          product: text(product.nama, 120),
          variant: null,
          code: null,
          active_variant_count: activeVariants.length,
        }];
      });
      const candidates = [
        ...exactVariantMatches.map(({ product, variant }) => ({ product: text(product.nama, 120), variant: text(variant.nama, 100), code: text(variant.kode_internal, 80) || null })),
        ...productCandidateRows,
        ...fuzzyVariantMatches.map(({ product, variant }) => ({ product: text(product.nama, 120), variant: text(variant.nama, 100), code: text(variant.kode_internal, 80) || null })),
      ].slice(0, 8);
      return {
        status: products.length ? "AMBIGUOUS_OR_NOT_EXACT" : "NO_ACTIVE_MATCH",
        search,
        matching_candidates: Math.max(candidateCount, candidates.length),
        candidates,
        truncated: overview.pagination.has_more === true,
        source: "akasha_assistant_inventory_overview",
        note: "Pilih satu nama produk atau satu nama/kode varian aktif secara lebih spesifik. Bila hasil terpotong, persempit pencarian. Barang katalog nonaktif tidak dianalisis untuk pengadaan aktif.",
      };
    }

    const evidence = await callUserRpc<unknown>(env, context, "akasha_assistant_procurement_evidence", {
      p_usaha_id: context.usahaId,
      p_barang_id: selectedProduct.barang_id,
      p_varian_barang_id: selectedVariant?.varian_barang_id ?? null,
      p_lookback_days: lookbackDays,
    });
    if (!isObject(evidence) || !isObject(evidence.item) || !isObject(evidence.inventory) ||
        !isObject(evidence.rental_demand) || !isObject(evidence.retail_sales) || !isObject(evidence.data_quality)) {
      throw new HttpError(503, "ASSISTANT_DOMAIN_RESPONSE_INVALID");
    }
    return {
      status: "EVIDENCE_READY",
      search,
      selected_scope: selectedVariant ? "variant" : "product_all_variants",
      source: "akasha_assistant_procurement_evidence",
      evidence,
      decision_limit: "Bukti historis dan snapshot saat ini saja; bukan ramalan demand, bukan jumlah pembelian yang direkomendasikan, bukan ROI/payback, dan bukan persetujuan pembelian. Kewajiban kas/cadangan, paket, serta inbound mengikuti flag kualitas data.",
    };
  }

  if (name === "predict_smart_booking_item_availability") {
    if (!hasOnlyAllowedKeys(args, ["search", "pickup_date", "return_date", "quantity", "limit", "offset"])) {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }
    const pickupDate = parseRequiredDate(args.pickup_date);
    const returnDate = parseRequiredDate(args.return_date);
    if (returnDate < pickupDate) throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    const search = normalizeToolSearch(args.search);
    const quantity = parsePositiveLimit(args.quantity, 1, 1_000);
    const limit = parsePositiveLimit(args.limit, 25, 50);
    const offset = parseOffset(args.offset);
    const result = await callUserRpc<unknown>(env, context, "akasha_assistant_predict_booking_availability", {
      p_usaha_id: context.usahaId,
      p_pickup_date: pickupDate,
      p_return_date: returnDate,
      p_search: search,
      p_required_quantity: quantity,
      p_limit: limit,
      p_offset: offset,
    });
    if (!isObject(result) || !Array.isArray(result.items) || !isObject(result.pagination) || !isObject(result.requested)) {
      throw new HttpError(503, "ASSISTANT_DOMAIN_RESPONSE_INVALID");
    }
    return result;
  }

  if (name === "search_inventory_catalog") {
    if (!hasOnlyAllowedKeys(args, ["search", "status", "entity_type", "limit", "offset"])) {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }
    const search = normalizeToolSearch(args.search);
    const status = args.status === undefined || args.status === null || args.status === "" ? "inactive" : args.status;
    const entityType = args.entity_type === undefined || args.entity_type === null || args.entity_type === "" ? "all" : args.entity_type;
    if (!(["inactive", "active", "all"] as const).includes(status as "inactive" | "active" | "all")) {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }
    if (!(["all", "product", "variant", "unit"] as const).includes(entityType as "all" | "product" | "variant" | "unit")) {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }
    const limit = parsePositiveLimit(args.limit, 20, 30);
    const offset = parseOffset(args.offset);
    const productsRequested = entityType === "all" || entityType === "product";
    const variantsRequested = entityType === "all" || entityType === "variant";
    const unitsRequested = entityType === "all" || entityType === "unit";

    let productMatches: { rows: JsonObject[]; total: number } = { rows: [], total: 0 };
    let productParents: JsonObject[] = [];
    let productParentsTotal = 0;
    if (productsRequested || (search && entityType === "all")) {
      const params = new URLSearchParams({
        select: "barang_id,nama,slug,status,updated_at",
        order: "updated_at.desc",
        limit: String(limit),
        offset: String(offset),
      });
      if (status !== "all") params.set("status", "eq." + (status === "inactive" ? "inactive" : "active"));
      if (search) params.set("nama", "ilike." + safeIlikePattern(search));
      const result = await callUserSelect<JsonObject>(env, context, "barang", params);
      productMatches = { rows: result.rows, total: result.total };
    }

    if (search && (entityType === "all" || entityType === "unit")) {
      const parentParams = new URLSearchParams({
        select: "barang_id,nama,status",
        nama: "ilike." + safeIlikePattern(search),
        order: "nama.asc",
        limit: "30",
        offset: String(offset),
      });
      const parents = await callUserSelect<JsonObject>(env, context, "barang", parentParams);
      productParents = parents.rows;
      productParentsTotal = parents.total;
    }

    const parentProductIds = Array.from(new Set(productParents.map((row) => row.barang_id).filter(isUuid)));
    let variantMatches: { rows: JsonObject[]; total: number } = { rows: [], total: 0 };
    let variantLookupMatches: { rows: JsonObject[]; total: number } = { rows: [], total: 0 };
    if (variantsRequested) {
      const params = new URLSearchParams({
        select: "varian_barang_id,barang_id,nama,kode_internal,status,updated_at,barang:barang!varian_barang_tenant_fk(barang_id,nama,status)",
        order: "updated_at.desc",
        limit: String(limit),
        offset: String(offset),
      });
      if (status !== "all") params.set("status", "eq." + (status === "inactive" ? "inactive" : "active"));
      if (search) setIlikeOr(params, ["nama", "kode_internal"], search);
      if (parentProductIds.length) {
        const parentFilter = "barang_id.in.(" + parentProductIds.join(",") + ")";
        const current = params.get("or");
        params.set("or", current ? "(" + current.slice(1, -1) + "," + parentFilter + ")" : "(" + parentFilter + ")");
      }
      const result = await callUserSelect<JsonObject>(env, context, "varian_barang", params);
      variantMatches = { rows: result.rows, total: result.total };
    }

    if (unitsRequested && search) {
      const params = new URLSearchParams({
        select: "varian_barang_id,barang_id,nama,kode_internal",
        order: "updated_at.desc",
        limit: "30",
      });
      setIlikeOr(params, ["nama", "kode_internal"], search);
      const parentFilters = parentProductIds.map((id) => "barang_id.eq." + id);
      if (parentFilters.length) {
        const current = params.get("or");
        params.set("or", current ? "(" + current.slice(1, -1) + "," + parentFilters.join(",") + ")" : "(" + parentFilters.join(",") + ")");
      }
      const result = await callUserSelect<JsonObject>(env, context, "varian_barang", params);
      variantLookupMatches = { rows: result.rows, total: result.total };
    }

    const variantIds = Array.from(new Set(variantLookupMatches.rows.map((row) => row.varian_barang_id).filter(isUuid)));
    let unitMatches: { rows: JsonObject[]; total: number } = { rows: [], total: 0 };
    if (unitsRequested) {
      const params = new URLSearchParams({
        select: "unit_barang_id,barang_id,varian_barang_id,kode_unit,serial_number,status,kondisi_ringkas,lokasi_id,tanggal_diperoleh,updated_at,barang:barang!unit_barang_tenant_fk(barang_id,nama,status),varian:varian_barang!unit_variant_product_tenant_fk(varian_barang_id,nama,kode_internal,status),lokasi:lokasi!unit_lokasi_tenant_fk(lokasi_id,nama)",
        order: "updated_at.desc",
        limit: String(limit),
        offset: String(offset),
      });
      if (status === "inactive") params.set("status", "eq.inactive");
      else if (status === "active") params.set("status", "not.in.(inactive,sold)");
      if (search) setIlikeOr(params, ["kode_unit", "serial_number"], search);
      const parentFilters = [
        ...parentProductIds.map((id) => "barang_id.eq." + id),
        ...variantIds.map((id) => "varian_barang_id.eq." + id),
      ];
      if (parentFilters.length) {
        const current = params.get("or");
        const textFilter = current ? current.slice(1, -1) + "," : "";
        params.set("or", "(" + textFilter + parentFilters.join(",") + ")");
      }
      const result = await callUserSelect<JsonObject>(env, context, "unit_barang", params);
      unitMatches = { rows: result.rows, total: result.total };
    }

    const productRows = productMatches.rows.filter(isObject).map((row) => ({
      barang_id: isUuid(row.barang_id) ? row.barang_id : null,
      nama: text(row.nama, 120),
      slug: text(row.slug, 120),
      status: text(row.status, 24),
      updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
    }));
    const variantRows = (variantsRequested ? variantMatches.rows : []).filter(isObject).map((row) => ({
      varian_barang_id: isUuid(row.varian_barang_id) ? row.varian_barang_id : null,
      nama: text(row.nama, 120),
      kode_internal: text(row.kode_internal, 80) || null,
      status: text(row.status, 24),
      product: compactCatalogRelation(row.barang),
      updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
    }));
    const unitRows = unitMatches.rows.filter(isObject).map((row) => ({
      unit_barang_id: isUuid(row.unit_barang_id) ? row.unit_barang_id : null,
      kode_unit: text(row.kode_unit, 80),
      serial_number: text(row.serial_number, 100) || null,
      status: text(row.status, 32),
      kondisi: text(row.kondisi_ringkas, 120) || null,
      product: compactCatalogRelation(row.barang),
      variant: isObject(row.varian) ? {
        id: isUuid(row.varian.varian_barang_id) ? row.varian.varian_barang_id : null,
        name: text(row.varian.nama, 100) || null,
        status: text(row.varian.status, 24) || null,
      } : null,
      location: isObject(row.lokasi) ? text(row.lokasi.nama, 100) || null : null,
      updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
    }));

    return {
      source: { resources: ["barang", "varian_barang", "unit_barang"], usaha_id: context.usahaId, as_of: new Date().toISOString(), timezone: context.timezone },
      filters: { search, status, entity_type: entityType, limit, offset },
      matching: { products: productsRequested ? productMatches.total : 0, variants: variantsRequested ? variantMatches.total : 0, units: unitsRequested ? unitMatches.total : 0 },
      returned: { products: productRows.length, variants: variantRows.length, units: unitRows.length },
      truncated: {
        products: productsRequested && offset + productRows.length < productMatches.total,
        variants: variantsRequested && offset + variantRows.length < variantMatches.total,
        units: unitsRequested && offset + unitRows.length < unitMatches.total,
        product_lookup: productParentsTotal > productParents.length,
        variant_lookup: variantLookupMatches.total > variantLookupMatches.rows.length,
      },
      next_offset: offset + limit,
      has_more: (productsRequested && offset + productRows.length < productMatches.total) ||
        (variantsRequested && offset + variantRows.length < variantMatches.total) ||
        (unitsRequested && offset + unitRows.length < unitMatches.total) ||
        (unitsRequested && variantLookupMatches.total > variantLookupMatches.rows.length) ||
        (unitsRequested && productParentsTotal > productParents.length),
      products: productRows,
      variants: variantRows,
      units: unitRows,
      status_semantics: {
        product_and_variant: "status active/inactive adalah status master katalog.",
        unit: "status inactive berarti unit dinonaktifkan; sold adalah unit terjual dan bukan unit operasional aktif.",
      },
      note: "Data dibaca langsung menggunakan JWT admin aktif dan RLS per Usaha. Total matching dipisahkan dari jumlah record yang ditampilkan. Riwayat dan kondisi fisik tidak disimpulkan dari status master.",
    };
  }

  if (name === "get_inventory_history") {
    if (!hasOnlyAllowedKeys(args, ["search", "unit_id", "date_from", "date_until", "event_type", "limit", "offset"])) {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }
    const search = normalizeToolSearch(args.search);
    const unitId = args.unit_id === undefined || args.unit_id === null || args.unit_id === ""
      ? null : isUuid(args.unit_id) ? args.unit_id : "__invalid__";
    if (unitId === "__invalid__") throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    const dateFrom = args.date_from === undefined || args.date_from === null || args.date_from === ""
      ? null : validDateOnly(args.date_from) ? args.date_from : "__invalid__";
    const dateUntil = args.date_until === undefined || args.date_until === null || args.date_until === ""
      ? null : validDateOnly(args.date_until) ? args.date_until : "__invalid__";
    if (dateFrom === "__invalid__" || dateUntil === "__invalid__" ||
        (dateFrom && dateUntil && dateFrom > dateUntil)) {
      throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    }
    const eventType = args.event_type === undefined || args.event_type === null || args.event_type === ""
      ? null : typeof args.event_type === "string" && args.event_type.length <= 80 && /^[\p{L}\p{N}_ -]+$/u.test(args.event_type.trim())
        ? args.event_type.trim() : "__invalid__";
    if (eventType === "__invalid__") throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    const limit = parsePositiveLimit(args.limit, 20, 30);
    const offset = parseOffset(args.offset);

    let matchedUnits: JsonObject[] = [];
    let matchedUnitCount = 0;
    let unitSearchTruncated = false;
    if (unitId) {
      const params = new URLSearchParams({
        select: "unit_barang_id,barang_id,varian_barang_id,kode_unit,serial_number,status,barang:barang!unit_barang_tenant_fk(barang_id,nama,status),varian:varian_barang!unit_variant_product_tenant_fk(varian_barang_id,nama,status)",
        unit_barang_id: "eq." + unitId,
        limit: "1",
      });
      const result = await callUserSelect<JsonObject>(env, context, "unit_barang", params);
      matchedUnits = result.rows;
      matchedUnitCount = result.total;
    } else if (search) {
      const unitParams = new URLSearchParams({
        select: "unit_barang_id,barang_id,varian_barang_id,kode_unit,serial_number,status,barang:barang!unit_barang_tenant_fk(barang_id,nama,status),varian:varian_barang!unit_variant_product_tenant_fk(varian_barang_id,nama,status)",
        limit: "30",
        order: "updated_at.desc",
      });
      setIlikeOr(unitParams, ["kode_unit", "serial_number"], search);
      const productParams = new URLSearchParams({ select: "barang_id,nama", nama: "ilike." + safeIlikePattern(search), limit: "30" });
      const variantParams = new URLSearchParams({ select: "varian_barang_id,barang_id,nama", nama: "ilike." + safeIlikePattern(search), limit: "30" });
      const [unitResult, productResult, variantResult] = await Promise.all([
        callUserSelect<JsonObject>(env, context, "unit_barang", unitParams),
        callUserSelect<JsonObject>(env, context, "barang", productParams),
        callUserSelect<JsonObject>(env, context, "varian_barang", variantParams),
      ]);
      matchedUnits = [...unitResult.rows];
      unitSearchTruncated = unitResult.total > unitResult.rows.length ||
        productResult.total > productResult.rows.length || variantResult.total > variantResult.rows.length;
      const parentIds = Array.from(new Set(productResult.rows.map((row) => row.barang_id).filter(isUuid)));
      const variantIds = Array.from(new Set(variantResult.rows.map((row) => row.varian_barang_id).filter(isUuid)));
      const relatedFilters = [
        ...parentIds.map((id) => "barang_id.eq." + id),
        ...variantIds.map((id) => "varian_barang_id.eq." + id),
      ];
      let relatedTotal = 0;
      if (relatedFilters.length) {
        const relatedParams = new URLSearchParams({
          select: "unit_barang_id,barang_id,varian_barang_id,kode_unit,serial_number,status,barang:barang!unit_barang_tenant_fk(barang_id,nama,status),varian:varian_barang!unit_variant_product_tenant_fk(varian_barang_id,nama,status)",
          or: "(" + relatedFilters.join(",") + ")",
          limit: "30",
          order: "updated_at.desc",
        });
        const related = await callUserSelect<JsonObject>(env, context, "unit_barang", relatedParams);
        relatedTotal = related.total;
        unitSearchTruncated = unitSearchTruncated || related.total > related.rows.length;
        matchedUnits = [...matchedUnits, ...related.rows];
      }
      const unique = new Map(matchedUnits.filter((row) => isUuid(row.unit_barang_id)).map((row) => [row.unit_barang_id as string, row]));
      matchedUnits = Array.from(unique.values()).slice(0, 30);
      matchedUnitCount = matchedUnits.length;
      unitSearchTruncated = unitSearchTruncated || unique.size > matchedUnits.length || relatedTotal > matchedUnits.length;
    }

    const historyParams = new URLSearchParams({
      select: "riwayat_unit_id,unit_barang_id,kode_unit,barang_id,jenis_kejadian,terjadi_at,status_sebelum,status_sesudah,lokasi_sebelum_id,lokasi_sesudah_id,sumber_type,sumber_id,catatan",
      order: "terjadi_at.desc",
      limit: String(limit),
      offset: String(offset),
    });
    if (unitId) historyParams.set("unit_barang_id", "eq." + unitId);
    else if (search) {
      const ids = Array.from(new Set(matchedUnits.map((row) => row.unit_barang_id).filter(isUuid)));
      if (!ids.length) {
        return {
          source: { resource: "v_admin_unit_history", as_of: new Date().toISOString(), timezone: context.timezone },
          filters: { search, unit_id: null, date_from: dateFrom, date_until: dateUntil, event_type: eventType, limit, offset },
          matched_units: 0, matching_events: 0, returned_events: 0, events: [], truncated: false, has_more: false,
          note: "Tidak ditemukan unit yang cocok dengan pencarian pada Usaha aktif; tidak ada riwayat yang dapat diverifikasi dari filter tersebut.",
        };
      }
      historyParams.set("unit_barang_id", "in.(" + ids.join(",") + ")");
    }
    const timeFilters: string[] = [];
    if (dateFrom) timeFilters.push("terjadi_at.gte." + startOfZonedDayIso(dateFrom, context.timezone));
    if (dateUntil) timeFilters.push("terjadi_at.lt." + startOfZonedDayIso(nextDateOnly(dateUntil), context.timezone));
    if (timeFilters.length) historyParams.set("and", "(" + timeFilters.join(",") + ")");
    if (eventType) historyParams.set("jenis_kejadian", "eq." + eventType);
    const historyResult = await callUserSelect<JsonObject>(env, context, "v_admin_unit_history", historyParams);
    const locationIds = Array.from(new Set(historyResult.rows.flatMap((row) => [row.lokasi_sebelum_id, row.lokasi_sesudah_id]).filter(isUuid)));
    const locationsById = new Map<string, { name: string; type: string | null }>();
    if (locationIds.length) {
      const locationParams = new URLSearchParams({
        select: "lokasi_id,nama,tipe",
        lokasi_id: "in.(" + locationIds.join(",") + ")",
        limit: "60",
      });
      const locationResult = await callUserSelect<JsonObject>(env, context, "lokasi", locationParams);
      for (const location of locationResult.rows) {
        if (isUuid(location.lokasi_id)) {
          locationsById.set(location.lokasi_id, {
            name: text(location.nama, 120),
            type: text(location.tipe, 40) || null,
          });
        }
      }
    }
    const unitById = new Map(matchedUnits.filter((row) => isUuid(row.unit_barang_id)).map((row) => [row.unit_barang_id as string, row]));
    const missingUnitIds = Array.from(new Set(historyResult.rows.map((row) => row.unit_barang_id).filter(isUuid)))
      .filter((id) => !unitById.has(id));
    if (missingUnitIds.length) {
      const unitContextParams = new URLSearchParams({
        select: "unit_barang_id,barang_id,varian_barang_id,kode_unit,serial_number,status,barang:barang!unit_barang_tenant_fk(barang_id,nama,status),varian:varian_barang!unit_variant_product_tenant_fk(varian_barang_id,nama,status)",
        unit_barang_id: "in.(" + missingUnitIds.slice(0, 30).join(",") + ")",
        limit: "30",
      });
      const unitContext = await callUserSelect<JsonObject>(env, context, "unit_barang", unitContextParams);
      for (const unit of unitContext.rows) if (isUuid(unit.unit_barang_id)) unitById.set(unit.unit_barang_id, unit);
    }
    const events = historyResult.rows.filter(isObject).map((row) => {
      const unit = unitById.get(String(row.unit_barang_id));
      const product = isObject(unit?.barang) ? text(unit?.barang?.nama, 120) : "";
      const variant = isObject(unit?.varian) ? text(unit?.varian?.nama, 100) : "";
      return {
        riwayat_unit_id: isUuid(row.riwayat_unit_id) ? row.riwayat_unit_id : null,
        unit_barang_id: isUuid(row.unit_barang_id) ? row.unit_barang_id : null,
        kode_unit: text(row.kode_unit, 80) || (unit ? text(unit.kode_unit, 80) : "") || null,
        product_name: product || null,
        variant_name: variant || null,
        jenis_kejadian: text(row.jenis_kejadian, 80),
        terjadi_at: typeof row.terjadi_at === "string" ? row.terjadi_at : null,
        status_sebelum: text(row.status_sebelum, 32) || null,
        status_sesudah: text(row.status_sesudah, 32) || null,
        lokasi_sebelum_id: isUuid(row.lokasi_sebelum_id) ? row.lokasi_sebelum_id : null,
        lokasi_sebelum_nama: isUuid(row.lokasi_sebelum_id) ? locationsById.get(row.lokasi_sebelum_id)?.name ?? null : null,
        lokasi_sesudah_id: isUuid(row.lokasi_sesudah_id) ? row.lokasi_sesudah_id : null,
        lokasi_sesudah_nama: isUuid(row.lokasi_sesudah_id) ? locationsById.get(row.lokasi_sesudah_id)?.name ?? null : null,
        sumber_type: text(row.sumber_type, 60) || null,
        sumber_id: isUuid(row.sumber_id) ? row.sumber_id : null,
        catatan: text(row.catatan, 240) || null,
      };
    });

    return {
      source: { resource: "v_admin_unit_history", underlying_table: "riwayat_unit", related_resources: ["unit_barang", "barang", "varian_barang", "lokasi"], as_of: new Date().toISOString(), timezone: context.timezone },
      filters: { search, unit_id: unitId, date_from: dateFrom, date_until: dateUntil, event_type: eventType, limit, offset },
      next_offset: offset + limit,
      has_more: offset + events.length < historyResult.total,
      matched_unit_search_truncated: unitSearchTruncated,
      matched_units: unitId ? matchedUnitCount : search ? matchedUnits.length : null,
      matching_events: historyResult.total,
      returned_events: events.length,
      truncated: historyResult.total > events.length || unitSearchTruncated,
      events,
      note: "Riwayat ini hanya jejak lifecycle unit inventaris. Data yang tidak tercatat pada riwayat_unit tidak dapat disimpulkan; riwayat modul lain tidak termasuk.",
    };
  }

  if (name === "get_inventory_product_overview") {
    if (!hasOnlyAllowedKeys(args, ["search"])) throw new HttpError(400, "TOOL_ARGUMENTS_INVALID");
    const search = normalizeToolSearch(args.search);
    const result = await callUserRpc<unknown>(env, context, "inventory_product_overview", {
      p_usaha_id: context.usahaId,
    });
    if (!Array.isArray(result)) throw new HttpError(503, "ASSISTANT_DOMAIN_RESPONSE_INVALID");
    const rows = result.filter(isObject);
    const filtered = search
      ? rows.filter((row) =>
        String(row.nama ?? "").toLocaleLowerCase("id").includes(search.toLocaleLowerCase("id")) ||
        String(row.kategori_nama ?? "").toLocaleLowerCase("id").includes(search.toLocaleLowerCase("id"))
      )
      : rows;
    const totals = filtered.reduce<{ total: number; ready: number; rented: number; attention: number; inactive: number }>((acc, row) => ({
      total: acc.total + (Number(row.total_unit) || 0),
      ready: acc.ready + (Number(row.ready_unit) || 0),
      rented: acc.rented + (Number(row.rented_unit) || 0),
      attention: acc.attention + (Number(row.attention_unit) || 0),
      inactive: acc.inactive + (Number(row.inactive_unit) || 0),
    }), { total: 0, ready: 0, rented: 0, attention: 0, inactive: 0 });

    return {
      inventory_type: "serialized_units",
      matched_products: filtered.length,
      totals,
      products: filtered.slice(0, 25).map((row) => ({
        barang_id: isUuid(row.barang_id) ? row.barang_id : null,
        nama: text(row.nama, 120),
        kategori: text(row.kategori_nama, 80) || null,
        status: text(row.status, 24),
        total_unit: Number(row.total_unit) || 0,
        ready_unit: Number(row.ready_unit) || 0,
        rented_unit: Number(row.rented_unit) || 0,
        attention_unit: Number(row.attention_unit) || 0,
        inspection_pending_unit: Number(row.inspection_pending_unit) || 0,
        maintenance_unit: Number(row.maintenance_unit) || 0,
        damaged_unit: Number(row.damaged_unit) || 0,
        lost_unit: Number(row.lost_unit) || 0,
        inactive_unit: Number(row.inactive_unit) || 0,
      })),
      as_of: new Date().toISOString(),
      timezone: context.timezone,
      truncated: filtered.length > 25,
      note: "Ringkasan ini hanya unit inventaris serialized; stok quantity/POS belum termasuk.",
    };
  }

  if (isOperationalTool(name)) {
    const allowedOperationalResources = new Set<DomainReadResource>([
      "barang", "varian_barang", "unit_barang", "lokasi", "riwayat_unit", "tarif_sewa",
      "penyewaan", "detail_pengembalian", "pemeriksaan", "temuan_pemeriksaan",
      "perawatan", "pemberitahuan",
    ]);
    const allowedOperationalRpcs = new Set<DomainRpcName>([
      "get_operational_rental_workspace",
      "get_operational_return_workspace",
      "admin_get_akasha_smart_booking",
      "admin_get_akasha_smart_booking_calendar",
      "admin_get_akasha_smart_booking_summary",
      "admin_list_akasha_smart_bookings",
      "akasha_assistant_inventory_overview",
    ]);
    return await executeOperationalTool({
      name,
      args,
      context: {
        usahaId: context.usahaId,
        adminId: context.adminId,
        timezone: context.timezone,
      },
      readTable: async (resource, params) => {
        if (!allowedOperationalResources.has(resource as DomainReadResource)) {
          throw new HttpError(400, "TOOL_NOT_ALLOWED");
        }
        return await callUserSelect<JsonObject>(env, context, resource as DomainReadResource, params);
      },
      readRpc: async (rpcName, rpcArgs) => {
        if (!allowedOperationalRpcs.has(rpcName as DomainRpcName)) {
          throw new HttpError(400, "TOOL_NOT_ALLOWED");
        }
        return await callUserRpc(env, context, rpcName as DomainRpcName, rpcArgs);
      },
    });
  }

  if (isModuleTool(name)) {
    const allowedModuleResources = new Set<DomainReadResource>([
      "barang", "varian_barang", "kategori_barang", "paket_sewa", "komponen_paket",
      "tarif_sewa", "penyewa", "pemasok", "pembelian", "detail_pembelian",
      "penerimaan_pembelian", "detail_penerimaan_pembelian", "penjualan", "reservasi",
      "permintaan_sewa", "promosi_katalog", "promosi_paket_sewa", "program_loyalitas",
      "kebijakan_diskon_checkout", "akun_keuangan", "testimoni",
    ]);
    const allowedModuleRpcs = new Set<DomainRpcName>([
      "finance_account_summary",
      "finance_dashboard_analytics",
      "finance_transaction_page",
      "finance_payment_page",
      "finance_expense_page",
      "get_operational_cash_policy",
      "finance_summary",
      "finance_expense_analysis",
      "finance_recorded_income_by_product",
      "finance_recorded_income_by_unit",
      "finance_retail_analysis",
      "finance_reconciliation",
      "akasha_assistant_inventory_overview",
      "admin_get_akasha_smart_booking_summary",
      "admin_list_akasha_smart_bookings",
      "admin_get_akasha_smart_booking",
      "admin_get_akasha_smart_booking_availability",
      "admin_create_akasha_smart_booking_from_assistant",
      "admin_update_akasha_smart_booking_items_from_assistant",
      "akasha_assistant_spreadsheet_sync_status",
      "akasha_assistant_create_action_proposal",
    ]);
    return await executeModuleTool({
      name,
      args,
      context: {
        authUserId: context.authUserId,
        adminId: context.adminId,
        usahaId: context.usahaId,
        timezone: context.timezone,
        requestId: context.requestId,
        conversationId: context.conversationId,
      },
      readTable: async (resource, params) => {
        if (!allowedModuleResources.has(resource as DomainReadResource)) {
          throw new HttpError(400, "TOOL_NOT_ALLOWED");
        }
        return await callUserSelect<JsonObject>(env, context, resource as DomainReadResource, params);
      },
      readRpc: async (rpcName, rpcArgs) => {
        if (!allowedModuleRpcs.has(rpcName as DomainRpcName)) {
          throw new HttpError(400, "TOOL_NOT_ALLOWED");
        }
        return await callUserRpc(env, context, rpcName as DomainRpcName, rpcArgs);
      },
    });
  }

  throw new HttpError(400, "TOOL_NOT_ALLOWED");
}

function boundedToolResult(value: unknown): unknown {
  const serialized = JSON.stringify(value);
  if (serialized.length <= MAX_TOOL_RESULT_CHARS) return value;
  return {
    truncated: true,
    message: "Hasil tool terlalu besar; minta ringkasan atau filter yang lebih spesifik.",
    preview: serialized.slice(0, MAX_TOOL_RESULT_CHARS),
  };
}

function boundedHistory(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const valid = raw.filter((item): item is JsonObject =>
    isObject(item) &&
    (item.role === "user" || item.role === "assistant") &&
    typeof item.content === "string"
  );

  const selected: ChatMessage[] = [];
  let remaining = MAX_CONTEXT_CHARS;
  for (let index = valid.length - 1; index >= 0; index -= 1) {
    const item = valid[index];
    const content = (item.content as string).slice(-remaining);
    if (!content) break;
    selected.push({ role: item.role as ChatMessage["role"], content });
    remaining -= content.length;
    if (remaining <= 0 || selected.length >= MAX_HISTORY_MESSAGES) break;
  }
  return selected.reverse();
}

function redactProviderSecrets(value: unknown, depth = 0): unknown {
  if (depth > 10) return null;
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => redactProviderSecrets(item, depth + 1));
  if (!isObject(value)) return value;
  const blocked = /^(access_code|portal_link_token|customer_access_token|session_token|credential_secret)$/i;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !blocked.test(key))
    .map(([key, item]) => [key, redactProviderSecrets(item, depth + 1)]));
}

async function runToolSafely(
  env: { url: string; serviceKey: string },
  context: AdminContext,
  call: NormalizedToolCall,
  allowedTools: ReadonlySet<string>,
): Promise<unknown> {
  if (!allowedTools.has(call.name)) {
    console.warn("Akasha Assistant blocked a tool outside the selected request toolset", call.name);
    return { error: "TOOL_NOT_IN_CURRENT_TOOLSET", message: publicMessage("TOOL_NOT_IN_CURRENT_TOOLSET") };
  }
  try {
    const executed=await executeAssistantTool(env, context, call.name, call.arguments);
    if(isObject(executed)&&isObject(executed.__assistant_client_action)){
      const action=executed.__assistant_client_action;
      if(action.type==="smart_booking_credentials"&&isUuid(action.smart_booking_id)&&
        typeof action.reference_code==="string"&&/^AK[A-HJ-NP-Z2-9]{6}$/.test(action.reference_code)&&
        typeof action.access_code==="string"&&/^[A-HJ-NP-Z2-9]{8}$/.test(action.access_code)&&
        typeof action.portal_link_token==="string"&&/^[0-9a-f]{64}$/i.test(action.portal_link_token)&&
        context.assistantActionResults.length<MAX_TOOL_CALLS_PER_TURN){
        context.assistantActionResults.push({
          type:"smart_booking_credentials",smart_booking_id:action.smart_booking_id,
          reference_code:action.reference_code,access_code:action.access_code,
          portal_link_token:action.portal_link_token,
          expires_at:typeof action.expires_at==="string"?action.expires_at:null,
        });
      }
      // Critical security boundary: only model_result is passed to Gemini/OpenRouter.
      return boundedToolResult(redactProviderSecrets(executed.model_result ?? { status: "created" }));
    }
    return boundedToolResult(redactProviderSecrets(executed));
  } catch (error) {
    const code = error instanceof HttpError ? error.code : error instanceof Error && /^[A-Z0-9_]+$/.test(error.message) ? error.message : "TOOL_EXECUTION_FAILED";
    console.error("Akasha Assistant domain tool failed", call.name, code);
    return { error: code, message: publicMessage(code) };
  }
}

async function generateGemini(
  apiKey: string,
  model: string,
  history: ChatMessage[],
  env: { url: string; serviceKey: string },
  context: AdminContext,
  mode: ConversationMode,
  detail: AssistantDetailLevel,
  requiredTool: RequiredDomainTool | null,
): Promise<ProviderResult> {
  const modelPath = model.replace(/^models\//, "");
  if (!isSafeModelId("gemini", modelPath)) throw new HttpError(400, "MODEL_ID_INVALID");

  const contents: JsonObject[] = history.map((item) => ({
    role: item.role === "assistant" ? "model" : "user",
    parts: [{ text: item.content }],
  }));
  const aggregate = createUsageAggregate();
  let toolCallCount = 0;
  const toolContext = history.filter((item) => item.role === "user").slice(-5).map((item) => item.content).join("\n");
  const selectedToolNames = selectAssistantToolNames(toolContext, mode, requiredTool);
  const allowedToolNames = requiredTool ? new Set<string>([requiredTool]) : selectedToolNames;
  const selectedGeminiTools = GEMINI_TOOL_DECLARATIONS.filter((tool) => selectedToolNames.has(tool.name));

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const requiresToolNow = Boolean(requiredTool && round === 0);
    const payload = await providerFetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(modelPath) + ":generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: buildAssistantSystemPrompt(mode, detail, {
            usahaName: context.usahaName,
            timezone: context.timezone,
            nowIso: new Date().toISOString(),
            defaultToleranceHours: context.defaultToleranceHours,
          }) }] },
          contents,
          ...(requiredTool && round > 0
            ? { toolConfig: { functionCallingConfig: { mode: "NONE" } } }
            : {
              tools: [{ functionDeclarations: requiredTool
                ? GEMINI_TOOL_DECLARATIONS.filter((tool) => tool.name === requiredTool)
                : selectedGeminiTools }],
              toolConfig: { functionCallingConfig: { mode: requiredTool ? "ANY" : "AUTO" } },
            }),
          // Gemini 3.x ignores or rejects custom sampling parameters such as temperature.
          // LOW preserves some reasoning for tool selection without defaulting to high token use.
          generationConfig: {
            // The first forced-tool turn only needs a compact function call, not a full answer.
            maxOutputTokens: requiresToolNow ? 768 : assistantOutputTokenBudget(mode, detail),
            thinkingConfig: { thinkingLevel: "LOW" },
          },
        }),
      },
      requiresToolNow ? PROVIDER_TOOL_CALL_TIMEOUT_MS : PROVIDER_TIMEOUT_MS,
    );
    const normalized = normalizeGeminiCompletion(payload);
    addUsage(aggregate, normalized.usage);

    if (normalized.toolCalls.length === 0) {
      if (round === 0 && requiredTool) throw new HttpError(502, "REQUIRED_DATA_TOOL_NOT_CALLED");
      return {
        text: normalized.text,
        effectiveModel: modelPath,
        usage: finishUsage(aggregate),
        toolCallCount,
      };
    }

    if (!normalized.geminiTurn || round === MAX_TOOL_ROUNDS - 1 ||
        toolCallCount + normalized.toolCalls.length > MAX_TOOL_CALLS_PER_TURN) {
      throw new HttpError(502, "TOOL_ITERATION_LIMIT");
    }
    if (normalized.toolCalls.some((call) => !call.id || call.id.length > 180)) {
      throw new HttpError(502, "PROVIDER_TOOL_CALL_ID_MISSING");
    }

    // Keep the provider's model turn intact so Gemini thought signatures survive tool round-trips.
    contents.push(normalized.geminiTurn);
    const responseParts: JsonObject[] = [];
    for (const call of normalized.toolCalls) {
      const result = await runToolSafely(env, context, call, allowedToolNames);
      const functionResponse: JsonObject = { id: call.id, name: call.name, response: { result } };
      responseParts.push({ functionResponse });
      toolCallCount += 1;
    }
    contents.push({ role: "user", parts: responseParts });
  }

  throw new HttpError(502, "TOOL_ITERATION_LIMIT");
}

async function generateOpenRouter(
  apiKey: string,
  model: string,
  history: ChatMessage[],
  env: { url: string; serviceKey: string },
  context: AdminContext,
  mode: ConversationMode,
  detail: AssistantDetailLevel,
  requiredTool: RequiredDomainTool | null,
): Promise<ProviderResult> {
  if (!isSafeModelId("openrouter", model)) throw new HttpError(400, "MODEL_ID_INVALID");

  const messages: JsonObject[] = [
    { role: "system", content: buildAssistantSystemPrompt(mode, detail, {
      usahaName: context.usahaName,
      timezone: context.timezone,
      nowIso: new Date().toISOString(),
      defaultToleranceHours: context.defaultToleranceHours,
    }) },
    ...history.map((item) => ({ role: item.role, content: item.content })),
  ];
  const aggregate = createUsageAggregate();
  let effectiveModel = model;
  let toolCallCount = 0;
  const toolContext = history.filter((item) => item.role === "user").slice(-5).map((item) => item.content).join("\n");
  const selectedToolNames = selectAssistantToolNames(toolContext, mode, requiredTool);
  const allowedToolNames = requiredTool ? new Set<string>([requiredTool]) : selectedToolNames;
  const selectedOpenRouterTools = OPENROUTER_TOOLS.filter((tool) => selectedToolNames.has(tool.function.name));

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const requiresToolNow = Boolean(requiredTool && round === 0);
    const payload = await providerFetch(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + apiKey,
        },
        body: JSON.stringify({
          model,
          messages,
          ...(requiredTool && round > 0
            ? { tool_choice: "none" }
            : {
              tools: requiredTool
                ? OPENROUTER_TOOLS.filter((tool) => tool.function.name === requiredTool)
                : selectedOpenRouterTools,
              tool_choice: requiredTool ? "required" : "auto",
            }),
          // Explicitly enable reasoning for models that expose it; exact reasoning state is replayed below.
          reasoning: model === "z-ai/glm-5.3:free"
            ? { enabled: true, effort: "low" }
            : { enabled: true },
          temperature: 0.3,
          max_tokens: requiresToolNow ? 768 : assistantOutputTokenBudget(mode, detail),
          usage: { include: true },
          // Never route production business data to providers that retain or train on requests.
          // Free NVIDIA endpoints explicitly disclose collection/use restrictions and may fail this gate.
          provider: {
            data_collection: "deny",
            zdr: true,
            allow_fallbacks: false,
            require_parameters: true,
          },
        }),
      },
      requiresToolNow ? PROVIDER_TOOL_CALL_TIMEOUT_MS : PROVIDER_TIMEOUT_MS,
    );
    const normalized = normalizeOpenRouterCompletion(payload);
    addUsage(aggregate, normalized.usage);
    effectiveModel = normalized.usage.effectiveModel ?? effectiveModel;

    if (normalized.toolCalls.length === 0) {
      if (round === 0 && requiredTool) throw new HttpError(502, "REQUIRED_DATA_TOOL_NOT_CALLED");
      return {
        text: normalized.text,
        effectiveModel,
        usage: finishUsage(aggregate),
        toolCallCount,
      };
    }

    if (round === MAX_TOOL_ROUNDS - 1 ||
        toolCallCount + normalized.toolCalls.length > MAX_TOOL_CALLS_PER_TURN) {
      throw new HttpError(502, "TOOL_ITERATION_LIMIT");
    }

    const providerCalls = normalized.toolCalls.map((call) => ({
      id: call.id ?? crypto.randomUUID(),
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.arguments) },
    }));
    const assistantToolTurn: JsonObject = {
      role: "assistant",
      content: normalized.text || null,
      tool_calls: providerCalls,
    };
    if (normalized.openRouterReasoningDetails) {
      // Preserve the provider's opaque reasoning state exactly as required by reasoning models.
      assistantToolTurn.reasoning_details = normalized.openRouterReasoningDetails;
    }
    messages.push(assistantToolTurn);

    for (let index = 0; index < normalized.toolCalls.length; index += 1) {
      const call = normalized.toolCalls[index];
      const providerCall = providerCalls[index];
      const result = await runToolSafely(env, context, call, allowedToolNames);
      messages.push({
        role: "tool",
        tool_call_id: providerCall.id,
        content: JSON.stringify(result),
      });
      toolCallCount += 1;
    }
  }

  throw new HttpError(502, "TOOL_ITERATION_LIMIT");
}

async function generate(
  provider: ProviderId,
  model: string,
  history: ChatMessage[],
  env: { url: string; serviceKey: string },
  context: AdminContext,
  mode: ConversationMode,
  detail: AssistantDetailLevel,
  requiredTool: RequiredDomainTool | null,
): Promise<ProviderResult> {
  const config = getProviderConfig(provider);
  if (!config.apiKey) throw new HttpError(503, "PROVIDER_NOT_CONFIGURED");
  const result = provider === "gemini"
    ? await generateGemini(config.apiKey, model, history, env, context, mode, detail, requiredTool)
    : await generateOpenRouter(config.apiKey, model, history, env, context, mode, detail, requiredTool);
  return { ...result, text: normalizeAdminFacingAnswer(result.text) };
}

function publicMessage(code: string): string {
  const messages: Record<string, string> = {
    PROVIDER_NOT_CONFIGURED: "API key provider ini belum dikonfigurasi di server.",
    PROVIDER_AUTHENTICATION_FAILED: "Autentikasi provider gagal. Periksa konfigurasi API key di server.",
    PROVIDER_RATE_LIMITED: "Provider sedang membatasi permintaan. Coba kembali beberapa saat lagi.",
    PROVIDER_UNAVAILABLE: "Provider sedang tidak tersedia. Coba kembali nanti atau pilih provider/model lain.",
    PROVIDER_TIMEOUT: "Provider terlalu lama merespons. Coba kembali atau pilih model yang lebih responsif; data bisnis tidak diubah.",
    PROVIDER_REQUEST_REJECTED: "Provider menolak permintaan. Periksa model dan format permintaan.",
    PROVIDER_TOOL_CALL_ID_MISSING: "Provider tidak mengembalikan ID pemanggilan fungsi yang valid. Permintaan dihentikan agar konteks tool tetap konsisten.",
    PROVIDER_NO_COMPLIANT_ENDPOINT: "Tidak ada endpoint provider yang memenuhi kebijakan privasi ZDR dan larangan penggunaan data. Model gratis tertentu mungkin tidak memenuhi persyaratan ini.",
    UPSTREAM_RESPONSE_TOO_LARGE: "Respons provider terlalu besar untuk diproses dengan aman.",
    PROVIDER_CONTENT_BLOCKED: "Provider tidak dapat menghasilkan jawaban untuk permintaan ini.",
    PROVIDER_EMPTY_RESPONSE: "Provider mengembalikan jawaban kosong. Silakan coba kembali.",
    MODEL_NOT_SELECTED: "Pilih provider dan model terlebih dahulu pada pengaturan Akasha Assistant.",
    MODEL_NOT_AVAILABLE: "Model yang dipilih tidak tersedia di katalog provider saat ini.",
    MODEL_TOOL_CALLING_UNSUPPORTED: "Pilih model yang mendukung pemanggilan data operasional.",
    MODEL_TOOL_CALLING_UNVERIFIED: "Kemampuan tool calling model ini belum terverifikasi. Pilih model yang sudah ditandai mendukung pemanggilan data operasional.",
    MESSAGE_INVALID: "Pesan harus berisi teks dan tidak boleh melebihi 8.000 karakter.",
    CONVERSATION_MODE_INVALID: "Mode percakapan tidak dikenali.",
    ASSISTANT_DATABASE_UNAVAILABLE: "Layanan data Akasha Assistant sedang tidak tersedia.",
    ASSISTANT_BACKEND_NOT_CONFIGURED: "Konfigurasi backend Akasha Assistant belum lengkap.",
    ASSISTANT_DOMAIN_BACKEND_NOT_CONFIGURED: "Konfigurasi akses data operasional Akasha Assistant belum lengkap.",
    ASSISTANT_DOMAIN_ACCESS_DENIED: "Akses data operasional tidak diizinkan untuk akun ini.",
    ASSISTANT_DOMAIN_QUERY_INVALID: "Permintaan data operasional tidak valid.",
    ASSISTANT_DOMAIN_READ_FAILED: "Data operasional belum dapat dimuat.",
    ASSISTANT_DOMAIN_RESPONSE_INVALID: "Data operasional mengembalikan format yang tidak valid.",
    ASSISTANT_DOMAIN_RECORD_NOT_FOUND: "Data yang diminta tidak ditemukan.",
    TOOL_ARGUMENTS_INVALID: "Parameter pencarian data operasional tidak valid.",
    TOOL_NOT_ALLOWED: "Permintaan tool tidak diizinkan.",
    TOOL_NOT_IN_CURRENT_TOOLSET: "Tool tersebut tidak tersedia untuk konteks permintaan ini.",
    TOOL_ITERATION_LIMIT: "Permintaan memerlukan terlalu banyak langkah data. Persempit pertanyaan lalu coba kembali.",
    REQUIRED_DATA_TOOL_NOT_CALLED: "Model tidak menjalankan pemeriksaan database yang diwajibkan. Permintaan dihentikan agar tidak memberi jawaban tanpa bukti; coba kembali atau pilih model lain.",
    ASSISTANT_DETAIL_LEVEL_INVALID: "Tingkat detail jawaban tidak dikenali.",
    TOOL_EXECUTION_FAILED: "Salah satu sumber data operasional belum dapat diproses.",
  };
  return messages[code] ?? "Permintaan Akasha Assistant tidak dapat diproses.";
}

async function recordUsage(
  env: { url: string; serviceKey: string },
  context: AdminContext,
  input: {
    requestId: string;
    conversationId: string | null;
    provider: ProviderId;
    model: string;
    status: "succeeded" | "failed";
    inputTokens?: number | null;
    outputTokens?: number | null;
    totalTokens?: number | null;
    cost?: number | null;
    latencyMs: number;
    providerRequestId?: string | null;
    errorCode?: string | null;
    toolCallCount?: number;
  },
): Promise<void> {
  try {
    await callRpc(env, "akasha_assistant_record_usage", {
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
      p_request_id: input.requestId,
      p_conversation_id: input.conversationId,
      p_provider: input.provider,
      p_model_id: input.model,
      p_status: input.status,
      p_input_tokens: input.inputTokens ?? null,
      p_output_tokens: input.outputTokens ?? null,
      p_total_tokens: input.totalTokens ?? null,
      p_reported_cost: input.cost ?? null,
      p_cost_currency: input.cost === null || input.cost === undefined ? null : "USD",
      p_latency_ms: input.latencyMs,
      p_provider_request_id: input.providerRequestId ?? null,
      p_error_code: input.errorCode ?? null,
      p_tool_call_count: input.toolCallCount ?? 0,
    });
  } catch (error) {
    console.error("Akasha Assistant usage persistence failed", error instanceof HttpError ? error.code : "USAGE_WRITE_FAILED");
  }
}

async function readLimitedBody(request: Request, maxBytes: number): Promise<string> {
  if (!request.body) throw new HttpError(400, "EMPTY_REQUEST_BODY");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let received = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      received += chunk.value.byteLength;
      if (received > maxBytes) {
        await reader.cancel();
        throw new HttpError(413, "PAYLOAD_TOO_LARGE");
      }
      parts.push(decoder.decode(chunk.value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join("");
  } finally {
    reader.releaseLock();
  }
}

async function handleAction(request: Request, body: JsonObject): Promise<{ body: JsonObject; status: number }> {
  const usahaId = body.usaha_id;
  if (!isUuid(usahaId)) throw new HttpError(400, "USAHA_ID_INVALID");

  const env = supabaseEnvironment();
  const context = await authenticateAdmin(request, usahaId);
  const action = text(body.action, 48);

  if (action === "settings.get") {
    const settings = await callRpc<JsonObject>(env, "akasha_assistant_get_settings", {
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
    });
    return {
      status: 200,
      body: {
        settings,
        providers: {
          gemini: { configured: getProviderConfig("gemini").configured },
          openrouter: { configured: getProviderConfig("openrouter").configured },
        },
      },
    };
  }

  if (action === "models.list") {
    if (body.provider !== undefined && !isProviderId(body.provider)) {
      throw new HttpError(400, "PROVIDER_INVALID");
    }
    const stored = await callRpc<JsonObject>(env, "akasha_assistant_get_settings", {
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
    });
    const provider = isProviderId(body.provider) ? body.provider :
      isProviderId(stored.provider) ? stored.provider : null;
    if (!provider) throw new HttpError(400, "PROVIDER_REQUIRED");
    const models = await listProviderModels(provider);
    return { status: 200, body: { provider, models } };
  }

  if (action === "settings.update") {
    if (!isProviderId(body.provider) || !isSafeModelId(body.provider, body.model_id)) {
      throw new HttpError(400, "PROVIDER_OR_MODEL_INVALID");
    }
    if (!getProviderConfig(body.provider).configured) throw new HttpError(503, "PROVIDER_NOT_CONFIGURED");
    const models = await listProviderModels(body.provider);
    const selectedModel = models.find((model) => model.id === body.model_id);
    if (!selectedModel) throw new HttpError(400, "MODEL_NOT_AVAILABLE");
    if (selectedModel.toolCalling !== "supported") {
      throw new HttpError(400, selectedModel.toolCalling === "unsupported"
        ? "MODEL_TOOL_CALLING_UNSUPPORTED"
        : "MODEL_TOOL_CALLING_UNVERIFIED");
    }

    const settings = await callRpc<JsonObject>(env, "akasha_assistant_set_settings", {
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
      p_provider: body.provider,
      p_model_id: body.model_id,
    });
    return { status: 200, body: { settings } };
  }

  if (action === "conversations.list") {
    const conversations = await callRpc<unknown>(env, "akasha_assistant_list_conversations", {
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
      p_limit: 30,
    });
    return { status: 200, body: { conversations } };
  }

  if (action === "conversation.delete") {
    if (!isUuid(body.conversation_id)) throw new HttpError(400, "CONVERSATION_ID_INVALID");
    const result = await callRpc<JsonObject>(env, "akasha_assistant_delete_conversation", {
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
      p_conversation_id: body.conversation_id,
    });
    if (result.deleted !== true || result.conversation_id !== body.conversation_id) {
      throw new HttpError(503, "ASSISTANT_CONVERSATION_DELETE_UNVERIFIED");
    }
    return { status: 200, body: { deleted: true, conversation_id: body.conversation_id } };
  }

  if (action === "conversation.create") {
    if (body.mode !== undefined && body.mode !== null && !isConversationMode(body.mode)) {
      throw new HttpError(400, "CONVERSATION_MODE_INVALID");
    }
    const mode: ConversationMode = isConversationMode(body.mode) ? body.mode : "assistant";
    const conversation = await callRpc<JsonObject>(env, "akasha_assistant_open_conversation", {
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
      p_conversation_id: null,
      p_mode: mode,
      p_title: text(body.title, 120) || null,
    });
    return { status: 201, body: { conversation } };
  }

  if (action === "conversation.messages") {
    if (!isUuid(body.conversation_id)) throw new HttpError(400, "CONVERSATION_ID_INVALID");
    const messages = await callRpc<unknown>(env, "akasha_assistant_list_messages", {
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
      p_conversation_id: body.conversation_id,
      p_limit: 40,
    });
    return { status: 200, body: { messages } };
  }

  if (action === "chat") {
    const message = normalizeUserMessage(body.message);
    if (!message) throw new HttpError(400, "MESSAGE_INVALID");
    if (body.conversation_id !== undefined && body.conversation_id !== null && !isUuid(body.conversation_id)) {
      throw new HttpError(400, "CONVERSATION_ID_INVALID");
    }

    const settings = await callRpc<JsonObject>(env, "akasha_assistant_get_settings", {
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
    });
    const provider = isProviderId(settings.provider) ? settings.provider : null;
    const model = provider && isSafeModelId(provider, settings.model_id) ? settings.model_id : null;
    if (!provider || !model) throw new HttpError(400, "MODEL_NOT_SELECTED");
    if (!getProviderConfig(provider).configured) throw new HttpError(503, "PROVIDER_NOT_CONFIGURED");

    if (body.mode !== undefined && body.mode !== null && !isConversationMode(body.mode)) {
      throw new HttpError(400, "CONVERSATION_MODE_INVALID");
    }
    const mode: ConversationMode = isConversationMode(body.mode) ? body.mode : "assistant";
    if (body.detail_level !== undefined && body.detail_level !== null &&
        !["auto", "concise", "detailed"].includes(String(body.detail_level))) {
      throw new HttpError(400, "ASSISTANT_DETAIL_LEVEL_INVALID");
    }
    const detailLevel = resolveAssistantDetailLevel(body.detail_level);
    const opened = await callRpc<JsonObject>(env, "akasha_assistant_open_conversation", {
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
      p_conversation_id: body.conversation_id ?? null,
      p_mode: mode,
      p_title: message.slice(0, 100),
    });
    const conversationId = opened.conversation_id;
    if (!isUuid(conversationId)) throw new HttpError(503, "CONVERSATION_CREATE_FAILED");
    context.conversationId = conversationId;

    const requestId = context.requestId;
    await callRpc(env, "akasha_assistant_save_message", {
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
      p_conversation_id: conversationId,
      p_request_id: requestId,
      p_role: "user",
      p_content: message,
      p_provider: null,
      p_model_id: null,
    });

    const rawMessages = await callRpc<unknown>(env, "akasha_assistant_list_messages", {
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
      p_conversation_id: conversationId,
      p_limit: MAX_HISTORY_MESSAGES,
    });
    const history = boundedHistory(rawMessages);
    if (!history.length) throw new HttpError(503, "ASSISTANT_CONTEXT_UNAVAILABLE");

    const startedAt = Date.now();
    try {
      const recentUserContext = history.slice(-9).filter((item) => item.role === "user").map((item) => item.content).join("\n");
      const requiredTool = inferRequiredDomainTool(message, recentUserContext);
      const completion = await generate(provider, model, history, env, context, mode, detailLevel, requiredTool);
      await callRpc(env, "akasha_assistant_save_message", {
        p_auth_user_id: context.authUserId,
        p_usaha_id: context.usahaId,
        p_conversation_id: conversationId,
        p_request_id: requestId,
        p_role: "assistant",
        p_content: completion.text,
        p_provider: provider,
        p_model_id: completion.effectiveModel,
      });

      const latencyMs = Math.max(0, Date.now() - startedAt);
      await recordUsage(env, context, {
        requestId,
        conversationId,
        provider,
        model: completion.effectiveModel,
        status: "succeeded",
        inputTokens: completion.usage.inputTokens,
        outputTokens: completion.usage.outputTokens,
        totalTokens: completion.usage.totalTokens,
        cost: completion.usage.reportedCost,
        latencyMs,
        providerRequestId: completion.usage.providerRequestId,
        toolCallCount: completion.toolCallCount,
      });

      return {
        status: 200,
        body: {
          conversation_id: conversationId,
          request_id: requestId,
          answer: completion.text,
          provider,
          model: completion.effectiveModel,
          detail_level: detailLevel,
          usage: {
            input_tokens: completion.usage.inputTokens,
            output_tokens: completion.usage.outputTokens,
            total_tokens: completion.usage.totalTokens,
            reported_cost: completion.usage.reportedCost,
            cost_currency: completion.usage.costCurrency,
            latency_ms: latencyMs,
            tool_call_count: completion.toolCallCount,
          },
          // Private one-time credentials are returned only to the authenticated admin client.
          // They are never persisted in conversation messages or included in provider tool results.
          admin_action_results: context.assistantActionResults,
        },
      };
    } catch (error) {
      const code = error instanceof HttpError
        ? error.code
        : error instanceof Error && /^[A-Z0-9_]+$/.test(error.message)
          ? error.message
          : "PROVIDER_REQUEST_FAILED";
      const latencyMs = Math.max(0, Date.now() - startedAt);
      await recordUsage(env, context, {
        requestId,
        conversationId,
        provider,
        model,
        status: "failed",
        latencyMs,
        errorCode: code,
        toolCallCount: 0,
      });
      console.error("Akasha Assistant generation failed", code);
      if(context.assistantActionResults.length>0){
        const safeAnswer="Smart Booking berhasil dicatat. Provider AI gagal menyelesaikan ringkasan akhir, tetapi hasil booking dan akses customer sudah tersedia pada detail Smart Booking. Kode dan tautan login hanya ditampilkan di halaman admin.";
        try{
          await callRpc(env,"akasha_assistant_save_message",{
            p_auth_user_id:context.authUserId,p_usaha_id:context.usahaId,
            p_conversation_id:conversationId,p_request_id:requestId,
            p_role:"assistant",p_content:safeAnswer,p_provider:provider,p_model_id:model,
          });
        }catch{/* Booking credentials still return through the authenticated side channel. */}
        return{
          status:200,
          body:{
            conversation_id:conversationId,request_id:requestId,answer:safeAnswer,
            provider,model,detail_level:detailLevel,
            usage:{input_tokens:null,output_tokens:null,total_tokens:null,reported_cost:null,cost_currency:null,latency_ms:latencyMs,tool_call_count:context.assistantActionResults.length},
            admin_action_results:context.assistantActionResults,
          },
        };
      }
      throw error instanceof HttpError ? error : new HttpError(502, code);
    }
  }

  throw new HttpError(404, "ACTION_NOT_FOUND");
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("Origin") ?? "";

  if (request.method === "OPTIONS") {
    if (origin && !isAllowedOrigin(origin)) {
      return response({ error: "ORIGIN_NOT_ALLOWED" }, 403, "");
    }
    return new Response(null, {
      status: 204,
      headers: {
        ...corsHeaders,
        ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
      },
    });
  }

  if (request.method !== "POST") return response({ error: "METHOD_NOT_ALLOWED" }, 405, origin);
  if (origin && !isAllowedOrigin(origin)) return response({ error: "ORIGIN_NOT_ALLOWED" }, 403, "");

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
    return response({ error: "PAYLOAD_TOO_LARGE" }, 413, origin);
  }

  let body: unknown;
  try {
    const raw = await readLimitedBody(request, MAX_REQUEST_BYTES);
    body = JSON.parse(raw);
  } catch (error) {
    if (error instanceof HttpError) {
      return response({ error: error.code, message: publicMessage(error.code) }, error.status, origin);
    }
    return response({ error: "INVALID_JSON" }, 400, origin);
  }
  if (!isObject(body)) return response({ error: "INVALID_PAYLOAD" }, 400, origin);

  try {
    const result = await handleAction(request, body);
    return response(result.body, result.status, origin);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const code = error instanceof HttpError ? error.code : "INTERNAL_ERROR";
    if (status >= 500) console.error("Akasha Assistant request failed", code);
    return response({ error: code, message: publicMessage(code) }, status, origin);
  }
});
