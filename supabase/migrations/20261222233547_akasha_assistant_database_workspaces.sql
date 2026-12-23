-- Akasha Assistant database-first workspace and read-only procurement evidence.
-- These contracts are intentionally additive: existing inventory, rental,
-- procurement, finance and assistant RPCs are not replaced or altered.

CREATE OR REPLACE FUNCTION public.akasha_assistant_inventory_overview(
  p_usaha_id uuid,
  p_search text DEFAULT NULL,
  p_catalog_status text DEFAULT 'all',
  p_inventory_mode text DEFAULT 'all',
  p_unit_status text DEFAULT 'all',
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_result jsonb;
  v_search text := lower(btrim(coalesce(p_search, '')));
BEGIN
  IF p_usaha_id IS NULL OR NOT app_private.has_usaha_access(p_usaha_id) THEN
    RAISE EXCEPTION 'AUTHORIZATION_ERROR: admin tidak memiliki akses ke Usaha ini'
      USING ERRCODE = '42501';
  END IF;

  IF coalesce(p_catalog_status, '') NOT IN ('all', 'active', 'inactive') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: filter status katalog tidak valid'
      USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_inventory_mode, '') NOT IN ('all', 'serialized', 'quantity', 'untracked') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: filter mode inventaris tidak valid'
      USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_unit_status, '') NOT IN ('all', 'ready', 'rented', 'inspection_pending', 'maintenance', 'damaged', 'lost', 'inactive', 'sold', 'other') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: filter status unit tidak valid'
      USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 OR p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: pagination tidak valid'
      USING ERRCODE = '22023';
  END IF;
  IF length(v_search) > 80 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: pencarian maksimal 80 karakter'
      USING ERRCODE = '22023';
  END IF;

  WITH unit_by_product AS (
    SELECT
      u.usaha_id,
      u.barang_id,
      count(*) FILTER (WHERE u.status NOT IN ('inactive', 'sold'))::bigint AS total_unit,
      count(*) FILTER (WHERE u.status = 'ready')::bigint AS ready_unit,
      count(*) FILTER (WHERE u.status = 'rented')::bigint AS rented_unit,
      count(*) FILTER (WHERE u.status = 'inspection_pending')::bigint AS inspection_pending_unit,
      count(*) FILTER (WHERE u.status = 'maintenance')::bigint AS maintenance_unit,
      count(*) FILTER (WHERE u.status = 'damaged')::bigint AS damaged_unit,
      count(*) FILTER (WHERE u.status = 'lost')::bigint AS lost_unit,
      count(*) FILTER (WHERE u.status = 'inactive')::bigint AS inactive_unit,
      count(*) FILTER (WHERE u.status = 'sold')::bigint AS sold_unit,
      count(*) FILTER (WHERE u.status NOT IN ('ready', 'rented', 'inspection_pending', 'maintenance', 'damaged', 'lost', 'inactive', 'sold'))::bigint AS other_unit,
      max(u.updated_at) AS latest_unit_updated_at
    FROM public.unit_barang u
    WHERE u.usaha_id = p_usaha_id
    GROUP BY u.usaha_id, u.barang_id
  ),
  unit_by_variant AS (
    SELECT
      u.usaha_id,
      u.varian_barang_id,
      count(*) FILTER (WHERE u.status NOT IN ('inactive', 'sold'))::bigint AS total_unit,
      count(*) FILTER (WHERE u.status = 'ready')::bigint AS ready_unit,
      count(*) FILTER (WHERE u.status = 'rented')::bigint AS rented_unit,
      count(*) FILTER (WHERE u.status = 'inspection_pending')::bigint AS inspection_pending_unit,
      count(*) FILTER (WHERE u.status = 'maintenance')::bigint AS maintenance_unit,
      count(*) FILTER (WHERE u.status = 'damaged')::bigint AS damaged_unit,
      count(*) FILTER (WHERE u.status = 'lost')::bigint AS lost_unit,
      count(*) FILTER (WHERE u.status = 'inactive')::bigint AS inactive_unit,
      count(*) FILTER (WHERE u.status = 'sold')::bigint AS sold_unit,
      count(*) FILTER (WHERE u.status NOT IN ('ready', 'rented', 'inspection_pending', 'maintenance', 'damaged', 'lost', 'inactive', 'sold'))::bigint AS other_unit,
      max(u.updated_at) AS latest_unit_updated_at
    FROM public.unit_barang u
    WHERE u.usaha_id = p_usaha_id
      AND u.varian_barang_id IS NOT NULL
    GROUP BY u.usaha_id, u.varian_barang_id
  ),
  quantity_by_product AS (
    SELECT s.usaha_id, s.barang_id, sum(s.jumlah)::bigint AS quantity_stock,
           max(s.updated_at) AS latest_stock_updated_at
    FROM public.stok_barang s
    WHERE s.usaha_id = p_usaha_id
    GROUP BY s.usaha_id, s.barang_id
  ),
  quantity_by_variant AS (
    SELECT s.usaha_id, s.varian_barang_id, sum(s.jumlah)::bigint AS quantity_stock,
           max(s.updated_at) AS latest_stock_updated_at
    FROM public.stok_barang s
    WHERE s.usaha_id = p_usaha_id
      AND s.varian_barang_id IS NOT NULL
    GROUP BY s.usaha_id, s.varian_barang_id
  ),
  variant_rows AS (
    SELECT
      v.barang_id,
      v.varian_barang_id,
      v.nama,
      v.kode_internal,
      v.status,
      coalesce(v.inventory_mode, b.inventory_mode) AS inventory_mode,
      coalesce(v.is_rentable, b.is_rentable) AS is_rentable,
      coalesce(v.is_sellable, b.is_sellable) AS is_sellable,
      coalesce(uv.total_unit, 0)::bigint AS total_unit,
      coalesce(uv.ready_unit, 0)::bigint AS ready_unit,
      coalesce(uv.rented_unit, 0)::bigint AS rented_unit,
      coalesce(uv.inspection_pending_unit, 0)::bigint AS inspection_pending_unit,
      coalesce(uv.maintenance_unit, 0)::bigint AS maintenance_unit,
      coalesce(uv.damaged_unit, 0)::bigint AS damaged_unit,
      coalesce(uv.lost_unit, 0)::bigint AS lost_unit,
      coalesce(uv.inactive_unit, 0)::bigint AS inactive_unit,
      coalesce(uv.sold_unit, 0)::bigint AS sold_unit,
      coalesce(uv.other_unit, 0)::bigint AS other_unit,
      coalesce(qv.quantity_stock, 0)::bigint AS quantity_stock,
      greatest(uv.latest_unit_updated_at, qv.latest_stock_updated_at, v.updated_at) AS updated_at
    FROM public.varian_barang v
    JOIN public.barang b
      ON b.usaha_id = v.usaha_id AND b.barang_id = v.barang_id
    LEFT JOIN unit_by_variant uv
      ON uv.usaha_id = v.usaha_id AND uv.varian_barang_id = v.varian_barang_id
    LEFT JOIN quantity_by_variant qv
      ON qv.usaha_id = v.usaha_id AND qv.varian_barang_id = v.varian_barang_id
    WHERE v.usaha_id = p_usaha_id
  ),
  variants_by_product AS (
    SELECT
      vr.barang_id,
      count(*)::bigint AS variant_count,
      count(DISTINCT vr.inventory_mode)::bigint AS inventory_mode_count,
      bool_or(vr.inventory_mode = 'serialized') AS has_serialized_variant,
      bool_or(vr.inventory_mode = 'quantity') AS has_quantity_variant,
      bool_or(vr.inventory_mode = 'untracked') AS has_untracked_variant,
      coalesce(jsonb_agg(jsonb_build_object(
        'varian_barang_id', vr.varian_barang_id,
        'nama', vr.nama,
        'kode_internal', vr.kode_internal,
        'status', vr.status,
        'inventory_mode', vr.inventory_mode,
        'is_rentable', vr.is_rentable,
        'is_sellable', vr.is_sellable,
        'total_unit', vr.total_unit,
        'ready_unit', vr.ready_unit,
        'rented_unit', vr.rented_unit,
        'inspection_pending_unit', vr.inspection_pending_unit,
        'maintenance_unit', vr.maintenance_unit,
        'damaged_unit', vr.damaged_unit,
        'lost_unit', vr.lost_unit,
        'inactive_unit', vr.inactive_unit,
        'sold_unit', vr.sold_unit,
        'other_unit', vr.other_unit,
        'quantity_stock', vr.quantity_stock,
        'updated_at', vr.updated_at
      ) ORDER BY vr.nama), '[]'::jsonb) AS variants,
      max(vr.updated_at) AS latest_variant_updated_at
    FROM variant_rows vr
    GROUP BY vr.barang_id
  ),
  products AS (
    SELECT
      b.barang_id,
      b.nama,
      b.status,
      CASE
        WHEN coalesce(vp.variant_count, 0) = 0 THEN b.inventory_mode
        WHEN coalesce(vp.inventory_mode_count, 0) > 1 THEN 'mixed'
        WHEN vp.has_serialized_variant THEN 'serialized'
        WHEN vp.has_quantity_variant THEN 'quantity'
        WHEN vp.has_untracked_variant THEN 'untracked'
        ELSE b.inventory_mode
      END AS inventory_mode,
      b.is_rentable,
      b.is_sellable,
      b.harga_beli,
      b.harga_jual,
      kb.nama AS kategori_nama,
      coalesce(up.total_unit, 0)::bigint AS total_unit,
      coalesce(up.ready_unit, 0)::bigint AS ready_unit,
      coalesce(up.rented_unit, 0)::bigint AS rented_unit,
      coalesce(up.inspection_pending_unit, 0)::bigint AS inspection_pending_unit,
      coalesce(up.maintenance_unit, 0)::bigint AS maintenance_unit,
      coalesce(up.damaged_unit, 0)::bigint AS damaged_unit,
      coalesce(up.lost_unit, 0)::bigint AS lost_unit,
      coalesce(up.inactive_unit, 0)::bigint AS inactive_unit,
      coalesce(up.sold_unit, 0)::bigint AS sold_unit,
      coalesce(up.other_unit, 0)::bigint AS other_unit,
      coalesce(qp.quantity_stock, 0)::bigint AS quantity_stock,
      coalesce(vp.variant_count, 0)::bigint AS variant_count,
      coalesce(vp.variants, '[]'::jsonb) AS variants,
      coalesce(vp.has_serialized_variant, false) AS has_serialized_variant,
      coalesce(vp.has_quantity_variant, false) AS has_quantity_variant,
      coalesce(vp.has_untracked_variant, false) AS has_untracked_variant,
      greatest(b.updated_at, up.latest_unit_updated_at, qp.latest_stock_updated_at, vp.latest_variant_updated_at) AS updated_at
    FROM public.barang b
    LEFT JOIN public.kategori_barang kb
      ON kb.usaha_id = b.usaha_id AND kb.kategori_barang_id = b.kategori_barang_id
    LEFT JOIN unit_by_product up
      ON up.usaha_id = b.usaha_id AND up.barang_id = b.barang_id
    LEFT JOIN quantity_by_product qp
      ON qp.usaha_id = b.usaha_id AND qp.barang_id = b.barang_id
    LEFT JOIN variants_by_product vp
      ON vp.barang_id = b.barang_id
    WHERE b.usaha_id = p_usaha_id
  ),
  filtered AS (
    SELECT p.*
    FROM products p
    WHERE (p_catalog_status = 'all' OR p.status = p_catalog_status)
      AND (
        p_inventory_mode = 'all'
        OR p.inventory_mode = p_inventory_mode
        OR (p_inventory_mode = 'serialized' AND p.has_serialized_variant)
        OR (p_inventory_mode = 'quantity' AND p.has_quantity_variant)
        OR (p_inventory_mode = 'untracked' AND p.has_untracked_variant)
      )
      AND (
        v_search = ''
        OR strpos(lower(p.nama), v_search) > 0
        OR strpos(lower(coalesce(p.kategori_nama, '')), v_search) > 0
        OR EXISTS (
          SELECT 1 FROM public.varian_barang sv
          WHERE sv.usaha_id = p_usaha_id AND sv.barang_id = p.barang_id
            AND (strpos(lower(sv.nama), v_search) > 0 OR strpos(lower(coalesce(sv.kode_internal, '')), v_search) > 0)
        )
      )
      AND CASE p_unit_status
        WHEN 'all' THEN true
        WHEN 'ready' THEN p.ready_unit > 0
        WHEN 'rented' THEN p.rented_unit > 0
        WHEN 'inspection_pending' THEN p.inspection_pending_unit > 0
        WHEN 'maintenance' THEN p.maintenance_unit > 0
        WHEN 'damaged' THEN p.damaged_unit > 0
        WHEN 'lost' THEN p.lost_unit > 0
        WHEN 'inactive' THEN p.inactive_unit > 0
        WHEN 'sold' THEN p.sold_unit > 0
        WHEN 'other' THEN p.other_unit > 0
        ELSE false
      END
  ),
  paged AS (
    SELECT * FROM filtered ORDER BY lower(nama), barang_id
    LIMIT p_limit OFFSET p_offset
  ),
  summary AS (
    SELECT
      count(*)::bigint AS total_products,
      count(*) FILTER (WHERE status = 'active')::bigint AS active_products,
      count(*) FILTER (WHERE status <> 'active')::bigint AS inactive_products,
      coalesce(sum(total_unit), 0)::bigint AS total_serialized_units,
      coalesce(sum(ready_unit), 0)::bigint AS ready_units,
      coalesce(sum(rented_unit), 0)::bigint AS rented_units,
      coalesce(sum(inspection_pending_unit), 0)::bigint AS inspection_pending_units,
      coalesce(sum(maintenance_unit), 0)::bigint AS maintenance_units,
      coalesce(sum(damaged_unit), 0)::bigint AS damaged_units,
      coalesce(sum(lost_unit), 0)::bigint AS lost_units,
      coalesce(sum(inactive_unit), 0)::bigint AS inactive_units,
      coalesce(sum(sold_unit), 0)::bigint AS sold_units,
      coalesce(sum(other_unit), 0)::bigint AS other_units,
      coalesce(sum(quantity_stock), 0)::bigint AS quantity_stock_units
    FROM products
  )
  SELECT jsonb_build_object(
    'summary', (SELECT to_jsonb(summary) FROM summary),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'barang_id', paged.barang_id,
        'nama', paged.nama,
        'status', paged.status,
        'kategori_nama', paged.kategori_nama,
        'inventory_mode', paged.inventory_mode,
        'is_rentable', paged.is_rentable,
        'is_sellable', paged.is_sellable,
        'harga_beli', paged.harga_beli,
        'harga_jual', paged.harga_jual,
        'variant_count', paged.variant_count,
        'total_unit', paged.total_unit,
        'ready_unit', paged.ready_unit,
        'rented_unit', paged.rented_unit,
        'inspection_pending_unit', paged.inspection_pending_unit,
        'maintenance_unit', paged.maintenance_unit,
        'damaged_unit', paged.damaged_unit,
        'lost_unit', paged.lost_unit,
        'inactive_unit', paged.inactive_unit,
        'sold_unit', paged.sold_unit,
        'other_unit', paged.other_unit,
        'quantity_stock', paged.quantity_stock,
        'updated_at', paged.updated_at,
        'variants', paged.variants
      ) ORDER BY lower(paged.nama), paged.barang_id)
      FROM paged
    ), '[]'::jsonb),
    'pagination', jsonb_build_object(
      'total', (SELECT count(*)::bigint FROM filtered),
      'limit', p_limit,
      'offset', p_offset,
      'has_more', (p_offset + (SELECT count(*) FROM paged)) < (SELECT count(*) FROM filtered)
    ),
    'as_of', now(),
    'timezone', (SELECT u.timezone FROM public.usaha u WHERE u.usaha_id = p_usaha_id)
  ) INTO v_result;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.akasha_assistant_inventory_overview(uuid,text,text,text,text,integer,integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.akasha_assistant_inventory_overview(uuid,text,text,text,text,integer,integer) TO authenticated;


CREATE OR REPLACE FUNCTION app_private.akasha_assistant_procurement_evidence(
  p_usaha_id uuid,
  p_barang_id uuid,
  p_varian_barang_id uuid DEFAULT NULL,
  p_lookback_days integer DEFAULT 180
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_timezone text;
  v_business_date date;
  v_start_at timestamptz;
  v_end_at timestamptz;
  v_item jsonb;
  v_inventory jsonb;
  v_rental jsonb;
  v_sales jsonb;
  v_receipts jsonb;
  v_suppliers jsonb;
  v_cash jsonb;
  v_active_named_accounts integer := 0;
  v_qualified_cash_accounts integer := 0;
  v_cash_account_id uuid;
  v_cash_balance numeric;
BEGIN
  PERFORM app_private.assert_finance_admin(p_usaha_id);

  IF p_barang_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: barang_id wajib diisi'
      USING ERRCODE = '22023';
  END IF;
  IF p_lookback_days IS NULL OR p_lookback_days NOT IN (90, 180, 365) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: periode analisis harus 90, 180, atau 365 hari'
      USING ERRCODE = '22023';
  END IF;

  SELECT u.timezone, (now() AT TIME ZONE u.timezone)::date
  INTO v_timezone, v_business_date
  FROM public.usaha u
  WHERE u.usaha_id = p_usaha_id AND u.status = 'active';

  IF v_timezone IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Usaha aktif tidak ditemukan'
      USING ERRCODE = 'P0002';
  END IF;

  v_start_at := ((v_business_date - p_lookback_days)::timestamp AT TIME ZONE v_timezone);
  v_end_at := ((v_business_date + 1)::timestamp AT TIME ZONE v_timezone);

  SELECT jsonb_build_object(
    'barang_id', b.barang_id,
    'nama', b.nama,
    'status', b.status,
    'inventory_mode', b.inventory_mode,
    'is_rentable', b.is_rentable,
    'is_sellable', b.is_sellable,
    'varian_barang_id', v.varian_barang_id,
    'varian_nama', v.nama,
    'varian_status', v.status,
    'effective_inventory_mode', CASE
      WHEN p_varian_barang_id IS NOT NULL THEN coalesce(v.inventory_mode, b.inventory_mode)
      WHEN EXISTS (
        SELECT 1
        FROM public.varian_barang mode_variant
        WHERE mode_variant.usaha_id = b.usaha_id
          AND mode_variant.barang_id = b.barang_id
        GROUP BY mode_variant.usaha_id, mode_variant.barang_id
        HAVING count(DISTINCT coalesce(mode_variant.inventory_mode, b.inventory_mode)) > 1
      ) THEN 'mixed'
      ELSE coalesce((
        SELECT min(coalesce(mode_variant.inventory_mode, b.inventory_mode))
        FROM public.varian_barang mode_variant
        WHERE mode_variant.usaha_id = b.usaha_id
          AND mode_variant.barang_id = b.barang_id
      ), b.inventory_mode)
    END,
    'effective_is_rentable', coalesce(v.is_rentable, b.is_rentable),
    'effective_is_sellable', coalesce(v.is_sellable, b.is_sellable),
    'harga_beli_katalog', coalesce(v.harga_beli, b.harga_beli)
  ) INTO v_item
  FROM public.barang b
  LEFT JOIN public.varian_barang v
    ON v.usaha_id = b.usaha_id
   AND v.barang_id = b.barang_id
   AND p_varian_barang_id IS NOT NULL
   AND v.varian_barang_id = p_varian_barang_id
  WHERE b.usaha_id = p_usaha_id
    AND b.barang_id = p_barang_id
    AND (p_varian_barang_id IS NULL OR v.varian_barang_id IS NOT NULL);

  IF v_item IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: barang atau varian tidak ditemukan pada Usaha aktif'
      USING ERRCODE = 'P0002';
  END IF;

  WITH selected_units AS (
    SELECT u.*
    FROM public.unit_barang u
    WHERE u.usaha_id = p_usaha_id
      AND u.barang_id = p_barang_id
      AND (p_varian_barang_id IS NULL OR u.varian_barang_id = p_varian_barang_id)
  ),
  selected_stock AS (
    SELECT coalesce(sum(s.jumlah), 0)::bigint AS quantity_stock
    FROM public.stok_barang s
    WHERE s.usaha_id = p_usaha_id
      AND s.barang_id = p_barang_id
      AND (p_varian_barang_id IS NULL OR s.varian_barang_id = p_varian_barang_id)
  )
  SELECT jsonb_build_object(
    'total_operational_units', count(*) FILTER (WHERE u.status NOT IN ('inactive', 'sold'))::bigint,
    'ready_units', count(*) FILTER (WHERE u.status = 'ready')::bigint,
    'rented_units', count(*) FILTER (WHERE u.status = 'rented')::bigint,
    'inspection_pending_units', count(*) FILTER (WHERE u.status = 'inspection_pending')::bigint,
    'maintenance_units', count(*) FILTER (WHERE u.status = 'maintenance')::bigint,
    'damaged_units', count(*) FILTER (WHERE u.status = 'damaged')::bigint,
    'lost_units', count(*) FILTER (WHERE u.status = 'lost')::bigint,
    'inactive_units', count(*) FILTER (WHERE u.status = 'inactive')::bigint,
    'sold_units', count(*) FILTER (WHERE u.status = 'sold')::bigint,
    'other_units', count(*) FILTER (WHERE u.status NOT IN ('ready', 'rented', 'inspection_pending', 'maintenance', 'damaged', 'lost', 'inactive', 'sold'))::bigint,
    'serviceable_capacity_snapshot', count(*) FILTER (WHERE u.status IN ('ready', 'rented'))::bigint,
    'quantity_stock', (SELECT quantity_stock FROM selected_stock),
    'as_of', now()
  ) INTO v_inventory
  FROM selected_units u;

  WITH matched_lines AS (
    SELECT
      d.detail_penyewaan_id,
      d.penyewaan_id,
      d.jumlah,
      r.actual_pickup_at,
      r.actual_return_completed_at,
      r.status AS rental_status
    FROM public.detail_penyewaan d
    JOIN public.penyewaan r
      ON r.usaha_id = d.usaha_id AND r.penyewaan_id = d.penyewaan_id
    LEFT JOIN public.varian_barang dv
      ON dv.usaha_id = d.usaha_id AND dv.varian_barang_id = d.varian_barang_id
    WHERE d.usaha_id = p_usaha_id
      AND d.paket_sewa_id IS NULL
      AND r.status = 'completed'
      AND coalesce(d.barang_id, dv.barang_id) = p_barang_id
      AND (p_varian_barang_id IS NULL OR d.varian_barang_id = p_varian_barang_id)
  ),
  in_period AS (
    SELECT * FROM matched_lines
    WHERE actual_pickup_at >= v_start_at
      AND actual_pickup_at < v_end_at
      AND actual_return_completed_at IS NOT NULL
      AND actual_return_completed_at > actual_pickup_at
  ),
  period_assignments AS (
    SELECT
      pu.penetapan_unit_id,
      r.actual_pickup_at,
      r.actual_return_completed_at
    FROM public.penetapan_unit pu
    JOIN public.detail_penyewaan d
      ON d.usaha_id = pu.usaha_id AND d.detail_penyewaan_id = pu.detail_penyewaan_id
    JOIN public.penyewaan r
      ON r.usaha_id = d.usaha_id AND r.penyewaan_id = d.penyewaan_id
    LEFT JOIN public.varian_barang dv
      ON dv.usaha_id = d.usaha_id AND dv.varian_barang_id = d.varian_barang_id
    WHERE pu.usaha_id = p_usaha_id
      AND pu.status = 'assigned'
      AND pu.dibatalkan_at IS NULL
      AND d.paket_sewa_id IS NULL
      AND r.status = 'completed'
      AND coalesce(d.barang_id, dv.barang_id) = p_barang_id
      AND (p_varian_barang_id IS NULL OR d.varian_barang_id = p_varian_barang_id)
      AND r.actual_pickup_at < v_end_at
      AND r.actual_return_completed_at IS NOT NULL
      AND r.actual_return_completed_at > v_start_at
      AND r.actual_return_completed_at > r.actual_pickup_at
  ),
  events AS (
    SELECT greatest(actual_pickup_at, v_start_at) AS event_at, 1::bigint AS delta FROM period_assignments
    UNION ALL
    SELECT least(actual_return_completed_at, v_end_at) AS event_at, -1::bigint AS delta FROM period_assignments
  ),
  event_deltas AS (
    SELECT event_at, sum(delta)::bigint AS delta
    FROM events
    GROUP BY event_at
  ),
  peak AS (
    SELECT max(active_count)::bigint AS observed_peak_concurrent_assigned_units
    FROM (
      SELECT sum(delta) OVER (ORDER BY event_at ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS active_count
      FROM event_deltas
    ) counts
  )
  SELECT jsonb_build_object(
    'period_start', v_start_at,
    'period_end_exclusive', v_end_at,
    'lookback_days', p_lookback_days,
    'completed_rentals', (SELECT count(DISTINCT penyewaan_id) FROM in_period),
    'completed_rental_lines', (SELECT count(*) FROM in_period),
    'completed_rental_quantity', (SELECT coalesce(sum(jumlah), 0) FROM in_period),
    'rental_lines_missing_actual_period', (SELECT count(*) FROM matched_lines WHERE actual_pickup_at IS NULL OR actual_return_completed_at IS NULL),
    'assigned_unit_intervals', (SELECT count(*) FROM period_assignments),
    'assignment_coverage_ratio', CASE
      WHEN (SELECT coalesce(sum(jumlah), 0) FROM in_period) = 0 THEN NULL
      ELSE round((
        SELECT count(*)::numeric FROM period_assignments
        WHERE actual_pickup_at >= v_start_at AND actual_pickup_at < v_end_at
      ) / (SELECT sum(jumlah) FROM in_period), 4)
    END,
    'observed_peak_concurrent_assigned_units', (SELECT observed_peak_concurrent_assigned_units FROM peak),
    'demand_scope', 'Completed direct rental lines with actual pickup and completed return timestamps; package-component demand excluded.'
  ) INTO v_rental;

  SELECT jsonb_build_object(
    'completed_sales', count(DISTINCT s.penjualan_id),
    'completed_sales_lines', count(*),
    'quantity_sold', coalesce(sum(d.jumlah), 0),
    'period_start', v_start_at,
    'period_end_exclusive', v_end_at
  ) INTO v_sales
  FROM public.detail_penjualan d
  JOIN public.penjualan s
    ON s.usaha_id = d.usaha_id AND s.penjualan_id = d.penjualan_id
  WHERE d.usaha_id = p_usaha_id
    AND s.status = 'completed'
    AND s.created_at >= v_start_at
    AND s.created_at < v_end_at
    AND d.barang_id = p_barang_id
    AND (p_varian_barang_id IS NULL OR d.varian_barang_id = p_varian_barang_id)
    AND d.is_bonus_rental IS FALSE;

  WITH received_lines AS (
    SELECT
      pp.penerimaan_pembelian_id,
      pp.received_at,
      p.pembelian_id,
      p.tanggal_pembelian,
      p.currency_code,
      p.pemasok_id,
      coalesce(s.nama, 'Pemasok tidak dicatat') AS pemasok_nama,
      d.quantity_received,
      d.unit_cost,
      d.subtotal_cost,
      CASE
        WHEN (pp.received_at AT TIME ZONE v_timezone)::date >= p.tanggal_pembelian
        THEN ((pp.received_at AT TIME ZONE v_timezone)::date - p.tanggal_pembelian)
        ELSE NULL
      END AS lead_days
    FROM public.detail_penerimaan_pembelian d
    JOIN public.penerimaan_pembelian pp
      ON pp.usaha_id = d.usaha_id AND pp.penerimaan_pembelian_id = d.penerimaan_pembelian_id
    JOIN public.pembelian p
      ON p.usaha_id = pp.usaha_id AND p.pembelian_id = pp.pembelian_id
    LEFT JOIN public.pemasok s
      ON s.usaha_id = p.usaha_id AND s.pemasok_id = p.pemasok_id
    WHERE d.usaha_id = p_usaha_id
      AND pp.status = 'completed'
      AND d.barang_id = p_barang_id
      AND (p_varian_barang_id IS NULL OR d.varian_barang_id = p_varian_barang_id)
  ),
  latest_receipts AS (
    SELECT * FROM received_lines
    ORDER BY received_at DESC, penerimaan_pembelian_id DESC
    LIMIT 10
  ),
  supplier_metrics AS (
    SELECT
      pemasok_id,
      pemasok_nama,
      count(DISTINCT penerimaan_pembelian_id)::bigint AS receipt_count,
      count(DISTINCT pembelian_id)::bigint AS purchase_count,
      sum(quantity_received) AS quantity_received,
      currency_code,
      CASE WHEN sum(quantity_received) = 0 THEN NULL ELSE sum(subtotal_cost) / sum(quantity_received) END AS weighted_average_unit_cost,
      max(received_at) AS latest_received_at,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY lead_days) FILTER (WHERE lead_days IS NOT NULL) AS median_lead_days,
      count(*) FILTER (WHERE lead_days IS NOT NULL)::bigint AS lead_time_observations
    FROM received_lines
    GROUP BY pemasok_id, pemasok_nama, currency_code
  )
  SELECT
    coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'received_at', r.received_at,
        'purchase_date', r.tanggal_pembelian,
        'purchase_id', r.pembelian_id,
        'supplier_id', r.pemasok_id,
        'supplier_name', r.pemasok_nama,
        'quantity_received', r.quantity_received,
        'unit_cost', r.unit_cost,
        'currency_code', r.currency_code,
        'lead_days', r.lead_days
      ) ORDER BY r.received_at DESC)
      FROM latest_receipts r
    ), '[]'::jsonb),
    coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'supplier_id', sm.pemasok_id,
        'supplier_name', sm.pemasok_nama,
        'currency_code', sm.currency_code,
        'receipt_count', sm.receipt_count,
        'purchase_count', sm.purchase_count,
        'quantity_received', sm.quantity_received,
        'weighted_average_unit_cost', sm.weighted_average_unit_cost,
        'latest_received_at', sm.latest_received_at,
        'median_lead_days', sm.median_lead_days,
        'lead_time_observations', sm.lead_time_observations
      ) ORDER BY sm.latest_received_at DESC NULLS LAST, sm.pemasok_nama)
      FROM supplier_metrics sm
    ), '[]'::jsonb)
  INTO v_receipts, v_suppliers;

  SELECT count(*) FILTER (WHERE status = 'active'),
         count(*) FILTER (WHERE status = 'active' AND jenis_akun = 'kas' AND fungsi_akun = 'operasional' AND mata_uang = 'IDR'),
         (array_agg(akun_keuangan_id) FILTER (WHERE status = 'active' AND jenis_akun = 'kas' AND fungsi_akun = 'operasional' AND mata_uang = 'IDR'))[1]
  INTO v_active_named_accounts, v_qualified_cash_accounts, v_cash_account_id
  FROM public.akun_keuangan
  WHERE usaha_id = p_usaha_id AND nama_akun = 'Kas Operasional';

  IF v_active_named_accounts = 0 THEN
    v_cash := jsonb_build_object('status', 'MISSING', 'balance', NULL, 'currency_code', 'IDR', 'note', 'Akun aktif bernama tepat Kas Operasional belum tersedia.');
  ELSIF v_active_named_accounts > 1 THEN
    v_cash := jsonb_build_object('status', 'AMBIGUOUS', 'balance', NULL, 'currency_code', 'IDR', 'note', 'Terdapat lebih dari satu akun aktif dengan nama Kas Operasional. Analisis kelayakan kas dihentikan.');
  ELSIF v_qualified_cash_accounts <> 1 THEN
    v_cash := jsonb_build_object('status', 'INVALID_CONFIGURATION', 'balance', NULL, 'currency_code', NULL, 'note', 'Akun Kas Operasional harus bertipe kas, berfungsi operasional, dan menggunakan IDR.');
  ELSE
    v_cash_balance := app_private.finance_account_balance(p_usaha_id, v_cash_account_id);
    v_cash := jsonb_build_object(
      'status', 'VERIFIED',
      'account_id', v_cash_account_id,
      'account_name', 'Kas Operasional',
      'balance', round(v_cash_balance, 2),
      'currency_code', 'IDR',
      'note', 'Saldo satu akun Kas Operasional saja. Belum dikurangi kewajiban yang mengikat atau cadangan minimum.'
    );
  END IF;

  RETURN jsonb_build_object(
    'item', v_item,
    'inventory', v_inventory,
    'rental_demand', v_rental,
    'retail_sales', v_sales,
    'recent_receipts', v_receipts,
    'supplier_comparison', v_suppliers,
    'operational_cash', v_cash,
    'data_quality', jsonb_build_object(
      'historical_utilization_available', false,
      'historical_utilization_note', 'Belum ada metrik unit-time capacity yang tervalidasi. Peak hanya menghitung assignment yang memiliki timestamp pickup dan pengembalian aktual lengkap.',
      'package_component_demand_included', false,
      'package_component_note', 'Permintaan paket tidak dicampur dengan demand langsung sebelum snapshot komponen historis diverifikasi.',
      'booking_pipeline_included', false,
      'booking_pipeline_note', 'Smart Booking adalah permintaan, bukan reservasi stok; pipeline booking belum digabung ke angka rental aktual.',
      'confirmed_inbound_included', false,
      'confirmed_inbound_note', 'Draft pembelian tidak dihitung sebagai stok masuk yang pasti.',
      'operating_cash_obligations_subtracted', false,
      'operating_cash_note', 'Saldo Kas Operasional bukan kas bebas; kewajiban mengikat dan cadangan minimum belum dikurangkan.'
    ),
    'generated_at', now(),
    'timezone', v_timezone
  );
END;
$function$;

REVOKE ALL ON FUNCTION app_private.akasha_assistant_procurement_evidence(uuid,uuid,uuid,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.akasha_assistant_procurement_evidence(uuid,uuid,uuid,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.akasha_assistant_procurement_evidence(
  p_usaha_id uuid,
  p_barang_id uuid,
  p_varian_barang_id uuid DEFAULT NULL,
  p_lookback_days integer DEFAULT 180
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT app_private.akasha_assistant_procurement_evidence($1, $2, $3, $4);
$function$;

REVOKE ALL ON FUNCTION public.akasha_assistant_procurement_evidence(uuid,uuid,uuid,integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.akasha_assistant_procurement_evidence(uuid,uuid,uuid,integer) TO authenticated;
