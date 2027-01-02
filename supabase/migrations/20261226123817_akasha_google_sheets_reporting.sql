-- Extend the existing one-way workbook projection without changing any cron schedule.
-- New datasets are queued in the source transaction and delivered by the existing worker cadence.
ALTER TABLE app_private.spreadsheet_sync_queue
  DROP CONSTRAINT IF EXISTS spreadsheet_sync_queue_dataset_check;

ALTER TABLE app_private.spreadsheet_sync_queue
  ADD CONSTRAINT spreadsheet_sync_queue_dataset_check
  CHECK (dataset = ANY (ARRAY[
    'RENTALS',
    'RENTAL_DETAILS',
    'PAYMENTS',
    'RETAIL_PAYMENTS',
    'FINANCE_LEDGER',
    'FINANCE_ACCOUNTS',
    'FINANCE_ACCOUNT_MOVEMENTS',
    'INVENTORY_UNITS',
    'STOCK_SNAPSHOT',
    'STOCK_MOVEMENTS',
    'SMART_BOOKINGS'
  ]));

CREATE OR REPLACE FUNCTION app_private.enqueue_spreadsheet_sync_deferred()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_row jsonb;
  v_id uuid;
  v_tenant uuid;
  v_allowed_tenant uuid;
  v_operation text;
  v_dataset text := tg_argv[0];
  v_pk text := tg_argv[1];
  v_source_table text := coalesce(nullif(tg_argv[2], ''), tg_table_name);
BEGIN
  IF tg_op = 'DELETE' THEN
    v_row := to_jsonb(old);
    v_operation := 'delete';
  ELSE
    v_row := to_jsonb(new);
    v_operation := 'upsert';
  END IF;

  v_operation := coalesce(nullif(tg_argv[3], ''), v_operation);
  v_id := (v_row ->> v_pk)::uuid;
  v_tenant := (v_row ->> 'usaha_id')::uuid;

  IF v_id IS NULL OR v_tenant IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT c.usaha_id
    INTO v_allowed_tenant
  FROM app_private.spreadsheet_integration_config c
  WHERE c.integration_key = 'akasha_google_sheets'
    AND c.enabled = true;

  IF v_allowed_tenant IS NULL OR v_tenant IS DISTINCT FROM v_allowed_tenant THEN
    RETURN NULL;
  END IF;

  INSERT INTO app_private.spreadsheet_sync_queue
    (usaha_id, dataset, source_table, source_id, operation, source_version, status, next_attempt_at)
  VALUES
    (v_tenant, v_dataset, v_source_table, v_id, v_operation, clock_timestamp(), 'pending', now())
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

REVOKE ALL ON FUNCTION app_private.enqueue_spreadsheet_sync_deferred() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sheets_retail_payments_deferred ON public.penjualan_pembayaran;
CREATE TRIGGER trg_sheets_retail_payments_deferred
AFTER INSERT OR UPDATE OR DELETE ON public.penjualan_pembayaran
FOR EACH ROW EXECUTE FUNCTION app_private.enqueue_spreadsheet_sync_deferred(
  'RETAIL_PAYMENTS',
  'penjualan_pembayaran_id'
);

DROP TRIGGER IF EXISTS trg_sheets_finance_accounts_deferred ON public.akun_keuangan;
CREATE TRIGGER trg_sheets_finance_accounts_deferred
AFTER INSERT OR UPDATE OR DELETE ON public.akun_keuangan
FOR EACH ROW EXECUTE FUNCTION app_private.enqueue_spreadsheet_sync_deferred(
  'FINANCE_ACCOUNTS',
  'akun_keuangan_id',
  'akun_keuangan'
);

DROP TRIGGER IF EXISTS trg_sheets_finance_accounts_opening_balance_deferred ON public.saldo_awal_akun_keuangan;
CREATE TRIGGER trg_sheets_finance_accounts_opening_balance_deferred
AFTER INSERT OR UPDATE OR DELETE ON public.saldo_awal_akun_keuangan
FOR EACH ROW EXECUTE FUNCTION app_private.enqueue_spreadsheet_sync_deferred(
  'FINANCE_ACCOUNTS',
  'akun_keuangan_id',
  'akun_keuangan',
  'upsert'
);

DROP TRIGGER IF EXISTS trg_sheets_finance_account_movements_deferred ON public.pergerakan_akun_keuangan;
CREATE TRIGGER trg_sheets_finance_account_movements_deferred
AFTER INSERT OR UPDATE OR DELETE ON public.pergerakan_akun_keuangan
FOR EACH ROW EXECUTE FUNCTION app_private.enqueue_spreadsheet_sync_deferred(
  'FINANCE_ACCOUNT_MOVEMENTS',
  'pergerakan_akun_keuangan_id'
);

