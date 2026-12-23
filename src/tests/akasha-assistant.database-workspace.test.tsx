import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ inventoryOverview: vi.fn(), procurementEvidence: vi.fn(), predictBookingAvailability: vi.fn() }));
vi.mock("@/features/akasha-assistant/database-service", () => ({ assistantDatabaseApi: mocks }));

import { DatabaseWorkspace } from "@/features/akasha-assistant/database-workspace";

const inventory = {
  summary: {
    total_products: 1, active_products: 1, inactive_products: 0, total_serialized_units: 5,
    ready_units: 3, rented_units: 2, inspection_pending_units: 0, maintenance_units: 0,
    damaged_units: 0, lost_units: 0, inactive_units: 0, sold_units: 0, other_units: 0, quantity_stock_units: 0,
  },
  items: [{
    barang_id: "product-1", nama: "Tenda 4P", status: "active", kategori_nama: "Tenda & Shelter",
    inventory_mode: "serialized", is_rentable: true, is_sellable: false, harga_beli: 500000, harga_jual: null,
    variant_count: 1, total_unit: 5, ready_unit: 3, rented_unit: 2, inspection_pending_unit: 0,
    maintenance_unit: 0, damaged_unit: 0, lost_unit: 0, inactive_unit: 0, sold_unit: 0, other_unit: 0,
    quantity_stock: 0, updated_at: "2026-12-22T00:00:00.000Z",
    variants: [{
      varian_barang_id: "variant-1", nama: "Orange", kode_internal: "T4P-ORG", status: "active",
      inventory_mode: "serialized", is_rentable: true, is_sellable: false, total_unit: 5, ready_unit: 3,
      rented_unit: 2, inspection_pending_unit: 0, maintenance_unit: 0, damaged_unit: 0, lost_unit: 0,
      inactive_unit: 0, sold_unit: 0, other_unit: 0, quantity_stock: 0, updated_at: "2026-12-22T00:00:00.000Z",
    }],
  }],
  pagination: { total: 1, limit: 50, offset: 0, has_more: false },
  as_of: "2026-12-22T00:00:00.000Z", timezone: "Asia/Jakarta",
};

const evidence = {
  item: { barang_id: "product-1", nama: "Tenda 4P", status: "active", inventory_mode: "serialized", is_rentable: true, is_sellable: false, varian_barang_id: null, varian_nama: null, varian_status: null, effective_inventory_mode: "serialized", effective_is_rentable: true, effective_is_sellable: false, harga_beli_katalog: 500000 },
  inventory: { total_operational_units: 5, ready_units: 3, rented_units: 2, inspection_pending_units: 0, maintenance_units: 0, damaged_units: 0, lost_units: 0, inactive_units: 0, sold_units: 0, other_units: 0, serviceable_capacity_snapshot: 5, quantity_stock: 0, as_of: "2026-12-22T00:00:00.000Z" },
  rental_demand: { period_start: "2026-06-01T00:00:00.000Z", period_end_exclusive: "2026-12-23T00:00:00.000Z", lookback_days: 180, completed_rentals: 12, completed_rental_lines: 12, completed_rental_quantity: 16, rental_lines_missing_actual_period: 0, assigned_unit_intervals: 16, assignment_coverage_ratio: 1, observed_peak_concurrent_assigned_units: 4, demand_scope: "Completed direct rentals" },
  retail_sales: { completed_sales: 0, completed_sales_lines: 0, quantity_sold: 0, period_start: "2026-06-01T00:00:00.000Z", period_end_exclusive: "2026-12-23T00:00:00.000Z" },
  recent_receipts: [{ received_at: "2026-11-01T00:00:00.000Z", purchase_date: "2026-10-28", purchase_id: "purchase-1", supplier_id: "supplier-1", supplier_name: "Supplier One", quantity_received: 2, unit_cost: 500000, currency_code: "IDR", lead_days: 4 }],
  supplier_comparison: [{ supplier_id: "supplier-1", supplier_name: "Supplier One", currency_code: "IDR", receipt_count: 1, purchase_count: 1, quantity_received: 2, weighted_average_unit_cost: 500000, latest_received_at: "2026-11-01T00:00:00.000Z", median_lead_days: 4, lead_time_observations: 1 }],
  operational_cash: { status: "VERIFIED", account_id: "cash-1", account_name: "Kas Operasional", balance: 5000000, currency_code: "IDR", note: "Verified" },
  data_quality: { historical_utilization_available: false, historical_utilization_note: "Utilisasi historis belum tersedia.", package_component_demand_included: false, package_component_note: "Komponen paket dikecualikan.", booking_pipeline_included: false, booking_pipeline_note: "Pipeline booking dikecualikan.", confirmed_inbound_included: false, confirmed_inbound_note: "Inbound belum dihitung.", operating_cash_obligations_subtracted: false, operating_cash_note: "Kewajiban belum dikurangi." },
  generated_at: "2026-12-22T00:00:00.000Z", timezone: "Asia/Jakarta",
};

