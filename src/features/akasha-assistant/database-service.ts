import { supabase } from "@/app/providers/supabase/client";

export type InventoryMode = "serialized" | "quantity" | "untracked" | "mixed";
export type InventoryUnitStatus = "ready" | "rented" | "inspection_pending" | "maintenance" | "damaged" | "lost" | "inactive" | "sold" | "other";

export type InventoryVariantOverview = {
  varian_barang_id: string;
  nama: string;
  kode_internal: string | null;
  status: "active" | "inactive" | string;
  inventory_mode: InventoryMode;
  is_rentable: boolean;
  is_sellable: boolean;
  total_unit: number;
  ready_unit: number;
  rented_unit: number;
  inspection_pending_unit: number;
  maintenance_unit: number;
  damaged_unit: number;
  lost_unit: number;
  inactive_unit: number;
  sold_unit: number;
  other_unit: number;
  quantity_stock: number;
  updated_at: string | null;
};

export type InventoryProductOverviewRow = {
  barang_id: string;
  nama: string;
  status: "active" | "inactive" | string;
  kategori_nama: string | null;
  inventory_mode: InventoryMode;
  is_rentable: boolean;
  is_sellable: boolean;
  harga_beli: number | null;
  harga_jual: number | null;
  variant_count: number;
  total_unit: number;
  ready_unit: number;
  rented_unit: number;
  inspection_pending_unit: number;
  maintenance_unit: number;
  damaged_unit: number;
  lost_unit: number;
  inactive_unit: number;
  sold_unit: number;
  other_unit: number;
  quantity_stock: number;
  updated_at: string | null;
  variants: InventoryVariantOverview[];
};

export type InventoryOverviewSummary = {
  total_products: number;
  active_products: number;
  inactive_products: number;
  total_serialized_units: number;
  ready_units: number;
  rented_units: number;
  inspection_pending_units: number;
  maintenance_units: number;
  damaged_units: number;
  lost_units: number;
  inactive_units: number;
  sold_units: number;
  other_units: number;
  quantity_stock_units: number;
};

export type InventoryOverviewResult = {
  summary: InventoryOverviewSummary;
  items: InventoryProductOverviewRow[];
  pagination: { total: number; limit: number; offset: number; has_more: boolean };
  as_of: string;
  timezone: string;
};

export type InventoryOverviewFilters = {
  search?: string;
  catalogStatus?: "all" | "active" | "inactive";
  inventoryMode?: "all" | Exclude<InventoryMode, "mixed">;
  unitStatus?: "all" | InventoryUnitStatus;
  limit?: number;
  offset?: number;
};

export type BookingAvailabilityStatus =
  | "ready_now"
  | "potential_return_may_help"
  | "other_variants_available"
  | "potential_returns_may_help"
  | "shortage"
  | "catalog_unavailable";

export type BookingAvailabilityForecastRow = {
  barang_id: string;
  nama: string;
  status: string;
  varian_barang_id: string | null;
  varian_nama: string | null;
  varian_status: string | null;
  inventory_mode: "serialized";
  is_rentable: boolean;
  total_unit_produk: number;
  total_unit_varian: number;
  siap_sekarang: number;
  potensi_kembali_sebelum_pickup: number;
  batas_atas_setelah_potensi_kembali: number;
  reservasi_terkunci: number;
  siap_varian_lain: number;
  potensi_kembali_varian_lain: number;
  jumlah_diminta: number;
  status_proyeksi: BookingAvailabilityStatus;
  is_guaranteed: false;
  unconverted_booking_request_count: number;
  unconverted_booking_requested_quantity: number;
  unconverted_booking_status_counts: Record<string, number>;
  source_status: string;
};

export type BookingAvailabilityForecastResult = {
  items: BookingAvailabilityForecastRow[];
  pagination: { total: number; limit: number; offset: number; has_more: boolean };
  requested: {
    pickup_date: string;
    return_date: string;
    pickup_forecast_boundary: string;
    return_period_end_exclusive: string;
    timezone: string;
    quantity: number;
    default_tolerance_hours: number | null;
  };
  forecast: {
    as_of: string;
    timezone: string;
    based_on_active_catalog_only: true;
    potential_returns_are_not_guaranteed: true;
    unconverted_smart_booking_requests_are_demand_signals_only: true;
    stock_is_reserved: false;
    source: string;
  };
  limitations: string[];
};

export type BookingAvailabilityFilters = {
  search?: string;
  pickupDate: string;
  returnDate: string;
  quantity?: number;
  limit?: number;
  offset?: number;
};

export type ProcurementReceipt = {
  received_at: string;
  purchase_date: string;
  purchase_id: string;
  supplier_id: string | null;
  supplier_name: string;
  quantity_received: number;
  unit_cost: number;
  currency_code: string;
  lead_days: number | null;
};

export type ProcurementSupplierMetric = {
  supplier_id: string | null;
  supplier_name: string;
  currency_code: string;
  receipt_count: number;
  purchase_count: number;
  quantity_received: number;
  weighted_average_unit_cost: number | null;
  latest_received_at: string | null;
  median_lead_days: number | null;
  lead_time_observations: number;
};

