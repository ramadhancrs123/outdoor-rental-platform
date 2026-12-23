-- Add an operational Smart Booking report to the Akasha Google Sheets Data Hub.
-- Reservation data remains sourced from the private Smart Booking domain tables.
-- This dataset is batched by the existing 15-minute Sheets worker; its triggers do
-- not issue an immediate Edge Function request.

ALTER TABLE app_private.spreadsheet_sync_queue
  DROP CONSTRAINT spreadsheet_sync_queue_dataset_check;

ALTER TABLE app_private.spreadsheet_sync_queue
  ADD CONSTRAINT spreadsheet_sync_queue_dataset_check
  CHECK (dataset = ANY (ARRAY[
    'RENTALS',
    'RENTAL_DETAILS',
    'PAYMENTS',
    'FINANCE_LEDGER',
    'INVENTORY_UNITS',
    'STOCK_SNAPSHOT',
    'STOCK_MOVEMENTS',
    'SMART_BOOKINGS'
  ]::text[]));

CREATE OR REPLACE FUNCTION app_private.allocate_spreadsheet_sync_row(
  p_usaha_id uuid,
  p_dataset text,
  p_source_table text,
  p_source_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_sheet text;
  v_row integer;
BEGIN
  IF p_dataset NOT IN (
    'RENTALS',
    'RENTAL_DETAILS',
    'PAYMENTS',
    'FINANCE_LEDGER',
    'INVENTORY_UNITS',
    'STOCK_SNAPSHOT',
    'STOCK_MOVEMENTS',
    'SMART_BOOKINGS'
  ) THEN
    RAISE EXCEPTION 'Unsupported spreadsheet dataset';
  END IF;

  v_sheet := p_dataset;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('spreadsheet-row:' || v_sheet, 0)
  );

  SELECT r.sheet_row
  INTO v_row
  FROM app_private.spreadsheet_row_registry r
  WHERE r.usaha_id = p_usaha_id
    AND r.dataset = p_dataset
    AND r.source_table = p_source_table
    AND r.source_id = p_source_id;

  IF v_row IS NOT NULL THEN
    RETURN v_row;
  END IF;

  SELECT coalesce(max(r.sheet_row), 1) + 1
  INTO v_row
  FROM app_private.spreadsheet_row_registry r
  WHERE r.sheet_title = v_sheet;

  INSERT INTO app_private.spreadsheet_row_registry
    (usaha_id, dataset, source_table, source_id, sheet_title, sheet_row)
  VALUES
    (p_usaha_id, p_dataset, p_source_table, p_source_id, v_sheet, v_row)
  ON CONFLICT (usaha_id, dataset, source_table, source_id) DO NOTHING;

  SELECT r.sheet_row
  INTO v_row
  FROM app_private.spreadsheet_row_registry r
  WHERE r.usaha_id = p_usaha_id
    AND r.dataset = p_dataset
    AND r.source_table = p_source_table
    AND r.source_id = p_source_id;

  RETURN v_row;
END;
$function$;

