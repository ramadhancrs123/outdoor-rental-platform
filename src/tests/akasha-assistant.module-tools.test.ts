import { describe, expect, it, vi } from "vitest";
import {
  executeModuleTool,
  isModuleTool,
  MODULE_TOOL_DEFINITIONS,
  type ModuleRpcReader,
  type ModuleTableReader,
} from "../../supabase/functions/akasha-assistant/module-tools";

const context = {
  authUserId: "33333333-3333-4333-8333-333333333333",
  adminId: "22222222-2222-4222-8222-222222222222",
  usahaId: "11111111-1111-4111-8111-111111111111",
  timezone: "Asia/Jakarta",
  requestId: "44444444-4444-4444-8444-444444444444",
  conversationId: "55555555-5555-4555-8555-555555555555",
};

function readers(
  table: ModuleTableReader,
  rpc: ModuleRpcReader = async () => null,
) {
  return { readTable: table, readRpc: rpc, context };
}

describe("Akasha Assistant module tools", () => {
  it("registers read tools plus the bounded Smart Booking create/edit commands only", () => {
    const names = MODULE_TOOL_DEFINITIONS.map((tool) => tool.name);
    expect(names).toContain("search_catalog_products");
    expect(names).toContain("search_catalog_packages");
    expect(names).toContain("get_operational_cash_status");
    expect(names).toContain("get_supplier_performance");
    expect(names).toContain("get_testimonial_digest");
    expect(names).toContain("create_smart_booking");
    expect(names).toContain("update_smart_booking_items");
    expect(isModuleTool("get_finance_dashboard")).toBe(true);
    expect(isModuleTool("execute_approved_cash_transfer")).toBe(false);
    expect(names.filter((name) => /execute|approve|delete|publish/i.test(name))).toEqual([]);
    expect(names.filter((name) => /create|update/i.test(name))).toEqual([
      "create_smart_booking",
      "update_smart_booking_items",
    ]);
  });

  it("creates a Smart Booking through the trusted admin command and isolates customer credentials from the model result", async () => {
    const productId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const accessCode = "ABCDEFG2";
    const portalToken = "a".repeat(64);
    const readTable = vi.fn<ModuleTableReader>(async (resource) => {
      if (resource === "barang") return { total: 1, rows: [{ barang_id: productId, status: "active", is_public: true, is_rentable: true }] };
      if (resource === "tarif_sewa") return { total: 1, rows: [{ tarif_sewa_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", durasi_unit: "hari", durasi_nilai: 1 }] };
      return { total: 0, rows: [] };
    });
    const readRpc = vi.fn<ModuleRpcReader>(async (name) => {
      if (name === "admin_create_akasha_smart_booking_from_assistant") return {
        smart_booking_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        reference_code: "AKABC234",
        reservation_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        reservation_number: "RSV-2026-001",
        request_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        workflow_status: "received",
        line_count: 1,
        quote_total: 250000,
        access_code: accessCode,
        portal_link_token: portalToken,
        expires_at: "2027-03-01T00:00:00.000Z",
      };
      if (name === "admin_get_akasha_smart_booking_availability") return {
        inventory_is_reserved: false,
        lines: [{ status: "ready_now", requested_quantity: 1 }],
      };
      if (name === "admin_get_akasha_smart_booking") return {
        requested_pickup_date: "2026-12-27",
        requested_return_date: "2026-12-29",
        lines: [{ kind: "rental", name: "Tenda 4P", quantity: 1, unit_price: 250000, tarif_sewa_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }],
      };
      return null;
    });
    const result = await executeModuleTool({
      name: "create_smart_booking",
      args: {
        customer_name: "Budi Santoso",
        customer_phone: "081234567890",
        pickup_date: "2026-12-27",
        return_date: "2026-12-29",
        items: [{ barang_id: productId }],
      },
      ...readers(readTable, readRpc),
    }) as {
      __assistant_client_action: { access_code: string; portal_link_token: string };
      model_result: Record<string, unknown>;
    };

    expect(readRpc).toHaveBeenCalledWith("admin_create_akasha_smart_booking_from_assistant", expect.objectContaining({
      p_usaha_id: context.usahaId,
      p_customer_name: "Budi Santoso",
      p_customer_phone: "081234567890",
      p_pickup_date: "2026-12-27",
      p_return_date: "2026-12-29",
      p_items: [{ barang_id: productId, jumlah: 1 }],
      p_idempotency_key: context.requestId,
    }));
    expect(result.__assistant_client_action).toMatchObject({
      access_code: accessCode,
      portal_link_token: portalToken,
    });
    const modelPayload = JSON.stringify(result.model_result);
    expect(modelPayload).toContain("AKABC234");
    expect(modelPayload).not.toContain(accessCode);
    expect(modelPayload).not.toContain(portalToken);
    expect(result.model_result).toMatchObject({
      status: "created",
      credentials_issued: true,
      stock_lock_created: false,
      estimate: { status: "complete", total: 500000, currency_code: "IDR" },
    });
  });

  it("rejects Smart Booking targets that are not active rentable catalog items", async () => {
    const readTable = vi.fn<ModuleTableReader>(async () => ({ total: 0, rows: [] }));
    await expect(executeModuleTool({
      name: "create_smart_booking",
      args: {
        customer_name: "Budi Santoso",
        customer_phone: "081234567890",
        pickup_date: "2026-12-27",
        return_date: "2026-12-29",
        items: [{ barang_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", jumlah: 1 }],
      },
      ...readers(readTable),
    })).rejects.toThrow("CATALOG_TARGET_NOT_RENTABLE");
  });

  it("updates the complete Smart Booking item list with optimistic revision and verifies the saved revision", async () => {
    const bookingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const productId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const readRpc = vi.fn<ModuleRpcReader>(async (name) => {
      if (name === "admin_get_akasha_smart_booking") {
        const count = readRpc.mock.calls.filter(([callName]) => callName === "admin_get_akasha_smart_booking").length;
        return {
          smart_booking_id: bookingId,
          revision: count === 1 ? 4 : 5,
          workflow_status: "received",
          requested_pickup_date: "2026-12-27",
          requested_return_date: "2026-12-29",
          lines: [{
            line_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            kind: "rental",
            barang_id: productId,
            varian_barang_id: null,
            paket_sewa_id: null,
            quantity: 2,
            unit_price: 175000,
            tarif_sewa_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          }],
        };
      }
      if (name === "admin_update_akasha_smart_booking_items_from_assistant") return {
        smart_booking_id: bookingId, revision: 5, line_count: 1, quote_total: 175000, inventory_effect: "none",
      };
      if (name === "admin_get_akasha_smart_booking_availability") return {
        lines: [{ status: "potential_return_may_help" }],
      };
      return null;
    });

    const result = await executeModuleTool({
      name: "update_smart_booking_items",
      args: {
        smart_booking_id: bookingId,
        expected_revision: 4,
        items: [{ kind: "rental", barang_id: productId, jumlah: 2 }],
      },
      ...readers(vi.fn<ModuleTableReader>(async (resource) => resource === "tarif_sewa"
        ? ({ rows: [{ tarif_sewa_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", durasi_unit: "hari", durasi_nilai: 1 }], total: 1 })
        : ({ rows: [], total: 0 })), readRpc),
    }) as Record<string, unknown>;

    expect(readRpc).toHaveBeenCalledWith("admin_update_akasha_smart_booking_items_from_assistant", expect.objectContaining({
      p_smart_booking_id: bookingId,
      p_expected_revision: 4,
      p_items: [{ kind: "rental", barang_id: productId, jumlah: 2 }],
      p_idempotency_key: expect.stringMatching(new RegExp("^" + context.requestId + "-[0-9a-f]{8}$")),
    }));
    expect(result).toMatchObject({
      status: "updated", smart_booking_id: bookingId, revision: 5,
      estimate: { status: "complete", total: 700000, currency_code: "IDR" },
      read_after_write_verified: true, inventory_effect: "none",
    });
  });

  it("searches product names, variant names, and category names through separate tenant-scoped resources", async () => {
    const readTable = vi.fn<ModuleTableReader>(async (resource) => {
      if (resource === "kategori_barang") {
        return { total: 1, rows: [{ kategori_barang_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", nama: "Shelter" }] };
      }
      if (resource === "barang") {
        return { total: 1, rows: [{
          barang_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          nama: "Tenda Dome", kategori_barang_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          status: "active", is_rentable: true, is_sellable: false,
          inventory_mode: "serialized", harga_jual: null,
        }] };
      }
      if (resource === "varian_barang") {
        return { total: 0, rows: [] };
      }
      return { total: 0, rows: [] };
    });
    const result = await executeModuleTool({
      name: "search_catalog_products",
      args: { search: "Shelter", status: "active" },
      ...readers(readTable),
    }) as { products: Array<{ name: string; category: string | null }>; matching: { products: number } };

    expect(result.matching.products).toBe(1);
    expect(result.products[0]).toMatchObject({ name: "Tenda Dome", category: "Shelter" });
    expect(readTable).toHaveBeenCalledWith("kategori_barang", expect.any(URLSearchParams));
    const productCall = readTable.mock.calls.find((call) => call[0] === "barang");
    expect(productCall?.[1].get("or")).toContain("kategori_barang_id.in.");
  });

  it("returns active package search candidates without leaking internal notes or mutating the package", async () => {
    const readTable = vi.fn<ModuleTableReader>(async () => ({
      total: 1,
      rows: [{
        paket_sewa_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        nama: "Paket Camping",
        deskripsi: "Paket tenda dan perlengkapan",
        harga_dasar: 250000,
        currency_code: "IDR",
        status: "active",
        is_public: true,
      }],
    }));
    const result = await executeModuleTool({
      name: "search_catalog_packages",
      args: { search: "Camping" },
      ...readers(readTable),
    }) as { items: Array<{ id: string; name: string; base_price: number }> };
    expect(result.items[0]).toMatchObject({ name: "Paket Camping", base_price: 250000 });
    expect(readTable).toHaveBeenCalledTimes(1);
  });

  it("returns tenant renter activity without phone, address, or private notes", async () => {
    const renterId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const readTable = vi.fn<ModuleTableReader>(async (resource) => {
      if (resource === "penyewa") return {
        total: 1,
        rows: [{ penyewa_id: renterId, nama_lengkap: "Pelanggan Rahasia", nomor_telepon: "081234567890", alamat: "Alamat pribadi", catatan_internal: "private note", status: "active", created_at: "2026-01-01T00:00:00Z" }],
      };
      if (resource === "penyewaan") return {
        total: 2,
        rows: [{ penyewaan_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", nomor_penyewaan: "R-01", status: "active", jadwal_mulai: "2026-12-20T00:00:00Z", jadwal_kembali: "2026-12-22T00:00:00Z" }],
      };
      if (resource === "penjualan") return {
        total: 1,
        rows: [{ penjualan_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", nomor_penjualan: "S-01", status: "completed", payment_status: "paid", total_amount: 30000, currency_code: "IDR" }],
      };
      return { total: 0, rows: [] };
    });
    const result = await executeModuleTool({
      name: "get_renter_operational_summary",
      args: { renter_id: renterId },
      ...readers(readTable),
    });
    const serialized = JSON.stringify(result);
    expect(serialized).toContain("Pelanggan Rahasia");
    expect(serialized).toContain("R-01");
    expect(serialized).not.toContain("081234567890");
    expect(serialized).not.toContain("Alamat pribadi");
    expect(serialized).not.toContain("private note");
  });

  it("checks only the exact Kas Operasional account and never falls back to other operational accounts", async () => {
    const readTable = vi.fn<ModuleTableReader>(async (resource) => {
      if (resource === "akun_keuangan") return { total: 1, rows: [{
        akun_keuangan_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        nama_akun: "Kas Operasional", status: "active", fungsi_akun: "operasional", mata_uang: "IDR",
      }] };
      return { total: 0, rows: [] };
    });
    const readRpc = vi.fn<ModuleRpcReader>(async (name) => {
      if (name === "finance_account_summary") return {
        accounts: [
          { akun_keuangan_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", nama_akun: "Kas Operasional", saldo: 500000 },
          { akun_keuangan_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", nama_akun: "Kas Operator", saldo: 9000000 },
        ],
        totals: { saldo: 9500000 },
      };
      if (name === "get_operational_cash_policy") return { reserve_minimum: 100000 };
      return null;
    });
    const result = await executeModuleTool({
      name: "get_operational_cash_status",
      args: {},
      ...readers(readTable, readRpc),
    }) as { status: string; balance: number; account_name: string };

    expect(result).toMatchObject({ status: "VERIFIED", account_name: "Kas Operasional", balance: 500000 });
    expect(result.balance).not.toBe(9500000);
  });

  it("does not substitute another account when Kas Operasional is missing", async () => {
    const readTable = vi.fn<ModuleTableReader>(async () => ({
      total: 1,
      rows: [{ akun_keuangan_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", nama_akun: "Kas Operator", status: "active", fungsi_akun: "operasional", mata_uang: "IDR" }],
    }));
    const readRpc = vi.fn<ModuleRpcReader>(async (name) => name === "finance_account_summary"
      ? { accounts: [{ akun_keuangan_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", saldo: 3000000 }], totals: { saldo: 3000000 } }
      : { reserve_minimum: 0 });
    const result = await executeModuleTool({
      name: "get_operational_cash_status",
      args: {},
      ...readers(readTable, readRpc),
    }) as { status: string; balance: number | null };
    expect(result.status).toBe("MISSING");
    expect(result.balance).toBeNull();
  });

  it("calculates supplier unit cost separately by currency and uses the true median lead time", async () => {
    const supplierId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const purchaseA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const purchaseB = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const receiptA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const receiptB = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const today = new Date();
    const twoDaysAgo = new Date(today.getTime() - 2 * 86_400_000).toISOString().slice(0, 10);
    const fourDaysAgo = new Date(today.getTime() - 4 * 86_400_000).toISOString().slice(0, 10);
    const readTable = vi.fn<ModuleTableReader>(async (resource) => {
      if (resource === "pemasok") return { total: 1, rows: [{ pemasok_id: supplierId, nama: "Supplier A", status: "active" }] };
      if (resource === "pembelian") return { total: 2, rows: [
        { pembelian_id: purchaseA, tanggal_pembelian: twoDaysAgo, status: "completed", currency_code: "IDR" },
        { pembelian_id: purchaseB, tanggal_pembelian: fourDaysAgo, status: "completed", currency_code: "USD" },
      ] };
      if (resource === "penerimaan_pembelian") return { total: 2, rows: [
        { penerimaan_pembelian_id: receiptA, pembelian_id: purchaseA, received_at: today.toISOString(), status: "completed" },
        { penerimaan_pembelian_id: receiptB, pembelian_id: purchaseB, received_at: today.toISOString(), status: "completed" },
      ] };
      if (resource === "detail_penerimaan_pembelian") return { total: 2, rows: [
        { penerimaan_pembelian_id: receiptA, quantity_received: 2, unit_cost: 10000, currency_code: "IDR" },
        { penerimaan_pembelian_id: receiptB, quantity_received: 1, unit_cost: 10, currency_code: "USD" },
      ] };
      return { total: 0, rows: [] };
    });
    const result = await executeModuleTool({
      name: "get_supplier_performance",
      args: { supplier_id: supplierId, lookback_days: 90 },
      ...readers(readTable),
    }) as { unit_cost_by_currency: Array<{ currency: string; quantity_received: number; weighted_average_unit_cost: number }>; median_observed_lead_days: number; lead_time_samples: number };

    expect(result.unit_cost_by_currency).toEqual(expect.arrayContaining([
      { currency: "IDR", quantity_received: 2, weighted_average_unit_cost: 10000 },
      { currency: "USD", quantity_received: 1, weighted_average_unit_cost: 10 },
    ]));
    expect(result.lead_time_samples).toBe(2);
    expect(result.median_observed_lead_days).toBe(3);
  });

  it("sanitizes payment references and internal notes from finance page results", async () => {
    const readRpc = vi.fn<ModuleRpcReader>(async () => ({
      total: 1, limit: 20, offset: 0, has_more: false,
      period: { start_date: "2026-12-01", end_date: "2027-01-01" },
      items: [{
        pembayaran_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        nomor_pembayaran: "PAY-01", jenis: "rental", metode: "cash", dibayar_at: "2026-12-20T00:00:00Z",
        amount: 100000, currency_code: "IDR", payment_source_type: "rental",
        penyewaan_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", status: "completed",
        reference_text: "private-reference", catatan: "private note", nomor_telepon: "081234567890",
      }],
    }));
    const result = await executeModuleTool({
      name: "list_finance_payments",
      args: { start_date: "2026-12-01", end_date: "2027-01-01" },
      ...readers(vi.fn<ModuleTableReader>(async () => ({ rows: [], total: 0 })), readRpc),
    });
    const serialized = JSON.stringify(result);
    expect(serialized).toContain("PAY-01");
    expect(serialized).not.toContain("private-reference");
    expect(serialized).not.toContain("private note");
    expect(serialized).not.toContain("081234567890");
  });

  it("sanitizes testimonial contact details and excludes moderation and display-name fields", async () => {
    const readTable = vi.fn<ModuleTableReader>(async () => ({
      total: 1,
      rows: [{
        testimoni_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        nama_tampilan: "Nama Pribadi",
        konteks: "Rental tenda", rating: 5,
        isi: "Pelayanan baik, hubungi 081234567890 atau demo@example.com",
        sumber: "website", status: "published",
        moderation_note: "internal moderation", published_at: "2026-12-20T00:00:00Z",
      }],
    }));
    const result = await executeModuleTool({
      name: "get_testimonial_digest",
      args: { status: "published" },
      ...readers(readTable),
    });
    const serialized = JSON.stringify(result);
    expect(serialized).toContain("[nomor disamarkan]");
    expect(serialized).toContain("[email disamarkan]");
    expect(serialized).not.toContain("Nama Pribadi");
    expect(serialized).not.toContain("internal moderation");
    expect(serialized).not.toContain("081234567890");
    expect(serialized).not.toContain("demo@example.com");
  });

  it("builds a finance report from deterministic read models and preserves period scope", async () => {
    const readRpc = vi.fn<ModuleRpcReader>(async (name) => {
      if (name === "finance_summary") return { period: { start_date: "2026-12-01", end_date_exclusive: "2027-01-01" }, revenue: 1000000 };
      if (name === "finance_expense_analysis") return { total_expense: 200000, coverage: { complete: true } };
      if (name === "finance_recorded_income_by_product") return { items: [{ product_name: "Tenda", amount: 800000, phone: "081234567890" }] };
      if (name === "finance_recorded_income_by_unit") return { items: [{ unit_code: "TD-01", amount: 800000 }] };
      if (name === "finance_retail_analysis") return { items: [{ quantity_sold: 2 }] };
      return null;
    });
    const result = await executeModuleTool({
      name: "get_financial_report_summary",
      args: { start_date: "2026-12-01", end_date: "2027-01-01" },
      ...readers(vi.fn<ModuleTableReader>(async () => ({ rows: [], total: 0 })), readRpc),
    }) as { period: { start_date: string; end_date_exclusive: string }; finance_summary: unknown; recorded_income_by_product: unknown };
    expect(readRpc).toHaveBeenCalledTimes(5);
    expect(result.period).toEqual({ start_date: "2026-12-01", end_date_exclusive: "2027-01-01", timezone: context.timezone });
    expect(result.finance_summary).toBeTruthy();
    expect(JSON.stringify(result.recorded_income_by_product)).not.toContain("081234567890");
  });

  it("returns inventory report totals without mixing serialized units with quantity stock", async () => {
    const readRpc = vi.fn<ModuleRpcReader>(async () => ({
      summary: { active_products: 8, inactive_products: 2, total_serialized_units: 16, ready_units: 10, quantity_stock_units: 30 },
      pagination: { total: 10, limit: 1, offset: 0 },
      as_of: "2026-12-23T03:00:00.000Z",
      timezone: context.timezone,
    }));
    const result = await executeModuleTool({
      name: "get_inventory_report_summary",
      args: { catalog_status: "all", inventory_mode: "all" },
      ...readers(vi.fn<ModuleTableReader>(async () => ({ rows: [], total: 0 })), readRpc),
    }) as { summary: { total_serialized_units: number; quantity_stock_units: number }; matching_products: number };
    expect(result.summary.total_serialized_units).toBe(16);
    expect(result.summary.quantity_stock_units).toBe(30);
    expect(result.matching_products).toBe(10);
  });

  it("reports Smart Booking request counts separately from completed rental and stock allocation", async () => {
    const readRpc = vi.fn<ModuleRpcReader>(async (name) => {
      if (name === "admin_get_akasha_smart_booking_summary") return { received: 2, fulfilled: 5, total: 7 };
      return { total: 3, items: [], offset: 0 };
    });
    const result = await executeModuleTool({
      name: "get_smart_booking_report_summary",
      args: { pickup_from: "2026-12-01", pickup_until: "2026-12-31" },
      ...readers(vi.fn<ModuleTableReader>(async () => ({ rows: [], total: 0 })), readRpc),
    }) as { period_booking_request_count: number; limitations: string[] };
    expect(result.period_booking_request_count).toBe(3);
    expect(result.limitations.join(" ")).toContain("tidak mengunci");
  });

  it("returns aggregate Google Sheets delivery health without spreadsheet identifiers or payloads", async () => {
    const readRpc = vi.fn<ModuleRpcReader>(async () => ({
      configured: true,
      enabled: true,
      status: "attention",
      timezone: "Asia/Jakarta",
      spreadsheet_id: "must-never-be-exposed",
      generated_at: "2026-12-23T03:00:00Z",
      datasets: [{
        dataset: "SMART_BOOKINGS", status: "attention", pending_count: 2,
        processing_count: 0, failed_count: 1, delivered_count: 8,
        last_delivered_at: "2026-12-23T02:00:00Z",
        last_open_update_at: "2026-12-23T02:30:00Z",
        payload: "private-row",
      }],
    }));
    const result = await executeModuleTool({
      name: "get_data_hub_sync_status",
      args: {},
      ...readers(vi.fn<ModuleTableReader>(async () => ({ rows: [], total: 0 })), readRpc),
    });
    const serialized = JSON.stringify(result);
    expect(serialized).toContain("SMART_BOOKINGS");
    expect(serialized).toContain("failed_count");
    expect(serialized).not.toContain("must-never-be-exposed");
    expect(serialized).not.toContain("private-row");
  });

  it("persists a bounded action proposal without invoking any business mutation", async () => {
    const readRpc = vi.fn<ModuleRpcReader>(async (name, args) => {
      if (name !== "akasha_assistant_create_action_proposal") return null;
      return {
        proposal_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        action_key: args.p_action_key,
        target_type: args.p_target_type,
        target_id: args.p_target_id,
        title: args.p_title,
        summary: args.p_summary,
        risk_class: "R3",
        status: "pending_approval",
        expires_at: "2026-12-23T04:00:00.000Z",
        idempotent_replay: false,
      };
    });
    const result = await executeModuleTool({
      name: "prepare_action_proposal",
      args: {
        action_key: "maintenance.create",
        target_type: "unit",
        target_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        title: "Buat perawatan unit",
        summary: "Membuat pekerjaan perawatan untuk unit TN-01.",
        reason: "Hasil pemeriksaan menyatakan perlu perawatan.",
        current_state: { status: "maintenance", updated_at: "2026-12-23T02:00:00.000Z" },
        proposed_change: { maintenance_status: "planned", description: "Jahit ulang flysheet" },
        source_refs: [{ type: "inspection", id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }],
        expected_updated_at: "2026-12-23T02:00:00.000Z",
      },
      ...readers(vi.fn<ModuleTableReader>(async () => ({ rows: [], total: 0 })), readRpc),
    }) as { proposal_id: string; status: string; execution: string; risk_class: string };

    expect(result).toMatchObject({
      proposal_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      status: "pending_approval",
      execution: "not_executed",
      risk_class: "R3",
    });
    expect(readRpc).toHaveBeenCalledTimes(1);
    expect(readRpc).toHaveBeenCalledWith("akasha_assistant_create_action_proposal", expect.objectContaining({
      p_auth_user_id: context.authUserId,
      p_usaha_id: context.usahaId,
      p_request_id: context.requestId,
      p_idempotency_key: context.requestId,
      p_action_key: "maintenance.create",
      p_target_type: "unit",
    }));
  });

  it("rejects unregistered action types before creating a proposal", async () => {
    const readRpc = vi.fn<ModuleRpcReader>(async () => null);
    await expect(executeModuleTool({
      name: "prepare_action_proposal",
      args: {
        action_key: "raw.sql",
        target_type: "unit",
        title: "Invalid",
        summary: "Invalid",
        reason: "Invalid",
        current_state: {},
        proposed_change: {},
        source_refs: [],
      },
      ...readers(vi.fn<ModuleTableReader>(async () => ({ rows: [], total: 0 })), readRpc),
    })).rejects.toThrow("TOOL_ARGUMENTS_INVALID");
    expect(readRpc).not.toHaveBeenCalled();
  });

  it("rejects malformed identifiers and date ranges before making database calls", async () => {
    const readTable = vi.fn<ModuleTableReader>(async () => ({ rows: [], total: 0 }));
    await expect(executeModuleTool({
      name: "get_operational_cash_status",
      args: { unexpected: true },
      ...readers(readTable),
    })).rejects.toThrow("TOOL_ARGUMENTS_INVALID");
    await expect(executeModuleTool({
      name: "get_finance_dashboard",
      args: { start_date: "2026-12-31", end_date: "2026-12-01" },
      ...readers(readTable),
    })).rejects.toThrow("TOOL_ARGUMENTS_INVALID");
    expect(readTable).not.toHaveBeenCalled();
  });
});
