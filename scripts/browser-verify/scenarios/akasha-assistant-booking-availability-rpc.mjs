export default async function akashaAssistantBookingAvailabilityRpc({ page, capture }) {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Viewport browser tidak tersedia.");

  const result = await page.evaluate(async () => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw new Error("SESSION_READ_FAILED: " + sessionError.message);
    const session = sessionResult.session;
    if (!session?.access_token) throw new Error("AUTHENTICATED_SESSION_REQUIRED");

    const usahaId = window.sessionStorage.getItem("rental-admin.current-usaha-id");
    if (!usahaId) throw new Error("CURRENT_USAHA_CONTEXT_MISSING");

    const { data: usaha, error: usahaError } = await supabase
      .from("usaha")
      .select("usaha_id,timezone,default_tolerance_hours")
      .eq("usaha_id", usahaId)
      .maybeSingle();
    if (usahaError || !usaha) throw new Error("BUSINESS_CONTEXT_READ_FAILED: " + (usahaError?.message ?? "not found"));

    const today = new Intl.DateTimeFormat("sv-SE", {
      timeZone: usaha.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const addDays = (dateValue, days) => {
      const date = new Date(dateValue + "T00:00:00.000Z");
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    };
    const pickupDate = addDays(today, 2);
    const returnDate = addDays(today, 3);

    const { data, error } = await supabase.rpc("akasha_assistant_predict_booking_availability", {
      p_usaha_id: usahaId,
      p_pickup_date: pickupDate,
      p_return_date: returnDate,
      p_search: "",
      p_required_quantity: 1,
      p_limit: 10,
      p_offset: 0,
    });
    if (error) throw new Error("PREDICTION_RPC_FAILED: " + error.message);
    if (!data || !Array.isArray(data.items) || !data.pagination || !data.forecast) {
      throw new Error("PREDICTION_RPC_RESPONSE_INVALID");
    }



    const unsafeCatalogRows = data.items.filter((item) =>
      item.status !== "active" ||
      item.inventory_mode !== "serialized" ||
      item.is_rentable !== true ||
      (item.varian_barang_id && item.varian_status !== "active") ||
      item.is_guaranteed !== false
    );

    return {
      usahaId,
      timezone: usaha.timezone,
      defaultToleranceHours: usaha.default_tolerance_hours,
      pickupDate,
      returnDate,
      returnedRows: data.items.length,
      matchedRows: data.pagination.total,
      hasMore: data.pagination.has_more,
      source: data.forecast.source,
      basedOnActiveCatalogOnly: data.forecast.based_on_active_catalog_only,
      potentialReturnsAreNotGuaranteed: data.forecast.potential_returns_are_not_guaranteed,
      unconvertedBookingsAreDemandOnly: data.forecast.unconverted_smart_booking_requests_are_demand_signals_only,
      stockIsReserved: data.forecast.stock_is_reserved,
      unsafeCatalogRows: unsafeCatalogRows.length,
      sampleRows: data.items.slice(0, 8).map((item) => ({
        item: item.nama,
        variant: item.varian_nama,
        readyNow: item.siap_sekarang,
        potentialReturnsBeforePickup: item.potensi_kembali_sebelum_pickup,
        confirmedReservationLocks: item.reservasi_terkunci,
        otherVariantReady: item.siap_varian_lain,
        pendingBookingSignals: item.unconverted_booking_request_count,
        pendingBookingQuantity: item.unconverted_booking_requested_quantity,
        projection: item.status_proyeksi,
      })),
    };
  });

  if (result.unsafeCatalogRows > 0) throw new Error("PREDICTION_RETURNED_INACTIVE_OR_NON_RENTABLE_CATALOG_ROWS");
  if (!result.basedOnActiveCatalogOnly || !result.potentialReturnsAreNotGuaranteed || !result.unconvertedBookingsAreDemandOnly || result.stockIsReserved) {
    throw new Error("PREDICTION_SAFETY_CONTRACT_FAILED: " + JSON.stringify(result));
  }
  console.log("AKASHA_AVAILABILITY_RPC_RESULT " + JSON.stringify(result));

  await capture("akasha-assistant-booking-availability-rpc");
  return { state: "VERIFIED", viewport, ...result };
}