-- One source key per Smart Booking, including changes to its lines, change
-- requests, archive state, and conversion record. No immediate dispatch here:
-- the existing scheduled worker batches these report updates.
CREATE OR REPLACE FUNCTION app_private.enqueue_smart_booking_sheet_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_row jsonb;
  v_booking_id uuid;
  v_tenant_id uuid;
  v_allowed_tenant uuid;
  v_operation text := 'upsert';
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_row := to_jsonb(OLD);
  ELSE
    v_row := to_jsonb(NEW);
  END IF;

  v_booking_id := nullif(v_row ->> 'smart_booking_id', '')::uuid;
  v_tenant_id := nullif(v_row ->> 'usaha_id', '')::uuid;

  IF v_booking_id IS NULL OR v_tenant_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT c.usaha_id
  INTO v_allowed_tenant
  FROM app_private.spreadsheet_integration_config c
  WHERE c.integration_key = 'akasha_google_sheets'
    AND c.enabled = true;

  IF v_allowed_tenant IS NULL OR v_tenant_id IS DISTINCT FROM v_allowed_tenant THEN
    RETURN NULL;
  END IF;

  IF TG_TABLE_NAME = 'akasha_smart_booking' AND TG_OP = 'DELETE' THEN
    v_operation := 'delete';
  END IF;

  INSERT INTO app_private.spreadsheet_sync_queue
    (
      usaha_id,
      dataset,
      source_table,
      source_id,
      operation,
      source_version,
      status,
      next_attempt_at
    )
  VALUES
    (
      v_tenant_id,
      'SMART_BOOKINGS',
      'akasha_smart_booking',
      v_booking_id,
      v_operation,
      clock_timestamp(),
      'pending',
      now()
    )
  ON CONFLICT (usaha_id, dataset, source_table, source_id)
    WHERE status = 'pending'
  DO UPDATE SET
    operation = excluded.operation,
    source_version = excluded.source_version,
    next_attempt_at = now(),
    last_error = NULL,
    updated_at = now();

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.enqueue_smart_booking_sheet_sync()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sheets_smart_bookings
  ON app_private.akasha_smart_booking;
CREATE TRIGGER trg_sheets_smart_bookings
AFTER INSERT OR UPDATE OR DELETE
ON app_private.akasha_smart_booking
FOR EACH ROW
EXECUTE FUNCTION app_private.enqueue_smart_booking_sheet_sync();

DROP TRIGGER IF EXISTS trg_sheets_smart_booking_lines
  ON app_private.akasha_smart_booking_line;
CREATE TRIGGER trg_sheets_smart_booking_lines
AFTER INSERT OR UPDATE OR DELETE
ON app_private.akasha_smart_booking_line
FOR EACH ROW
EXECUTE FUNCTION app_private.enqueue_smart_booking_sheet_sync();

DROP TRIGGER IF EXISTS trg_sheets_smart_booking_changes
  ON app_private.akasha_smart_booking_change_request;
CREATE TRIGGER trg_sheets_smart_booking_changes
AFTER INSERT OR UPDATE OR DELETE
ON app_private.akasha_smart_booking_change_request
FOR EACH ROW
EXECUTE FUNCTION app_private.enqueue_smart_booking_sheet_sync();

DROP TRIGGER IF EXISTS trg_sheets_smart_booking_archive
  ON app_private.akasha_smart_booking_archive;
CREATE TRIGGER trg_sheets_smart_booking_archive
AFTER INSERT OR UPDATE OR DELETE
ON app_private.akasha_smart_booking_archive
FOR EACH ROW
EXECUTE FUNCTION app_private.enqueue_smart_booking_sheet_sync();

DROP TRIGGER IF EXISTS trg_sheets_smart_booking_conversion
  ON app_private.akasha_smart_booking_conversion;
CREATE TRIGGER trg_sheets_smart_booking_conversion
AFTER INSERT OR UPDATE OR DELETE
ON app_private.akasha_smart_booking_conversion
FOR EACH ROW
EXECUTE FUNCTION app_private.enqueue_smart_booking_sheet_sync();

-- Read-only, service-role-only projection. Snapshot item labels are retained
-- from the booking lines; conversion references are joined for traceability.
GRANT USAGE ON SCHEMA app_private TO service_role;
GRANT SELECT ON
  app_private.akasha_smart_booking,
  app_private.akasha_smart_booking_line,
  app_private.akasha_smart_booking_change_request,
  app_private.akasha_smart_booking_archive,
  app_private.akasha_smart_booking_conversion
TO service_role;