DROP TRIGGER IF EXISTS trg_sheets_finance_accounts_from_movements_deferred ON public.pergerakan_akun_keuangan;
CREATE TRIGGER trg_sheets_finance_accounts_from_movements_deferred
AFTER INSERT OR UPDATE OR DELETE ON public.pergerakan_akun_keuangan
FOR EACH ROW EXECUTE FUNCTION app_private.enqueue_spreadsheet_sync_deferred(
  'FINANCE_ACCOUNTS',
  'akun_keuangan_id',
  'akun_keuangan',
  'upsert'
);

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
    'RETAIL_PAYMENTS',
    'FINANCE_LEDGER',
    'FINANCE_ACCOUNTS',
    'FINANCE_ACCOUNT_MOVEMENTS',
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
    SELECT v_tenant AS usaha_id, 'RENTALS'::text AS dataset, 'penyewaan'::text AS source_table, r.penyewaan_id AS source_id
    FROM public.penyewaan r WHERE r.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'RENTAL_DETAILS', 'detail_penyewaan', d.detail_penyewaan_id
    FROM public.detail_penyewaan d WHERE d.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'PAYMENTS', 'pembayaran', p.pembayaran_id
    FROM public.pembayaran p WHERE p.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'RETAIL_PAYMENTS', 'penjualan_pembayaran', p.penjualan_pembayaran_id
    FROM public.penjualan_pembayaran p WHERE p.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'FINANCE_LEDGER', 'transaksi_keuangan', t.transaksi_keuangan_id
    FROM public.transaksi_keuangan t WHERE t.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'FINANCE_ACCOUNTS', 'akun_keuangan', a.akun_keuangan_id
    FROM public.akun_keuangan a WHERE a.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'FINANCE_ACCOUNTS', 'akun_keuangan', s.akun_keuangan_id
    FROM public.saldo_awal_akun_keuangan s WHERE s.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'FINANCE_ACCOUNTS', 'akun_keuangan', m.akun_keuangan_id
    FROM public.pergerakan_akun_keuangan m WHERE m.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'FINANCE_ACCOUNT_MOVEMENTS', 'pergerakan_akun_keuangan', m.pergerakan_akun_keuangan_id
    FROM public.pergerakan_akun_keuangan m WHERE m.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'INVENTORY_UNITS', 'unit_barang', u.unit_barang_id
    FROM public.unit_barang u WHERE u.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'STOCK_SNAPSHOT', 'stok_barang', s.stok_barang_id
    FROM public.stok_barang s WHERE s.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'STOCK_MOVEMENTS', 'pergerakan_stok', m.pergerakan_stok_id
    FROM public.pergerakan_stok m WHERE m.usaha_id = v_tenant
    UNION ALL
    SELECT v_tenant, 'SMART_BOOKINGS', 'akasha_smart_booking', b.smart_booking_id
    FROM app_private.akasha_smart_booking b WHERE b.usaha_id = v_tenant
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

CREATE OR REPLACE FUNCTION public.google_sheets_worker_status_snapshot()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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
    SELECT 'RETAIL_PAYMENTS', 4, count(*)::integer FROM public.penjualan_pembayaran WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'FINANCE_LEDGER', 5, count(*)::integer FROM public.transaksi_keuangan WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'FINANCE_ACCOUNTS', 6, count(*)::integer FROM public.akun_keuangan WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'FINANCE_ACCOUNT_MOVEMENTS', 7, count(*)::integer FROM public.pergerakan_akun_keuangan WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'INVENTORY_UNITS', 8, count(*)::integer FROM public.unit_barang WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'STOCK_SNAPSHOT', 9, count(*)::integer FROM public.stok_barang WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'STOCK_MOVEMENTS', 10, count(*)::integer FROM public.pergerakan_stok WHERE usaha_id = v_tenant
    UNION ALL
    SELECT 'SMART_BOOKINGS', 11, count(*)::integer FROM app_private.akasha_smart_booking WHERE usaha_id = v_tenant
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

REVOKE ALL ON FUNCTION public.google_sheets_worker_status_snapshot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.google_sheets_worker_status_snapshot() TO service_role;

-- Refresh the expanded stock projection once; later changes use the same lightweight deferred queue.
INSERT INTO app_private.spreadsheet_sync_queue
  (usaha_id, dataset, source_table, source_id, operation, source_version, status, next_attempt_at)
SELECT s.usaha_id, 'STOCK_SNAPSHOT', 'stok_barang', s.stok_barang_id, 'upsert', clock_timestamp(), 'pending', now()
FROM public.stok_barang s
JOIN public.usaha u ON u.usaha_id = s.usaha_id
WHERE u.slug = 'akasha-outdoor'
ON CONFLICT (usaha_id, dataset, source_table, source_id)
  WHERE status = 'pending'
DO UPDATE SET
  operation = 'upsert',
  source_version = excluded.source_version,
  next_attempt_at = now(),
  last_error = NULL,
  updated_at = now();

-- Seed newly added datasets without touching any existing scheduler or cron job.
SELECT app_private.seed_spreadsheet_initial_sync();