export type ProcurementEvidence = {
  item: {
    barang_id: string;
    nama: string;
    status: string;
    inventory_mode: InventoryMode;
    is_rentable: boolean;
    is_sellable: boolean;
    varian_barang_id: string | null;
    varian_nama: string | null;
    varian_status: string | null;
    effective_inventory_mode: InventoryMode;
    effective_is_rentable: boolean;
    effective_is_sellable: boolean;
    harga_beli_katalog: number | null;
  };
  inventory: {
    total_operational_units: number;
    ready_units: number;
    rented_units: number;
    inspection_pending_units: number;
    maintenance_units: number;
    damaged_units: number;
    lost_units: number;
    inactive_units: number;
    sold_units: number;
    other_units: number;
    serviceable_capacity_snapshot: number;
    quantity_stock: number;
    as_of: string;
  };
  rental_demand: {
    period_start: string;
    period_end_exclusive: string;
    lookback_days: number;
    completed_rentals: number;
    completed_rental_lines: number;
    completed_rental_quantity: number;
    rental_lines_missing_actual_period: number;
    assigned_unit_intervals: number;
    assignment_coverage_ratio: number | null;
    observed_peak_concurrent_assigned_units: number | null;
    demand_scope: string;
  };
  retail_sales: {
    completed_sales: number;
    completed_sales_lines: number;
    quantity_sold: number;
    period_start: string;
    period_end_exclusive: string;
  };
  recent_receipts: ProcurementReceipt[];
  supplier_comparison: ProcurementSupplierMetric[];
  operational_cash: {
    status: "VERIFIED" | "MISSING" | "AMBIGUOUS" | "INVALID_CONFIGURATION";
    account_id?: string;
    account_name?: string;
    balance: number | null;
    currency_code: string | null;
    note: string;
  };
  data_quality: {
    historical_utilization_available: false;
    historical_utilization_note: string;
    package_component_demand_included: false;
    package_component_note: string;
    booking_pipeline_included: false;
    booking_pipeline_note: string;
    confirmed_inbound_included: false;
    confirmed_inbound_note: string;
    operating_cash_obligations_subtracted: false;
    operating_cash_note: string;
  };
  generated_at: string;
  timezone: string;
};

function normalizeRpcError(error: { message?: string; code?: string } | null, fallback: string): Error {
  const message = typeof error?.message === "string" && error.message.trim()
    ? error.message
    : fallback;
  return new Error(error?.code ? `${message} (${error.code})` : message);
}

export const assistantDatabaseApi = {
  async inventoryOverview(usahaId: string, filters: InventoryOverviewFilters = {}): Promise<InventoryOverviewResult> {
    const { data, error } = await supabase.rpc("akasha_assistant_inventory_overview", {
      p_usaha_id: usahaId,
      p_search: filters.search?.trim() || null,
      p_catalog_status: filters.catalogStatus ?? "all",
      p_inventory_mode: filters.inventoryMode ?? "all",
      p_unit_status: filters.unitStatus ?? "all",
      p_limit: filters.limit ?? 50,
      p_offset: filters.offset ?? 0,
    });
    if (error) throw normalizeRpcError(error, "Data inventaris gagal dimuat.");
    if (!data || typeof data !== "object") throw new Error("Respons data inventaris tidak valid.");
    return data as InventoryOverviewResult;
  },

  async predictBookingAvailability(
    usahaId: string,
    filters: BookingAvailabilityFilters,
  ): Promise<BookingAvailabilityForecastResult> {
    const { data, error } = await supabase.rpc("akasha_assistant_predict_booking_availability", {
      p_usaha_id: usahaId,
      p_pickup_date: filters.pickupDate,
      p_return_date: filters.returnDate,
      p_search: filters.search?.trim() || null,
      p_required_quantity: filters.quantity ?? 1,
      p_limit: filters.limit ?? 25,
      p_offset: filters.offset ?? 0,
    });
    if (error) throw normalizeRpcError(error, "Prediksi ketersediaan gagal dimuat.");
    if (!data || typeof data !== "object") throw new Error("Respons prediksi ketersediaan tidak valid.");
    return data as BookingAvailabilityForecastResult;
  },

  async procurementEvidence(
    usahaId: string,
    barangId: string,
    varianBarangId: string | null,
    lookbackDays: 90 | 180 | 365,
  ): Promise<ProcurementEvidence> {
    const { data, error } = await supabase.rpc("akasha_assistant_procurement_evidence", {
      p_usaha_id: usahaId,
      p_barang_id: barangId,
      p_varian_barang_id: varianBarangId,
      p_lookback_days: lookbackDays,
    });
    if (error) throw normalizeRpcError(error, "Bukti pengadaan gagal dimuat.");
    if (!data || typeof data !== "object") throw new Error("Respons analisis pengadaan tidak valid.");
    return data as ProcurementEvidence;
  },
};