CREATE OR REPLACE VIEW public.v_google_sheets_smart_booking
WITH (security_invoker = true)
AS
WITH line_rollup AS (
  SELECT
    l.usaha_id,
    l.smart_booking_id,
    count(*)::integer AS line_count,
    string_agg(
      concat(
        CASE l.line_kind
          WHEN 'rental' THEN 'Sewa'
          WHEN 'sale' THEN 'Beli'
          ELSE initcap(replace(l.line_kind, '_', ' '))
        END,
        ': ',
        l.item_name_snapshot,
        CASE
          WHEN nullif(btrim(l.variant_label_snapshot), '') IS NOT NULL
            AND l.variant_label_snapshot <> l.item_name_snapshot
          THEN ' / ' || l.variant_label_snapshot
          ELSE ''
        END,
        ' × ',
        trim_scale(l.quantity)::text
      ),
      ' • '
      ORDER BY l.line_position
    ) AS line_summary
  FROM app_private.akasha_smart_booking_line l
  GROUP BY l.usaha_id, l.smart_booking_id
),
change_rollup AS (
  SELECT
    c.usaha_id,
    c.smart_booking_id,
    count(*) FILTER (WHERE c.request_status = 'pending')::integer
      AS pending_change_count
  FROM app_private.akasha_smart_booking_change_request c
  GROUP BY c.usaha_id, c.smart_booking_id
)
SELECT
  b.smart_booking_id,
  b.usaha_id,
  b.reference_code,
  b.workflow_status,
  b.customer_name,
  b.customer_phone,
  b.requested_pickup_date,
  b.requested_return_date,
  coalesce(l.line_summary, '') AS line_summary,
  coalesce(l.line_count, 0)::integer AS line_count,
  b.quote_total,
  b.currency_code,
  b.dp_amount,
  r.nomor_reservasi AS reservation_number,
  p.nomor_penyewaan AS rental_number,
  coalesce(c.pending_change_count, 0)::integer AS pending_change_count,
  EXISTS (
    SELECT 1
    FROM app_private.akasha_smart_booking_archive a
    WHERE a.usaha_id = b.usaha_id
      AND a.smart_booking_id = b.smart_booking_id
  ) AS is_archived,
  b.revision,
  b.created_at,
  b.updated_at,
  conv.created_at AS converted_at
FROM app_private.akasha_smart_booking b
LEFT JOIN line_rollup l
  ON l.usaha_id = b.usaha_id
 AND l.smart_booking_id = b.smart_booking_id
LEFT JOIN change_rollup c
  ON c.usaha_id = b.usaha_id
 AND c.smart_booking_id = b.smart_booking_id
LEFT JOIN public.reservasi r
  ON r.usaha_id = b.usaha_id
 AND r.reservasi_id = b.reservasi_id
LEFT JOIN app_private.akasha_smart_booking_conversion conv
  ON conv.usaha_id = b.usaha_id
 AND conv.smart_booking_id = b.smart_booking_id
LEFT JOIN public.penyewaan p
  ON p.usaha_id = conv.usaha_id
 AND p.penyewaan_id = conv.penyewaan_id;

REVOKE ALL ON public.v_google_sheets_smart_booking FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_google_sheets_smart_booking TO service_role;

CREATE OR REPLACE FUNCTION app_private.seed_spreadsheet_initial_sync()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_tenant uuid;
  v_inserted integer;
