export default async function akashaAssistantDatabaseRpc({ page, capture }) {
  const result = await page.evaluate(async () => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionResult.session?.access_token) throw new Error("AUTHENTICATED_SESSION_REQUIRED");
    const usahaId = window.sessionStorage.getItem("rental-admin.current-usaha-id");
    if (!usahaId) throw new Error("CURRENT_USAHA_CONTEXT_MISSING");

    const { data: overview, error: overviewError } = await supabase.rpc("akasha_assistant_inventory_overview", {
      p_usaha_id: usahaId,
      p_search: "Bandana / Slayer",
      p_catalog_status: "all",
      p_inventory_mode: "all",
      p_unit_status: "all",
      p_limit: 10,
      p_offset: 0,
    });
    if (overviewError) throw new Error("INVENTORY_OVERVIEW_RPC_FAILED: " + overviewError.message);
    if (!overview || !Array.isArray(overview.items) || !overview.pagination || !overview.summary) {
      throw new Error("INVENTORY_OVERVIEW_RESPONSE_INVALID");
    }
    const product = overview.items.find((item) => item.status === "active") ?? overview.items[0];
    if (!product) throw new Error("NO_CATALOG_PRODUCT_FOR_PROCUREMENT_EVIDENCE");
    const variant = Array.isArray(product.variants)
      ? product.variants.find((item) => item.status === "active") ?? null
      : null;

    const { data: evidence, error: evidenceError } = await supabase.rpc("akasha_assistant_procurement_evidence", {
      p_usaha_id: usahaId,
      p_barang_id: product.barang_id,
      p_varian_barang_id: variant?.varian_barang_id ?? null,
      p_lookback_days: 180,
    });
    if (evidenceError) throw new Error("PROCUREMENT_EVIDENCE_RPC_FAILED: " + evidenceError.message);
    if (!evidence || !evidence.item || !evidence.inventory || !evidence.rental_demand ||
        !evidence.retail_sales || !Array.isArray(evidence.recent_receipts) ||
        !Array.isArray(evidence.supplier_comparison) || !evidence.operational_cash ||
        !evidence.data_quality) {
      throw new Error("PROCUREMENT_EVIDENCE_RESPONSE_INVALID");
    }

    return {
      inventory: {
        totalProducts: overview.pagination.total,
        returnedRows: overview.items.length,
        summaryFields: Object.keys(overview.summary).length,
        firstProduct: product.nama,
        productStatus: product.status,
        mode: product.inventory_mode,
        variantsReturned: product.variants?.length ?? 0,
        paginationHasMore: overview.pagination.has_more,
      },
      procurement: {
        item: evidence.item.nama,
        variant: evidence.item.varian_nama,
        inventoryMode: evidence.item.effective_inventory_mode,
        readyUnits: evidence.inventory.ready_units,
        currentRentedUnits: evidence.inventory.rented_units,
        completedRentalVolume: evidence.rental_demand.completed_rental_quantity,
        observedPeakAssignedUnits: evidence.rental_demand.observed_peak_concurrent_assigned_units,
        rentalAssignmentCoverage: evidence.rental_demand.assignment_coverage_ratio,
        retailUnitsSold: evidence.retail_sales.quantity_sold,
        receiptRows: evidence.recent_receipts.length,
        supplierRows: evidence.supplier_comparison.length,
        operatingCashStatus: evidence.operational_cash.status,
        packageDemandIncluded: evidence.data_quality.package_component_demand_included,
        bookingPipelineIncluded: evidence.data_quality.booking_pipeline_included,
        inboundCommitmentsIncluded: evidence.data_quality.confirmed_inbound_included,
        cashObligationsSubtracted: evidence.data_quality.operating_cash_obligations_subtracted,
        timezone: evidence.timezone,
      },
    };
  });

  if (!result.inventory.totalProducts || !result.inventory.returnedRows) {
    throw new Error("INVENTORY_OVERVIEW_DID_NOT_RETURN_MATCHING_RECORDS: " + JSON.stringify(result.inventory));
  }
  if (result.procurement.operatingCashStatus === "VERIFIED" && result.procurement.cashObligationsSubtracted) {
    throw new Error("PROCUREMENT_EVIDENCE_MUST_NOT_MISLABEL_CASH_AS_FREE_CASH");
  }
  console.log("AKASHA_ASSISTANT_DATABASE_RPC_RESULT " + JSON.stringify(result));
  await capture("akasha-assistant-database-rpc");
  return { state: "VERIFIED", ...result };
}
