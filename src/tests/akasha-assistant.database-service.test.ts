import { afterEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/app/providers/supabase/client", () => ({
  supabase: { rpc },
}));

afterEach(() => vi.clearAllMocks());

describe("Akasha Assistant database API", () => {
  it("loads inventory with bounded SQL filters and pagination", async () => {
    const payload = {
      summary: { total_products: 32, active_products: 30, inactive_products: 2, total_serialized_units: 298, ready_units: 298, rented_units: 0, inspection_pending_units: 0, maintenance_units: 0, damaged_units: 0, lost_units: 0, inactive_units: 17, sold_units: 0, other_units: 0, quantity_stock_units: 0 },
      items: [], pagination: { total: 32, limit: 25, offset: 25, has_more: true }, as_of: "2026-12-22T00:00:00.000Z", timezone: "Asia/Jakarta",
    };
    rpc.mockResolvedValue({ data: payload, error: null });
    const { assistantDatabaseApi } = await import("@/features/akasha-assistant/database-service");
    const result = await assistantDatabaseApi.inventoryOverview("usaha-1", {
      search: "tenda", catalogStatus: "inactive", inventoryMode: "serialized", unitStatus: "maintenance", limit: 25, offset: 25,
    });
    expect(rpc).toHaveBeenCalledWith("akasha_assistant_inventory_overview", {
      p_usaha_id: "usaha-1", p_search: "tenda", p_catalog_status: "inactive", p_inventory_mode: "serialized",
      p_unit_status: "maintenance", p_limit: 25, p_offset: 25,
    });
    expect(result.pagination.has_more).toBe(true);
  });

  it("loads a Smart Booking availability forecast through the authenticated SQL RPC", async () => {
    const payload = {
      items: [{
        barang_id: "product-1", nama: "Tenda 4P", status: "active", varian_barang_id: "variant-1", varian_nama: "Orange", varian_status: "active",
        inventory_mode: "serialized", is_rentable: true, total_unit_produk: 5, total_unit_varian: 3, siap_sekarang: 2,
        potensi_kembali_sebelum_pickup: 1, batas_atas_setelah_potensi_kembali: 3, reservasi_terkunci: 1,
        siap_varian_lain: 1, potensi_kembali_varian_lain: 0, jumlah_diminta: 3, status_proyeksi: "potential_return_may_help", is_guaranteed: false,
        unconverted_booking_request_count: 2, unconverted_booking_requested_quantity: 4, unconverted_booking_status_counts: { received: 2 }, source_status: "active_catalog_and_live_unit_projection",
      }],
      pagination: { total: 1, limit: 25, offset: 0, has_more: false },
      requested: { pickup_date: "2026-12-25", return_date: "2026-12-26", pickup_forecast_boundary: "2026-12-24T17:00:00.000Z", return_period_end_exclusive: "2026-12-26T17:00:00.000Z", timezone: "Asia/Jakarta", quantity: 3, default_tolerance_hours: 10 },
      forecast: { as_of: "2026-12-23T00:00:00.000Z", timezone: "Asia/Jakarta", based_on_active_catalog_only: true, potential_returns_are_not_guaranteed: true, unconverted_smart_booking_requests_are_demand_signals_only: true, stock_is_reserved: false, source: "availability projection" },
      limitations: ["Unit kembali belum pasti siap."],
    };
    rpc.mockResolvedValue({ data: payload, error: null });
    const { assistantDatabaseApi } = await import("@/features/akasha-assistant/database-service");
    const result = await assistantDatabaseApi.predictBookingAvailability("usaha-1", {
      search: "Tenda 4P", pickupDate: "2026-12-25", returnDate: "2026-12-26", quantity: 3, limit: 25, offset: 0,
    });
    expect(rpc).toHaveBeenCalledWith("akasha_assistant_predict_booking_availability", {
      p_usaha_id: "usaha-1", p_pickup_date: "2026-12-25", p_return_date: "2026-12-26", p_search: "Tenda 4P",
      p_required_quantity: 3, p_limit: 25, p_offset: 0,
    });
    expect(result.items[0].potensi_kembali_sebelum_pickup).toBe(1);
    expect(result.items[0].is_guaranteed).toBe(false);
  });

  it("loads procurement evidence without invoking an assistant model", async () => {
    const payload = {
      item: { barang_id: "product-1", nama: "Tenda 4P", status: "active", inventory_mode: "serialized", is_rentable: true, is_sellable: false, varian_barang_id: null, varian_nama: null, varian_status: null, effective_inventory_mode: "serialized", effective_is_rentable: true, effective_is_sellable: false, harga_beli_katalog: 500000 },
      inventory: { total_operational_units: 5, ready_units: 3, rented_units: 2, inspection_pending_units: 0, maintenance_units: 0, damaged_units: 0, lost_units: 0, inactive_units: 0, sold_units: 0, other_units: 0, serviceable_capacity_snapshot: 5, quantity_stock: 0, as_of: "2026-12-22T00:00:00.000Z" },
      rental_demand: { period_start: "2026-06-01T00:00:00.000Z", period_end_exclusive: "2026-12-23T00:00:00.000Z", lookback_days: 180, completed_rentals: 12, completed_rental_lines: 12, completed_rental_quantity: 16, rental_lines_missing_actual_period: 0, assigned_unit_intervals: 16, assignment_coverage_ratio: 1, observed_peak_concurrent_assigned_units: 4, demand_scope: "completed direct rentals" },
      retail_sales: { completed_sales: 0, completed_sales_lines: 0, quantity_sold: 0, period_start: "2026-06-01T00:00:00.000Z", period_end_exclusive: "2026-12-23T00:00:00.000Z" },
      recent_receipts: [], supplier_comparison: [], operational_cash: { status: "VERIFIED", account_name: "Kas Operasional", balance: 1000000, currency_code: "IDR", note: "Exact account only" },
      data_quality: { historical_utilization_available: false, historical_utilization_note: "Belum tersedia", package_component_demand_included: false, package_component_note: "Dikecualikan", booking_pipeline_included: false, booking_pipeline_note: "Dikecualikan", confirmed_inbound_included: false, confirmed_inbound_note: "Dikecualikan", operating_cash_obligations_subtracted: false, operating_cash_note: "Belum dikurangi" }, generated_at: "2026-12-22T00:00:00.000Z", timezone: "Asia/Jakarta",
    };
    rpc.mockResolvedValue({ data: payload, error: null });
    const { assistantDatabaseApi } = await import("@/features/akasha-assistant/database-service");
    const result = await assistantDatabaseApi.procurementEvidence("usaha-1", "product-1", null, 180);
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("akasha_assistant_procurement_evidence", {
      p_usaha_id: "usaha-1", p_barang_id: "product-1", p_varian_barang_id: null, p_lookback_days: 180,
    });
    expect(result.operational_cash.status).toBe("VERIFIED");
  });

  it("surfaces database errors instead of returning misleading empty data", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "permission denied", code: "42501" } });
    const { assistantDatabaseApi } = await import("@/features/akasha-assistant/database-service");
    await expect(assistantDatabaseApi.inventoryOverview("usaha-1")).rejects.toThrow("permission denied (42501)");
  });
});