BEGIN
  SELECT u.usaha_id INTO v_tenant
  FROM public.usaha u
  WHERE u.slug = 'akasha-outdoor'
  LIMIT 1;

  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Akasha Outdoor tenant was not found';
  END IF;

  WITH source_rows AS (
    SELECT v_tenant AS usaha_id, 'RENTALS'::text AS dataset, 'penyewaan'::text AS source_table, r.penyewaan_id AS source_id FROM public.penyewaan r WHERE r.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'RENTAL_DETAILS', 'detail_penyewaan', d.detail_penyewaan_id FROM public.detail_penyewaan d WHERE d.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'PAYMENTS', 'pembayaran', p.pembayaran_id FROM public.pembayaran p WHERE p.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'FINANCE_LEDGER', 'transaksi_keuangan', t.transaksi_keuangan_id FROM public.transaksi_keuangan t WHERE t.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'INVENTORY_UNITS', 'unit_barang', u.unit_barang_id FROM public.unit_barang u WHERE u.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'STOCK_SNAPSHOT', 'stok_barang', s.stok_barang_id FROM public.stok_barang s WHERE s.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'STOCK_MOVEMENTS', 'pergerakan_stok', m.pergerakan_stok_id FROM public.pergerakan_stok m WHERE m.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'SMART_BOOKINGS', 'akasha_smart_booking', b.smart_booking_id FROM app_private.akasha_smart_booking b WHERE b.usaha_id = v_tenant
  )
  INSERT INTO app_private.spreadsheet_sync_queue
    (usaha_id, dataset, source_table, source_id, operation, source_version, status, next_attempt_at)
  SELECT s.usaha_id, s.dataset, s.source_table, s.source_id, 'upsert', clock_timestamp(), 'pending', now()
  FROM source_rows s
  WHERE NOT EXISTS (
    SELECT 1
    FROM app_private.spreadsheet_sync_queue q
    WHERE q.usaha_id = s.usaha_id
      AND q.dataset = s.dataset
      AND q.source_table = s.source_table
      AND q.source_id = s.source_id
  )
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.seed_spreadsheet_sync(p_force boolean DEFAULT false)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_tenant uuid;
  v_inserted integer;
BEGIN
  SELECT u.usaha_id INTO v_tenant
  FROM public.usaha u
  WHERE u.slug = 'akasha-outdoor'
  LIMIT 1;

  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Akasha Outdoor tenant was not found';
  END IF;

  IF p_force AND EXISTS (
    SELECT 1
    FROM app_private.spreadsheet_sync_queue
    WHERE status IN ('pending', 'processing', 'failed')
  ) THEN
    RAISE EXCEPTION 'Cannot start reconciliation while queue has pending deliveries';
  END IF;

  WITH source_rows AS (
    SELECT v_tenant AS usaha_id, 'RENTALS'::text AS dataset, 'penyewaan'::text AS source_table, r.penyewaan_id AS source_id FROM public.penyewaan r WHERE r.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'RENTAL_DETAILS', 'detail_penyewaan', d.detail_penyewaan_id FROM public.detail_penyewaan d WHERE d.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'PAYMENTS', 'pembayaran', p.pembayaran_id FROM public.pembayaran p WHERE p.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'FINANCE_LEDGER', 'transaksi_keuangan', t.transaksi_keuangan_id FROM public.transaksi_keuangan t WHERE t.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'INVENTORY_UNITS', 'unit_barang', u.unit_barang_id FROM public.unit_barang u WHERE u.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'STOCK_SNAPSHOT', 'stok_barang', s.stok_barang_id FROM public.stok_barang s WHERE s.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'STOCK_MOVEMENTS', 'pergerakan_stok', m.pergerakan_stok_id FROM public.pergerakan_stok m WHERE m.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'SMART_BOOKINGS', 'akasha_smart_booking', b.smart_booking_id FROM app_private.akasha_smart_booking b WHERE b.usaha_id = v_tenant
  )
  INSERT INTO app_private.spreadsheet_sync_queue
    (usaha_id, dataset, source_table, source_id, operation, source_version, status, next_attempt_at)
  SELECT s.usaha_id, s.dataset, s.source_table, s.source_id, 'upsert', clock_timestamp(), 'pending', now()
  FROM source_rows s
  WHERE p_force OR NOT EXISTS (
    SELECT 1
    FROM app_private.spreadsheet_sync_queue q
    WHERE q.usaha_id = s.usaha_id
      AND q.dataset = s.dataset
      AND q.source_table = s.source_table
      AND q.source_id = s.source_id
  )
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$function$;

CREATE OR REPLACE FUNCTION public.google_sheets_worker_status_snapshot()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_tenant uuid;
  v_result jsonb;
