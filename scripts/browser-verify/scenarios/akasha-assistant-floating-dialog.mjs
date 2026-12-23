const inventoryPayload = {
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

const procurementPayload = {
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

export default async function akashaAssistantFloatingDialog({ page, capture }) {
  const launcher = page.getByRole("button", { name: "Buka Akasha Assistant" });
  await launcher.waitFor({ state: "visible", timeout: 25000 });
  const launcherBox = await launcher.boundingBox();
  if (!launcherBox) throw new Error("Floating launcher tidak memiliki area interaksi.");

  let chatRequestCount = 0;
  page.on("request", (request) => {
    if (!request.url().includes("/functions/v1/akasha-assistant")) return;
    try {
      if (request.postDataJSON()?.action === "chat") chatRequestCount += 1;
    } catch { /* ignore non-JSON requests */ }
  });
  const fulfillRpc = async (route, payload) => {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "http://127.0.0.1:5173",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "authorization,apikey,content-type,x-client-info",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: corsHeaders, body: "" });
      return;
    }
    await route.fulfill({ status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  };
  await page.route("**/rest/v1/rpc/akasha_assistant_inventory_overview", (route) => fulfillRpc(route, inventoryPayload));
  await page.route("**/rest/v1/rpc/akasha_assistant_procurement_evidence", (route) => fulfillRpc(route, procurementPayload));

  await launcher.click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: 10000 });
  await dialog.getByText("Apa yang bisa saya bantu?", { exact: true }).waitFor({ state: "visible", timeout: 15000 });

  const viewport = page.viewportSize();
  const dialogBox = await dialog.boundingBox();
  if (!viewport || !dialogBox) throw new Error("Dialog tidak memiliki ukuran viewport yang valid.");
  if (dialogBox.width > viewport.width + 1 || dialogBox.height > viewport.height + 1) {
    throw new Error("Dialog melebihi viewport: " + JSON.stringify({ viewport, dialogBox }));
  }
  if (dialogBox.height < viewport.height - 2) {
    throw new Error("Dialog tidak mengisi tinggi viewport: " + JSON.stringify({ viewport, dialogBox }));
  }

  const overflow = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  if (Math.max(overflow.document, overflow.body) > overflow.viewport + 1) {
    throw new Error("Dialog menimbulkan horizontal overflow: " + JSON.stringify(overflow));
  }

  if (viewport.width <= 639) {
    await dialog.getByRole("button", { name: "Buka riwayat" }).waitFor({ state: "visible" });
  } else {
    await dialog.getByRole("button", { name: "Percakapan baru" }).waitFor({ state: "visible" });
  }

  await dialog.getByRole("tab", { name: "Data & Analisis" }).click();
  await dialog.getByText("Ringkasan inventaris", { exact: true }).waitFor({ state: "visible", timeout: 10000 });
  await dialog.getByText("Tenda 4P", { exact: true }).filter({ visible: true }).first().waitFor({ state: "visible", timeout: 10000 });
  await dialog.getByRole("tab", { name: "Analisis Pengadaan" }).click();
  await dialog.getByText("Bukti permintaan & kapasitas", { exact: true }).waitFor({ state: "visible", timeout: 10000 });
  await dialog.getByText("Simulasi rencana pembelian", { exact: true }).waitFor({ state: "visible", timeout: 10000 });
  if (chatRequestCount !== 0) throw new Error("Workspace Data & Analisis memanggil LLM chat: " + chatRequestCount);
  await capture("akasha-assistant-database-workspace");

  await dialog.getByRole("tab", { name: "AI Assistant" }).click();
  await dialog.getByText("Apa yang bisa saya bantu?", { exact: true }).waitFor({ state: "visible" });
  await dialog.getByRole("button", { name: "Pengaturan model" }).click();
  await dialog.getByText("Provider aktif", { exact: true }).waitFor({ state: "visible", timeout: 5000 });
  await capture("akasha-assistant-dialog");
  await dialog.getByRole("button", { name: "Tutup Akasha Assistant" }).click();
  await dialog.waitFor({ state: "hidden" });

  return {
    state: "VERIFIED",
    viewport,
    launcherVisible: true,
    dialogWithinViewport: true,
    noHorizontalOverflow: true,
    responsiveNavigation: viewport.width <= 639 ? "mobile-history-toggle" : "persistent-sidebar",
    databaseWorkspaceVisible: true,
    inventoryAndProcurementSubtabsVisible: true,
    databaseWorkspaceChatRequests: chatRequestCount,
    providerSettingsAccessible: true,
    launcherBox,
    dialogBox,
    overflow,
  };
}