const availability = {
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

function renderWorkspace() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><DatabaseWorkspace usahaId="usaha-1" /></QueryClientProvider>);
}

beforeEach(() => {
  mocks.inventoryOverview.mockResolvedValue(inventory);
  mocks.procurementEvidence.mockResolvedValue(evidence);
  mocks.predictBookingAvailability.mockResolvedValue(availability);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Akasha Assistant database workspace", () => {
  it("renders inventory rows and expands the variant without using chat", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    expect((await screen.findAllByText("Tenda 4P")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("3 siap").length).toBeGreaterThan(0);
    expect(mocks.inventoryOverview).toHaveBeenCalledWith("usaha-1", expect.objectContaining({ catalogStatus: "all", limit: 50, offset: 0 }));
    await user.click(screen.getAllByRole("button", { name: /Buka varian Tenda 4P/ })[0]);
    expect((await screen.findAllByText("Orange")).length).toBeGreaterThan(0);
    expect(mocks.procurementEvidence).not.toHaveBeenCalled();
  });

  it("opens deterministic procurement evidence and shows the scenario simulator", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(screen.getByRole("tab", { name: /Analisis Pengadaan/ }));
    expect(await screen.findByText("Bukti permintaan & kapasitas")).toBeInTheDocument();
    expect(screen.getByText("Perbandingan pemasok")).toBeInTheDocument();
    expect(screen.getByText("Simulasi rencana pembelian")).toBeInTheDocument();
    expect(mocks.procurementEvidence).toHaveBeenCalledWith("usaha-1", "product-1", null, 180);
  });

  it("predicts Smart Booking availability separately from unconverted request demand", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(screen.getByRole("tab", { name: /Prediksi Booking/ }));
    expect(screen.getByText("Tentukan rentang tanggal booking")).toBeInTheDocument();
    expect(mocks.predictBookingAvailability).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Barang / varian"), "Tenda 4P");
    await user.type(screen.getByLabelText("Tanggal pickup"), "2026-12-25");
    await user.type(screen.getByLabelText("Tanggal kembali"), "2026-12-26");
    await user.clear(screen.getByLabelText("Jumlah unit"));
    await user.type(screen.getByLabelText("Jumlah unit"), "3");
    await user.click(screen.getByRole("button", { name: /Prediksi ketersediaan/ }));
    expect((await screen.findAllByText("Potensi kembali membantu")).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2 booking · 4 unit/).length).toBeGreaterThan(0);
    expect(screen.getByText("Unit siap · halaman ini")).toBeInTheDocument();
    expect(screen.getAllByText("2", { selector: "p" }).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Potensi pengembalian bukan ketersediaan yang dijamin/)).toBeInTheDocument();
    expect(mocks.predictBookingAvailability).toHaveBeenCalledWith("usaha-1", expect.objectContaining({
      search: "Tenda 4P", pickupDate: "2026-12-25", returnDate: "2026-12-26", quantity: 3, limit: 25, offset: 0,
    }));
    expect(mocks.procurementEvidence).not.toHaveBeenCalled();
  });

  it("keeps mixed inventory modes separate until a single variant is selected", async () => {
    mocks.procurementEvidence.mockResolvedValue({
      ...evidence,
      item: { ...evidence.item, effective_inventory_mode: "mixed" },
      inventory: { ...evidence.inventory, quantity_stock: 4 },
    });
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(screen.getByRole("tab", { name: /Analisis Pengadaan/ }));
    expect(await screen.findByText("Unit fisik siap")).toBeInTheDocument();
    expect(screen.getByText(/5 unit serviceable · 4 stok quantity/)).toBeInTheDocument();
    expect(screen.getByText(/Pilih satu varian agar perhitungan tidak mencampur unit fisik dan stok kuantitas/)).toBeInTheDocument();
    expect(screen.getByLabelText("Jumlah rencana pembelian")).toBeDisabled();
  });
});