BEGIN
  SELECT c.usaha_id INTO v_tenant
  FROM app_private.spreadsheet_integration_config c
  WHERE c.integration_key = 'akasha_google_sheets'
    AND c.enabled = true;

  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Google Sheets integration is disabled or not configured';
  END IF;

  WITH source_counts(dataset, sort_order, row_count) AS (
    SELECT 'RENTALS', 1, count(*)::integer FROM public.penyewaan WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'RENTAL_DETAILS', 2, count(*)::integer FROM public.detail_penyewaan WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'PAYMENTS', 3, count(*)::integer FROM public.pembayaran WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'FINANCE_LEDGER', 4, count(*)::integer FROM public.transaksi_keuangan WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'INVENTORY_UNITS', 5, count(*)::integer FROM public.unit_barang WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'STOCK_SNAPSHOT', 6, count(*)::integer FROM public.stok_barang WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'STOCK_MOVEMENTS', 7, count(*)::integer FROM public.pergerakan_stok WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'SMART_BOOKINGS', 8, count(*)::integer FROM app_private.akasha_smart_booking WHERE usaha_id = v_tenant
  ),
  queue_counts AS (
    SELECT
      q.dataset,
      max(q.delivered_at) FILTER (WHERE q.status = 'delivered') AS last_synced_at,
      count(*) FILTER (WHERE q.status = 'pending')::integer AS pending_count,
      count(*) FILTER (WHERE q.status = 'processing')::integer AS processing_count,
      count(*) FILTER (WHERE q.status = 'failed')::integer AS failed_count
    FROM app_private.spreadsheet_sync_queue q
    WHERE q.usaha_id = v_tenant
    GROUP BY q.dataset
  )
  SELECT jsonb_build_object(
    'tenant_id', v_tenant,
    'generated_at', now(),
    'datasets', coalesce(jsonb_agg(jsonb_build_object(
      'dataset', s.dataset,
      'row_count', s.row_count,
      'last_synced_at', q.last_synced_at,
      'pending_count', coalesce(q.pending_count, 0),
      'processing_count', coalesce(q.processing_count, 0),
      'failed_count', coalesce(q.failed_count, 0),
      'status', CASE
        WHEN coalesce(q.failed_count, 0) > 0 THEN 'Error'
        WHEN coalesce(q.pending_count, 0) + coalesce(q.processing_count, 0) > 0 THEN 'Tertunda'
        ELSE 'Berhasil'
      END
    ) ORDER BY s.sort_order), '[]'::jsonb)
  ) INTO v_result
  FROM source_counts s
  LEFT JOIN queue_counts q ON q.dataset = s.dataset;

  RETURN v_result;
END;
$function$;

-- Seed only the new dataset. The other seven datasets are not re-enqueued.
INSERT INTO app_private.spreadsheet_sync_queue
  (
    usaha_id,
    dataset,
    source_table,
    source_id,
    operation,
    source_version,
    status,
    next_attempt_at
  )
SELECT
  b.usaha_id,
  'SMART_BOOKINGS',
  'akasha_smart_booking',
  b.smart_booking_id,
  'upsert',
  clock_timestamp(),
  'pending',
  now()
FROM app_private.akasha_smart_booking b
JOIN app_private.spreadsheet_integration_config c
  ON c.integration_key = 'akasha_google_sheets'
 AND c.enabled = true
 AND c.usaha_id = b.usaha_id
WHERE b.usaha_id = c.usaha_id
ON CONFLICT DO NOTHING;

COMMENT ON VIEW public.v_google_sheets_smart_booking IS
  'Service-role-only read projection for the AKASHA SMART BOOKING Google Sheets report.';

COMMENT ON FUNCTION app_private.enqueue_smart_booking_sheet_sync() IS
  'Queues one Smart Booking report row per booking; deliberately leaves dispatch to the scheduled Sheets worker to avoid per-transaction Edge Function invocations.';
