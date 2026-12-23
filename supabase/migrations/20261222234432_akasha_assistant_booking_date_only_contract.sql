-- Correct the first deployed predictor contract to match Smart Booking date-only input.
-- The existing Smart Booking flow only guarantees requested dates; when exact times are absent,
-- its existing availability projection uses the start of the local pickup date.
DROP FUNCTION IF EXISTS public.akasha_assistant_predict_booking_availability(uuid,timestamp without time zone,timestamp without time zone,text,numeric,integer,integer);
DROP FUNCTION IF EXISTS app_private.akasha_assistant_predict_booking_availability(uuid,timestamp without time zone,timestamp without time zone,text,numeric,integer,integer);

-- Deterministic Smart Booking availability forecast for Akasha Assistant.
-- Read-only: never creates a reservation, allocation, or inventory mutation.

CREATE OR REPLACE FUNCTION app_private.akasha_assistant_predict_booking_availability(
  p_usaha_id uuid,
  p_pickup_date date,
  p_return_date date,
  p_search text DEFAULT NULL,
  p_required_quantity numeric DEFAULT 1,
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_timezone text;
  v_tolerance_hours numeric;
  v_pickup_at timestamptz;
  v_return_at timestamptz;
  v_search text := lower(btrim(coalesce(p_search, '')));
  v_business_date date;
  v_total bigint := 0;
  v_result jsonb;
BEGIN
  PERFORM app_private.assert_finance_admin(p_usaha_id);

  IF p_pickup_date IS NULL OR p_return_date IS NULL
     OR p_return_date < p_pickup_date THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: tanggal pengambilan dan pengembalian tidak valid'
      USING ERRCODE = '22023';
  END IF;
  IF p_required_quantity IS NULL OR p_required_quantity < 1
     OR p_required_quantity > 1000 OR p_required_quantity <> trunc(p_required_quantity) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: jumlah unit harus bilangan bulat antara 1 dan 1000'
      USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50
     OR p_offset IS NULL OR p_offset < 0 OR p_offset > 5000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: pagination prediksi tidak valid'
      USING ERRCODE = '22023';
  END IF;
  IF length(v_search) > 80 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: pencarian maksimal 80 karakter'
      USING ERRCODE = '22023';
  END IF;

  SELECT u.timezone, u.default_tolerance_hours,
         (now() AT TIME ZONE u.timezone)::date
  INTO v_timezone, v_tolerance_hours, v_business_date
  FROM public.usaha u
  WHERE u.usaha_id = p_usaha_id AND u.status = 'active';

  IF v_timezone IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Usaha aktif tidak ditemukan'
      USING ERRCODE = 'P0002';
  END IF;

  IF p_pickup_date < v_business_date THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: tanggal pengambilan tidak boleh berada di masa lalu'
      USING ERRCODE = '22023';
  END IF;
  IF p_pickup_date > v_business_date + 365
     OR p_return_date > v_business_date + 455
     OR p_return_date - p_pickup_date > 90 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: rentang prediksi maksimal 90 hari dan pickup maksimal 365 hari ke depan'
      USING ERRCODE = '22023';
  END IF;

  -- Smart Booking customer requests may contain dates without exact pickup time.
  -- Match the existing booking projection: conservative start-of-business-day boundary.
  v_pickup_at := p_pickup_date::timestamp AT TIME ZONE v_timezone;
  v_return_at := (p_return_date + 1)::timestamp AT TIME ZONE v_timezone;

  WITH candidate_items AS (
    -- A product with variants is surfaced only at active-variant granularity.
    -- This prevents inactive variants from being counted as rentable stock.
    SELECT
      b.barang_id,
      b.nama AS product_name,
      b.status AS product_status,
      v.varian_barang_id,
      v.nama AS variant_name,
      v.status AS variant_status,
      coalesce(v.inventory_mode, b.inventory_mode) AS effective_inventory_mode,
      coalesce(v.is_rentable, b.is_rentable) AS effective_is_rentable
    FROM public.barang b
    JOIN public.varian_barang v
      ON v.usaha_id = b.usaha_id
     AND v.barang_id = b.barang_id
     AND v.status = 'active'
    WHERE b.usaha_id = p_usaha_id
      AND b.status = 'active'
      AND coalesce(v.is_rentable, b.is_rentable) IS TRUE
      AND coalesce(v.inventory_mode, b.inventory_mode) = 'serialized'
      AND (
        v_search = ''
        OR strpos(lower(b.nama), v_search) > 0
        OR strpos(lower(v.nama), v_search) > 0
        OR strpos(lower(coalesce(v.kode_internal, '')), v_search) > 0
        OR strpos(lower(coalesce(v.atribut_pembeda::text, '')), v_search) > 0
      )

    UNION ALL

    -- Products without variants use their own serialized inventory.
    SELECT
      b.barang_id,
      b.nama AS product_name,
      b.status AS product_status,
      NULL::uuid AS varian_barang_id,
      NULL::text AS variant_name,
      NULL::text AS variant_status,
      b.inventory_mode AS effective_inventory_mode,
      b.is_rentable AS effective_is_rentable
    FROM public.barang b
    WHERE b.usaha_id = p_usaha_id
      AND b.status = 'active'
      AND b.is_rentable IS TRUE
      AND b.inventory_mode = 'serialized'
      AND NOT EXISTS (
        SELECT 1
        FROM public.varian_barang v
        WHERE v.usaha_id = b.usaha_id
          AND v.barang_id = b.barang_id
      )
      AND (
        v_search = ''
        OR strpos(lower(b.nama), v_search) > 0
        OR strpos(lower(coalesce(b.slug, '')), v_search) > 0
      )
  ),
  candidate_count AS (
    SELECT count(*)::bigint AS total FROM candidate_items
  ),
  page_items AS (
    SELECT *
    FROM candidate_items
    ORDER BY lower(product_name), lower(coalesce(variant_name, '')), barang_id, varian_barang_id NULLS FIRST
    LIMIT p_limit OFFSET p_offset
  ),
  evaluated AS (
    SELECT
      c.*,
      a.availability,
      coalesce((a.availability->>'total_serialized_units')::integer, 0) AS total_serialized_units,
      (
        SELECT count(*)::integer
        FROM public.unit_barang u
        WHERE u.usaha_id = p_usaha_id
          AND u.barang_id = c.barang_id
          AND u.varian_barang_id IS NOT DISTINCT FROM c.varian_barang_id
          AND u.status NOT IN ('inactive', 'sold')
      ) AS variant_operational_units,
      coalesce((a.availability->>'ready_now_requested_variant')::integer, 0) AS ready_now,
      coalesce((a.availability->>'potential_returns_before_pickup_requested_variant')::integer, 0) AS potential_returns,
      coalesce((a.availability->>'legacy_capacity_reserved_requested_variant')::numeric, 0) AS confirmed_reservation_locks,
      coalesce((a.availability->>'ready_now_across_variants')::integer, 0) AS ready_across_variants,
      coalesce((a.availability->>'potential_returns_before_pickup_across_variants')::integer, 0) AS potential_returns_across_variants
    FROM page_items c
    CROSS JOIN LATERAL (
      SELECT app_private.akasha_smart_booking_component_availability(
        p_usaha_id,
        CASE WHEN c.varian_barang_id IS NULL THEN c.barang_id ELSE NULL END,
        c.varian_barang_id,
        p_required_quantity,
        v_pickup_at,
        p_pickup_date,
        p_return_date,
        v_tolerance_hours
      ) AS availability
    ) a
  ),
  with_pipeline AS (
    SELECT
      e.*,
      coalesce(pipeline.request_count, 0)::bigint AS unconverted_booking_request_count,
      coalesce(pipeline.requested_quantity, 0)::numeric AS unconverted_booking_requested_quantity,
      coalesce(pipeline.status_counts, '{}'::jsonb) AS unconverted_booking_status_counts
    FROM evaluated e
    LEFT JOIN LATERAL (
      SELECT
        count(DISTINCT b.smart_booking_id)::bigint AS request_count,
        coalesce(sum(l.quantity), 0)::numeric AS requested_quantity,
        coalesce((
          SELECT jsonb_object_agg(status_rows.workflow_status, status_rows.booking_count)
          FROM (
            SELECT b2.workflow_status, count(DISTINCT b2.smart_booking_id)::bigint AS booking_count
            FROM app_private.akasha_smart_booking b2
            JOIN app_private.akasha_smart_booking_line l2
              ON l2.usaha_id = b2.usaha_id AND l2.smart_booking_id = b2.smart_booking_id
            LEFT JOIN public.varian_barang v2
              ON v2.usaha_id = l2.usaha_id AND v2.varian_barang_id = l2.varian_barang_id
            WHERE b2.usaha_id = p_usaha_id
              AND b2.reservasi_id IS NULL
              AND b2.workflow_status NOT IN ('cancelled', 'expired', 'fulfilled')
              AND NOT EXISTS (
                SELECT 1 FROM app_private.akasha_smart_booking_archive archive2
                WHERE archive2.usaha_id = b2.usaha_id
                  AND archive2.smart_booking_id = b2.smart_booking_id
              )
              AND b2.requested_pickup_date IS NOT NULL
              AND coalesce(b2.requested_return_date, b2.requested_pickup_date) >= p_pickup_date
              AND b2.requested_pickup_date <= p_return_date
              AND l2.line_kind = 'rental'
              AND l2.paket_sewa_id IS NULL
              AND coalesce(l2.barang_id, v2.barang_id) = e.barang_id
              AND (e.varian_barang_id IS NULL OR l2.varian_barang_id = e.varian_barang_id)
            GROUP BY b2.workflow_status
          ) status_rows
        ), '{}'::jsonb) AS status_counts
      FROM app_private.akasha_smart_booking b
      JOIN app_private.akasha_smart_booking_line l
        ON l.usaha_id = b.usaha_id
       AND l.smart_booking_id = b.smart_booking_id
      LEFT JOIN public.varian_barang line_variant
        ON line_variant.usaha_id = l.usaha_id
       AND line_variant.varian_barang_id = l.varian_barang_id
      WHERE b.usaha_id = p_usaha_id
        AND b.reservasi_id IS NULL
        AND b.workflow_status NOT IN ('cancelled', 'expired', 'fulfilled')
        AND NOT EXISTS (
          SELECT 1 FROM app_private.akasha_smart_booking_archive archive
          WHERE archive.usaha_id = b.usaha_id
            AND archive.smart_booking_id = b.smart_booking_id
        )
        AND b.requested_pickup_date IS NOT NULL
        AND coalesce(b.requested_return_date, b.requested_pickup_date) >= p_pickup_date
        AND b.requested_pickup_date <= p_return_date
        AND l.line_kind = 'rental'
        AND l.paket_sewa_id IS NULL
        AND coalesce(l.barang_id, line_variant.barang_id) = e.barang_id
        AND (e.varian_barang_id IS NULL OR l.varian_barang_id = e.varian_barang_id)
    ) pipeline ON true
  )
  SELECT
    (SELECT total FROM candidate_count),
    coalesce(jsonb_agg(jsonb_build_object(
      'barang_id', w.barang_id,
      'nama', w.product_name,
      'status', w.product_status,
      'varian_barang_id', w.varian_barang_id,
      'varian_nama', w.variant_name,
      'varian_status', w.variant_status,
      'inventory_mode', w.effective_inventory_mode,
      'is_rentable', w.effective_is_rentable,
      'total_unit_produk', w.total_serialized_units,
      'total_unit_varian', w.variant_operational_units,
      'siap_sekarang', w.ready_now,
      'potensi_kembali_sebelum_pickup', w.potential_returns,
      'batas_atas_setelah_potensi_kembali', w.ready_now + w.potential_returns,
      'reservasi_terkunci', w.confirmed_reservation_locks,
      'siap_varian_lain', greatest(w.ready_across_variants - w.ready_now, 0),
      'potensi_kembali_varian_lain', greatest(w.potential_returns_across_variants - w.potential_returns, 0),
      'jumlah_diminta', p_required_quantity,
      'status_proyeksi', CASE
        WHEN w.ready_now >= p_required_quantity THEN 'ready_now'
        WHEN w.ready_now + w.potential_returns >= p_required_quantity THEN 'potential_return_may_help'
        WHEN w.ready_across_variants >= p_required_quantity THEN 'other_variants_available'
        WHEN w.ready_across_variants + w.potential_returns_across_variants >= p_required_quantity THEN 'potential_returns_may_help'
        ELSE 'shortage'
      END,
      'is_guaranteed', false,
      'unconverted_booking_request_count', w.unconverted_booking_request_count,
      'unconverted_booking_requested_quantity', w.unconverted_booking_requested_quantity,
      'unconverted_booking_status_counts', w.unconverted_booking_status_counts,
      'source_status', 'active_catalog_and_live_unit_projection'
    ) ORDER BY lower(w.product_name), lower(coalesce(w.variant_name, '')), w.barang_id, w.varian_barang_id NULLS FIRST), '[]'::jsonb)
  INTO v_total, v_result
  FROM with_pipeline w;

  RETURN jsonb_build_object(
    'items', coalesce(v_result, '[]'::jsonb),
    'pagination', jsonb_build_object(
      'total', v_total,
      'limit', p_limit,
      'offset', p_offset,
      'has_more', p_offset + p_limit < v_total
    ),
    'requested', jsonb_build_object(
      'pickup_date', p_pickup_date,
      'return_date', p_return_date,
      'pickup_forecast_boundary', v_pickup_at,
      'return_period_end_exclusive', v_return_at,
      'timezone', v_timezone,
      'quantity', p_required_quantity,
      'default_tolerance_hours', v_tolerance_hours
    ),
    'forecast', jsonb_build_object(
      'as_of', now(),
      'timezone', v_timezone,
      'based_on_active_catalog_only', true,
      'potential_returns_are_not_guaranteed', true,
      'unconverted_smart_booking_requests_are_demand_signals_only', true,
      'stock_is_reserved', false,
      'source', 'app_private.akasha_smart_booking_component_availability + locked reservations + active unconverted Smart Booking demand'
    ),
    'limitations', jsonb_build_array(
      'Unit yang diperkirakan kembali belum tentu langsung siap disewakan; proses pemeriksaan dan serah-terima tetap menentukan status ready.',
      'Permintaan Smart Booking yang belum terkonversi ditampilkan sebagai sinyal permintaan, bukan reservasi dan tidak mengurangi stok tersedia.',
      'Kunci kapasitas berasal dari reservasi terkonfirmasi yang tercatat pada database; pemeriksaan akhir tetap dilakukan oleh command checkout/konfirmasi.',
      'Prediksi tidak mengalokasikan unit dan tidak menjamin ketersediaan saat transaksi.'
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION app_private.akasha_assistant_predict_booking_availability(uuid,date,date,text,numeric,integer,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.akasha_assistant_predict_booking_availability(uuid,date,date,text,numeric,integer,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.akasha_assistant_predict_booking_availability(
  p_usaha_id uuid,
  p_pickup_date date,
  p_return_date date,
  p_search text DEFAULT NULL,
  p_required_quantity numeric DEFAULT 1,
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
  SELECT app_private.akasha_assistant_predict_booking_availability($1, $2, $3, $4, $5, $6, $7);
$function$;

REVOKE ALL ON FUNCTION public.akasha_assistant_predict_booking_availability(uuid,date,date,text,numeric,integer,integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.akasha_assistant_predict_booking_availability(uuid,date,date,text,numeric,integer,integer) TO authenticated;

COMMENT ON FUNCTION public.akasha_assistant_predict_booking_availability(uuid,date,date,text,numeric,integer,integer) IS
  'Read-only, tenant-scoped Smart Booking availability forecast for active rentable serialized products/variants. Date-only requests use the start of the business-local pickup date as the conservative forecast boundary. Potential returns use business tolerance and remain non-guaranteed; unconverted Smart Booking requests are displayed as demand signals and do not reserve stock.';
