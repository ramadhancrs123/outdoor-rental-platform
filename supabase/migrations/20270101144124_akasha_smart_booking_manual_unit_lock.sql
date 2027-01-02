-- Manual physical-unit locking for AKASHA SMART BOOKING.
-- Internal state remains simple at the product level: not_locked / locked.
ALTER TABLE app_private.akasha_smart_booking
  ADD COLUMN IF NOT EXISTS stock_lock_status text NOT NULL DEFAULT 'not_locked';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'app_private.akasha_smart_booking'::regclass
      AND conname = 'akasha_smart_booking_stock_lock_status_check'
  ) THEN
    ALTER TABLE app_private.akasha_smart_booking
      ADD CONSTRAINT akasha_smart_booking_stock_lock_status_check
      CHECK (stock_lock_status IN ('not_locked', 'locked'));
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS app_private.akasha_smart_booking_unit_lock (
  smart_booking_unit_lock_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usaha_id uuid NOT NULL REFERENCES public.usaha(usaha_id) ON DELETE RESTRICT,
  smart_booking_id uuid NOT NULL REFERENCES app_private.akasha_smart_booking(smart_booking_id) ON DELETE RESTRICT,
  smart_booking_line_id uuid NOT NULL,
  komponen_paket_id uuid NULL,
  unit_barang_id uuid NOT NULL,
  locked_by_admin_id uuid NOT NULL REFERENCES public.akun_admin(akun_admin_id) ON DELETE RESTRICT,
  locked_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz NULL,
  release_reason text NULL,
  converted_to_penyewaan_id uuid NULL REFERENCES public.penyewaan(penyewaan_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT akasha_smart_booking_unit_lock_tenant_unit_fk
    FOREIGN KEY (usaha_id, unit_barang_id)
    REFERENCES public.unit_barang(usaha_id, unit_barang_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS akasha_smart_booking_unit_lock_active_unit_uidx
  ON app_private.akasha_smart_booking_unit_lock (usaha_id, unit_barang_id)
  WHERE released_at IS NULL;

CREATE INDEX IF NOT EXISTS akasha_smart_booking_unit_lock_booking_idx
  ON app_private.akasha_smart_booking_unit_lock (usaha_id, smart_booking_id, released_at);

ALTER TABLE app_private.akasha_smart_booking_unit_lock ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_private.akasha_smart_booking_unit_lock FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS app_private.akasha_smart_booking_pickup_reminder_log (
  reminder_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usaha_id uuid NOT NULL REFERENCES public.usaha(usaha_id) ON DELETE RESTRICT,
  smart_booking_id uuid NOT NULL REFERENCES app_private.akasha_smart_booking(smart_booking_id) ON DELETE RESTRICT,
  pickup_date date NOT NULL,
  reminder_days integer NOT NULL CHECK (reminder_days IN (3, 2, 1)),
  queued_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT akasha_smart_booking_pickup_reminder_once
    UNIQUE (usaha_id, smart_booking_id, pickup_date, reminder_days)
);

ALTER TABLE app_private.akasha_smart_booking_pickup_reminder_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_private.akasha_smart_booking_pickup_reminder_log FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.admin_get_akasha_smart_booking_lock_requirements(
  p_smart_booking_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_booking app_private.akasha_smart_booking%ROWTYPE;
  v_result jsonb;
BEGIN
  SELECT * INTO v_booking
  FROM app_private.akasha_smart_booking b
  WHERE b.smart_booking_id = p_smart_booking_id
    AND NOT EXISTS (
      SELECT 1
      FROM app_private.akasha_smart_booking_archive a
      WHERE a.usaha_id = b.usaha_id
        AND a.smart_booking_id = b.smart_booking_id
    );

  IF NOT FOUND OR auth.uid() IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: booking tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  PERFORM app_private.require_usaha_permission(v_booking.usaha_id, 'reservation.amend');

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'line_id', r.line_id,
        'component_id', r.component_id,
        'barang_id', r.barang_id,
        'varian_barang_id', r.varian_barang_id,
        'item_name', r.item_name,
        'variant_name', r.variant_name,
        'required_quantity', r.required_quantity,
        'inventory_mode', r.inventory_mode
      )
      ORDER BY r.item_name, r.variant_name NULLS FIRST, r.component_id NULLS FIRST
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM (
    SELECT
      l.smart_booking_line_id AS line_id,
      NULL::uuid AS component_id,
      coalesce(l.barang_id, vb.barang_id) AS barang_id,
      l.varian_barang_id,
      l.item_name_snapshot AS item_name,
      coalesce(vb.nama, l.variant_label_snapshot) AS variant_name,
      l.quantity AS required_quantity,
      b.inventory_mode
    FROM app_private.akasha_smart_booking_line l
    LEFT JOIN public.varian_barang vb
      ON vb.usaha_id = l.usaha_id
     AND vb.varian_barang_id = l.varian_barang_id
    JOIN public.barang b
      ON b.usaha_id = l.usaha_id
     AND b.barang_id = coalesce(l.barang_id, vb.barang_id)
    WHERE l.usaha_id = v_booking.usaha_id
      AND l.smart_booking_id = p_smart_booking_id
      AND l.line_kind = 'rental'
      AND l.paket_sewa_id IS NULL

    UNION ALL

    SELECT
      l.smart_booking_line_id AS line_id,
      cp.komponen_paket_id AS component_id,
      coalesce(cp.barang_id, cvb.barang_id) AS barang_id,
      cp.varian_barang_id,
      coalesce(cb.nama, 'Komponen paket') AS item_name,
      cvb.nama AS variant_name,
      l.quantity * cp.jumlah AS required_quantity,
      cb.inventory_mode
    FROM app_private.akasha_smart_booking_line l
    JOIN public.komponen_paket cp
      ON cp.usaha_id = l.usaha_id
     AND cp.paket_sewa_id = l.paket_sewa_id
    LEFT JOIN public.varian_barang cvb
      ON cvb.usaha_id = cp.usaha_id
     AND cvb.varian_barang_id = cp.varian_barang_id
    JOIN public.barang cb
      ON cb.usaha_id = cp.usaha_id
     AND cb.barang_id = coalesce(cp.barang_id, cvb.barang_id)
    WHERE l.usaha_id = v_booking.usaha_id
      AND l.smart_booking_id = p_smart_booking_id
      AND l.line_kind = 'rental'
      AND l.paket_sewa_id IS NOT NULL
  ) r;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.admin_lock_akasha_smart_booking_units(
  p_smart_booking_id uuid,
  p_expected_revision integer,
  p_units jsonb,
  p_idempotency_key text,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_booking app_private.akasha_smart_booking%ROWTYPE;
  v_admin_id uuid;
  v_requirements jsonb;
  v_requirement jsonb;
  v_assignment jsonb;
  v_line_id uuid;
  v_component_id uuid;
  v_barang_id uuid;
  v_variant_id uuid;
  v_required numeric;
  v_count integer;
  v_available integer;
  v_reserved numeric;
  v_start_at timestamptz;
  v_end_at timestamptz;
  v_pickup_date date;
  v_return_date date;
  v_unit public.unit_barang%ROWTYPE;
  v_actor uuid := auth.uid();
  v_key text := btrim(coalesce(p_idempotency_key, ''));
  v_request_hash text;
  v_idem_id uuid;
  v_existing_hash text;
  v_existing_response jsonb;
  v_response jsonb;
  v_revision integer;
  v_line_count integer;
  v_assignment_count integer;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'AUTHORIZATION_ERROR: sesi admin tidak ditemukan'
      USING ERRCODE = '42501';
  END IF;
  IF p_smart_booking_id IS NULL
     OR p_expected_revision IS NULL
     OR p_request_id IS NULL
     OR length(v_key) < 8 OR length(v_key) > 100
     OR p_units IS NULL OR jsonb_typeof(p_units) <> 'array' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: booking, unit, revisi, dan identitas permintaan wajib valid'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_booking
  FROM app_private.akasha_smart_booking b
  WHERE b.smart_booking_id = p_smart_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: booking tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  v_admin_id := app_private.require_usaha_permission(v_booking.usaha_id, 'reservation.amend');

  v_request_hash := encode(
    extensions.digest(
      convert_to(jsonb_build_object(
        'smart_booking_id', p_smart_booking_id,
        'expected_revision', p_expected_revision,
        'units', p_units,
        'actor', v_actor
      )::text, 'UTF8'),
      'sha256'
    ),
    'hex'
  );

  INSERT INTO public.idempotency_key (
    usaha_id, actor_auth_user_id, key, command_name, request_hash
  )
  VALUES (
    v_booking.usaha_id, v_actor, v_key,
    'admin_lock_akasha_smart_booking_units', v_request_hash
  )
  ON CONFLICT (usaha_id, actor_auth_user_id, command_name, key)
  DO NOTHING
  RETURNING idempotency_key_id INTO v_idem_id;

  IF v_idem_id IS NULL THEN
    SELECT ik.request_hash, ik.response_body
      INTO v_existing_hash, v_existing_response
    FROM public.idempotency_key ik
    WHERE ik.usaha_id = v_booking.usaha_id
      AND ik.actor_auth_user_id = v_actor
      AND ik.command_name = 'admin_lock_akasha_smart_booking_units'
      AND ik.key = v_key;

    IF v_existing_hash IS DISTINCT FROM v_request_hash THEN
      RAISE EXCEPTION 'BUSINESS_CONFLICT: kunci permintaan sudah digunakan untuk pilihan unit berbeda'
        USING ERRCODE = '23505';
    END IF;
    IF v_existing_response IS NOT NULL THEN
      RETURN v_existing_response;
    END IF;
    RAISE EXCEPTION 'UNKNOWN_OUTCOME: proses penguncian unit sedang dipastikan'
      USING ERRCODE = '40001';
  END IF;

  IF p_expected_revision IS DISTINCT FROM v_booking.revision THEN
    RAISE EXCEPTION 'STALE_REVISION: booking berubah. Muat ulang sebelum mengunci barang.'
      USING ERRCODE = '40001';
  END IF;
  IF v_booking.workflow_status <> 'ready_for_checkout' THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: konfirmasi booking harus selesai sebelum unit dikunci'
      USING ERRCODE = '23514';
  END IF;
  IF coalesce(v_booking.dp_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: unit hanya dapat dikunci setelah DP diterima'
      USING ERRCODE = '23514';
  END IF;
  IF v_booking.stock_lock_status = 'locked' THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: unit booking ini sudah dikunci'
      USING ERRCODE = '23514';
  END IF;
  IF p_units = '[]'::jsonb THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: pilih unit fisik yang akan dikunci'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_booking.usaha_id::text, 0));

  v_requirements := app_private.admin_get_akasha_smart_booking_lock_requirements(p_smart_booking_id);
  IF jsonb_array_length(v_requirements) = 0 THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: booking ini tidak memiliki barang rental dengan unit fisik'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM app_private.akasha_smart_booking_line l
    WHERE l.usaha_id = v_booking.usaha_id
      AND l.smart_booking_id = p_smart_booking_id
      AND l.line_kind = 'rental'
      AND l.paket_sewa_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.komponen_paket cp
        WHERE cp.usaha_id = l.usaha_id
          AND cp.paket_sewa_id = l.paket_sewa_id
      )
  ) THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: salah satu paket belum memiliki komponen barang'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_requirements) r(value)
    WHERE coalesce(r.value->>'inventory_mode', '') <> 'serialized'
       OR coalesce(r.value->>'required_quantity', '') !~ '^[0-9]+([.]0+)?$'
  ) THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: semua barang rental harus memiliki unit fisik terdata dan jumlah bulat sebelum dikunci'
      USING ERRCODE = '23514';
  END IF;

  SELECT coalesce(sum((r.value->>'required_quantity')::integer), 0)::integer
    INTO v_count
  FROM jsonb_array_elements(v_requirements) r(value);

  SELECT count(*)::integer, count(DISTINCT nullif(a.value->>'unit_barang_id', '')::uuid)::integer
    INTO v_assignment_count, v_line_count
  FROM jsonb_array_elements(p_units) a(value);

  IF v_assignment_count <> v_count OR v_line_count <> v_assignment_count THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: jumlah unit yang dipilih harus sama dengan kebutuhan semua barang booking'
      USING ERRCODE = '22023';
  END IF;

  v_pickup_date := v_booking.requested_pickup_date;
  v_return_date := v_booking.requested_return_date;
  IF v_pickup_date IS NULL OR v_return_date IS NULL OR v_return_date < v_pickup_date THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: jadwal pengambilan dan pengembalian belum valid'
      USING ERRCODE = '23514';
  END IF;

  v_start_at := coalesce(
    v_booking.requested_pickup_at,
    v_pickup_date::timestamp AT TIME ZONE v_booking.business_timezone
  );
  v_end_at := coalesce(
    v_booking.requested_return_at,
    (v_return_date + 1)::timestamp AT TIME ZONE v_booking.business_timezone
  );
  IF v_end_at <= v_start_at THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: periode booking tidak valid untuk penguncian unit'
      USING ERRCODE = '23514';
  END IF;

  -- Validate every requirement and candidate before changing any physical unit.
  FOR v_requirement IN
    SELECT value FROM jsonb_array_elements(v_requirements)
  LOOP
    v_line_id := (v_requirement->>'line_id')::uuid;
    v_component_id := nullif(v_requirement->>'component_id', '')::uuid;
    v_barang_id := (v_requirement->>'barang_id')::uuid;
    v_variant_id := nullif(v_requirement->>'varian_barang_id', '')::uuid;
    v_required := (v_requirement->>'required_quantity')::numeric;

    SELECT count(*)::integer INTO v_count
    FROM jsonb_array_elements(p_units) a(value)
    WHERE nullif(a.value->>'line_id', '')::uuid = v_line_id
      AND nullif(a.value->>'component_id', '')::uuid IS NOT DISTINCT FROM v_component_id;

    IF v_count <> v_required::integer THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: jumlah unit untuk % belum sesuai; dibutuhkan %, dipilih %',
        coalesce(v_requirement->>'item_name', 'barang booking'), v_required, v_count
        USING ERRCODE = '22023';
    END IF;

    SELECT count(*)::integer INTO v_available
    FROM app_private.find_inventory_unit_candidates(
      v_booking.usaha_id, v_barang_id, v_variant_id,
      v_start_at, v_end_at, NULL, NULL, 100
    ) c
    WHERE c.status = 'ready'
      AND c.eligibility IS TRUE
      AND c.conflict IS FALSE;

    v_reserved := app_private.reservation_locked_component_requirement(
      v_booking.usaha_id, v_pickup_date, v_return_date,
      v_barang_id, v_variant_id, NULL
    );

    IF v_available - coalesce(v_reserved, 0) < v_required THEN
      RAISE EXCEPTION 'BUSINESS_CONFLICT: ketersediaan % berubah; dibutuhkan %, tersedia %',
        coalesce(v_requirement->>'item_name', 'barang booking'),
        v_required, greatest(v_available - coalesce(v_reserved, 0), 0)
        USING ERRCODE = '23514';
    END IF;

    FOR v_assignment IN
      SELECT value
      FROM jsonb_array_elements(p_units) a(value)
      WHERE nullif(a.value->>'line_id', '')::uuid = v_line_id
        AND nullif(a.value->>'component_id', '')::uuid IS NOT DISTINCT FROM v_component_id
    LOOP
      SELECT * INTO v_unit
      FROM public.unit_barang u
      WHERE u.usaha_id = v_booking.usaha_id
        AND u.unit_barang_id = (v_assignment->>'unit_barang_id')::uuid
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: salah satu unit fisik tidak ditemukan'
          USING ERRCODE = 'P0002';
      END IF;
      IF v_unit.status <> 'ready' THEN
        RAISE EXCEPTION 'BUSINESS_CONFLICT: unit % tidak lagi siap disewakan', v_unit.kode_unit
          USING ERRCODE = '23514';
      END IF;
      IF (v_variant_id IS NOT NULL AND v_unit.varian_barang_id IS DISTINCT FROM v_variant_id)
         OR (v_variant_id IS NULL AND v_unit.barang_id IS DISTINCT FROM v_barang_id) THEN
        RAISE EXCEPTION 'BUSINESS_CONFLICT: unit % tidak sesuai dengan barang atau varian booking', v_unit.kode_unit
          USING ERRCODE = '23514';
      END IF;
      IF NOT EXISTS (
        SELECT 1
        FROM app_private.find_inventory_unit_candidates(
          v_booking.usaha_id, v_barang_id, v_variant_id,
          v_start_at, v_end_at, NULL, NULL, 100
        ) c
        WHERE c.unit_barang_id = v_unit.unit_barang_id
          AND c.status = 'ready'
          AND c.eligibility IS TRUE
          AND c.conflict IS FALSE
      ) THEN
        RAISE EXCEPTION 'BUSINESS_CONFLICT: unit % sudah digunakan atau bertabrakan dengan jadwal rental lain', v_unit.kode_unit
          USING ERRCODE = '23514';
      END IF;
    END LOOP;
  END LOOP;

  -- All selected units are now validated. The rest of this command is atomic.
  FOR v_assignment IN
    SELECT value FROM jsonb_array_elements(p_units)
  LOOP
    SELECT * INTO v_unit
    FROM public.unit_barang u
    WHERE u.usaha_id = v_booking.usaha_id
      AND u.unit_barang_id = (v_assignment->>'unit_barang_id')::uuid
    FOR UPDATE;

    UPDATE public.unit_barang
    SET status = 'booking'
    WHERE usaha_id = v_booking.usaha_id
      AND unit_barang_id = v_unit.unit_barang_id
      AND status = 'ready';

    INSERT INTO app_private.akasha_smart_booking_unit_lock (
      usaha_id, smart_booking_id, smart_booking_line_id,
      komponen_paket_id, unit_barang_id, locked_by_admin_id
    )
    VALUES (
      v_booking.usaha_id, p_smart_booking_id,
      (v_assignment->>'line_id')::uuid,
      nullif(v_assignment->>'component_id', '')::uuid,
      v_unit.unit_barang_id, v_admin_id
    );

    INSERT INTO public.riwayat_unit (
      usaha_id, unit_barang_id, jenis_kejadian, terjadi_at,
      status_sebelum, status_sesudah, sumber_type, sumber_id,
      actor_akun_admin_id, catatan, metadata
    )
    VALUES (
      v_booking.usaha_id, v_unit.unit_barang_id, 'BOOKING_LOCKED', now(),
      'ready', 'booking', 'akasha_smart_booking', p_smart_booking_id,
      v_admin_id, 'Unit dipisahkan untuk booking ' || v_booking.reference_code,
      jsonb_build_object('reference_code', v_booking.reference_code)
    );
  END LOOP;

  UPDATE app_private.akasha_smart_booking
  SET stock_lock_status = 'locked',
      revision = revision + 1,
      updated_at = now()
  WHERE usaha_id = v_booking.usaha_id
    AND smart_booking_id = p_smart_booking_id
  RETURNING revision INTO v_revision;

  INSERT INTO app_private.akasha_smart_booking_activity_event (
    usaha_id, smart_booking_id, event_type, actor_type, actor_admin_id,
    customer_visible, public_message, internal_metadata
  )
  VALUES (
    v_booking.usaha_id, p_smart_booking_id, 'booking.units_locked',
    'admin', v_admin_id, true,
    'Barang untuk booking Anda sudah dikunci oleh tim Akasha.',
    jsonb_build_object('locked_unit_count', v_assignment_count, 'locked_at', now())
  );

  INSERT INTO public.audit_log (
    usaha_id, actor_auth_user_id, actor_akun_admin_id, action,
    entity_type, entity_id, source_application, request_id, change_summary
  )
  VALUES (
    v_booking.usaha_id, v_actor, v_admin_id, 'lock_smart_booking_units',
    'akasha_smart_booking', p_smart_booking_id, 'rental-admin', p_request_id,
    jsonb_build_object('locked_unit_count', v_assignment_count, 'revision', v_revision)
  );

  INSERT INTO public.outbox_event (
    usaha_id, event_type, aggregate_type, aggregate_id, payload
  )
  VALUES (
    v_booking.usaha_id, 'akasha_smart_booking.units_locked',
    'akasha_smart_booking', p_smart_booking_id,
    jsonb_build_object('smart_booking_id', p_smart_booking_id, 'locked_unit_count', v_assignment_count)
  );

  v_response := jsonb_build_object(
    'smart_booking_id', p_smart_booking_id,
    'stock_lock_status', 'locked',
    'locked_unit_count', v_assignment_count,
    'revision', v_revision
  );

  UPDATE public.idempotency_key
  SET response_status = 200, response_body = v_response
  WHERE idempotency_key_id = v_idem_id;

  RETURN v_response;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.release_akasha_smart_booking_unit_locks(
  p_usaha_id uuid,
  p_smart_booking_id uuid,
  p_reason text,
  p_converted_to_penyewaan_id uuid DEFAULT NULL,
  p_actor_admin_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_lock record;
  v_released integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_usaha_id::text, 0));

  FOR v_lock IN
    SELECT l.smart_booking_unit_lock_id, l.unit_barang_id, u.status, u.kode_unit
    FROM app_private.akasha_smart_booking_unit_lock l
    JOIN public.unit_barang u
      ON u.usaha_id = l.usaha_id
     AND u.unit_barang_id = l.unit_barang_id
    WHERE l.usaha_id = p_usaha_id
      AND l.smart_booking_id = p_smart_booking_id
      AND l.released_at IS NULL
    ORDER BY l.unit_barang_id
    FOR UPDATE OF l, u
  LOOP
    IF v_lock.status = 'booking' AND p_converted_to_penyewaan_id IS NULL THEN
      UPDATE public.unit_barang
      SET status = 'ready'
      WHERE usaha_id = p_usaha_id
        AND unit_barang_id = v_lock.unit_barang_id
        AND status = 'booking';

      INSERT INTO public.riwayat_unit (
        usaha_id, unit_barang_id, jenis_kejadian, terjadi_at,
        status_sebelum, status_sesudah, sumber_type, sumber_id,
        actor_akun_admin_id, catatan, metadata
      )
      VALUES (
        p_usaha_id, v_lock.unit_barang_id, 'BOOKING_UNLOCKED', now(),
        'booking', 'ready', 'akasha_smart_booking', p_smart_booking_id,
        p_actor_admin_id, coalesce(nullif(btrim(p_reason), ''), 'Unit dikembalikan ke stok siap sewa'),
        jsonb_build_object('release_reason', p_reason)
      );
    END IF;

    UPDATE app_private.akasha_smart_booking_unit_lock
    SET released_at = now(),
        release_reason = nullif(btrim(coalesce(p_reason, '')), ''),
        converted_to_penyewaan_id = p_converted_to_penyewaan_id
    WHERE smart_booking_unit_lock_id = v_lock.smart_booking_unit_lock_id
      AND released_at IS NULL;

    v_released := v_released + 1;
  END LOOP;

  UPDATE app_private.akasha_smart_booking
  SET stock_lock_status = 'not_locked'
  WHERE usaha_id = p_usaha_id
    AND smart_booking_id = p_smart_booking_id
    AND stock_lock_status = 'locked'
    AND NOT EXISTS (
      SELECT 1
      FROM app_private.akasha_smart_booking_unit_lock l
      WHERE l.usaha_id = p_usaha_id
        AND l.smart_booking_id = p_smart_booking_id
        AND l.released_at IS NULL
    );

  RETURN v_released;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.guard_customer_smart_booking_item_change_when_locked()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_stock_lock_status text;
BEGIN
  IF NEW.requested_by_type = 'customer'
     AND NEW.request_type IN ('item_change', 'variant_change', 'quantity_change', 'alternative_interest') THEN
    SELECT b.stock_lock_status INTO v_stock_lock_status
    FROM app_private.akasha_smart_booking b
    WHERE b.usaha_id = NEW.usaha_id
      AND b.smart_booking_id = NEW.smart_booking_id;

    IF v_stock_lock_status = 'locked' THEN
      RAISE EXCEPTION 'BUSINESS_CONFLICT: barang booking sudah dikunci oleh admin dan tidak dapat diubah melalui portal'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_customer_smart_booking_item_change_locked
  ON app_private.akasha_smart_booking_change_request;
CREATE TRIGGER trg_guard_customer_smart_booking_item_change_locked
BEFORE INSERT ON app_private.akasha_smart_booking_change_request
FOR EACH ROW
EXECUTE FUNCTION app_private.guard_customer_smart_booking_item_change_when_locked();

CREATE OR REPLACE FUNCTION app_private.release_smart_booking_unit_locks_before_line_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_locked boolean;
  v_admin_id uuid;
BEGIN
  SELECT b.stock_lock_status = 'locked'
    INTO v_locked
  FROM app_private.akasha_smart_booking b
  WHERE b.usaha_id = OLD.usaha_id
    AND b.smart_booking_id = OLD.smart_booking_id
  FOR UPDATE;

  IF coalesce(v_locked, false) THEN
    SELECT app_private.require_usaha_permission(OLD.usaha_id, 'reservation.amend')
      INTO v_admin_id;
    PERFORM app_private.release_akasha_smart_booking_unit_locks(
      OLD.usaha_id, OLD.smart_booking_id,
      'Daftar barang booking diubah oleh admin', NULL, v_admin_id
    );
  END IF;

  RETURN OLD;
END;
$function$;

DROP TRIGGER IF EXISTS trg_release_smart_booking_unit_locks_before_line_change
  ON app_private.akasha_smart_booking_line;
CREATE TRIGGER trg_release_smart_booking_unit_locks_before_line_change
BEFORE DELETE ON app_private.akasha_smart_booking_line
FOR EACH ROW
EXECUTE FUNCTION app_private.release_smart_booking_unit_locks_before_line_change();

CREATE OR REPLACE FUNCTION app_private.release_smart_booking_unit_locks_on_schedule_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
BEGIN
  IF OLD.stock_lock_status = 'locked'
     AND (
       NEW.requested_pickup_date IS DISTINCT FROM OLD.requested_pickup_date
       OR NEW.requested_return_date IS DISTINCT FROM OLD.requested_return_date
       OR NEW.requested_pickup_at IS DISTINCT FROM OLD.requested_pickup_at
       OR NEW.requested_return_at IS DISTINCT FROM OLD.requested_return_at
     ) THEN
    SELECT app_private.require_usaha_permission(NEW.usaha_id, 'reservation.amend')
      INTO v_admin_id;
    PERFORM app_private.release_akasha_smart_booking_unit_locks(
      NEW.usaha_id, NEW.smart_booking_id,
      'Jadwal booking berubah; unit perlu dikunci kembali oleh admin', NULL, v_admin_id
    );
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_release_smart_booking_unit_locks_on_schedule_change
  ON app_private.akasha_smart_booking;
CREATE TRIGGER trg_release_smart_booking_unit_locks_on_schedule_change
AFTER UPDATE OF requested_pickup_date, requested_return_date, requested_pickup_at, requested_return_at
ON app_private.akasha_smart_booking
FOR EACH ROW
EXECUTE FUNCTION app_private.release_smart_booking_unit_locks_on_schedule_change();

CREATE OR REPLACE FUNCTION app_private.release_smart_booking_unit_locks_on_close()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NEW.workflow_status IN ('cancelled', 'expired')
     AND OLD.workflow_status IS DISTINCT FROM NEW.workflow_status
     AND NEW.stock_lock_status = 'locked' THEN
    PERFORM app_private.release_akasha_smart_booking_unit_locks(
      NEW.usaha_id, NEW.smart_booking_id,
      'Booking ' || NEW.workflow_status, NULL, NEW.reviewed_by
    );
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_release_smart_booking_unit_locks_on_close
  ON app_private.akasha_smart_booking;
CREATE TRIGGER trg_release_smart_booking_unit_locks_on_close
AFTER UPDATE OF workflow_status
ON app_private.akasha_smart_booking
FOR EACH ROW
EXECUTE FUNCTION app_private.release_smart_booking_unit_locks_on_close();

CREATE OR REPLACE FUNCTION app_private.notify_admin_new_akasha_smart_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  PERFORM public.send_fcm_push_notification(
    NEW.usaha_id,
    'admin',
    'Booking baru masuk',
    NEW.customer_name || ' mengirim booking ' || NEW.reference_code,
    jsonb_build_object(
      'type', 'akasha_smart_booking.new',
      'smart_booking_id', NEW.smart_booking_id,
      'reference_code', NEW.reference_code,
      'route', '/reservasi/' || NEW.smart_booking_id::text
    ),
    'high'
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_notify_admin_new_akasha_smart_booking
  ON app_private.akasha_smart_booking;
CREATE TRIGGER trg_notify_admin_new_akasha_smart_booking
AFTER INSERT ON app_private.akasha_smart_booking
FOR EACH ROW
EXECUTE FUNCTION app_private.notify_admin_new_akasha_smart_booking();

CREATE OR REPLACE FUNCTION app_private.notify_admin_akasha_smart_booking_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_booking app_private.akasha_smart_booking%ROWTYPE;
  v_amount numeric;
BEGIN
  IF NEW.event_type <> 'booking.down_payment.recorded' THEN
    RETURN NEW;
  END IF;

  v_amount := nullif(NEW.internal_metadata->>'dp_amount', '')::numeric;
  IF coalesce(v_amount, 0) <= 0 THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_booking
  FROM app_private.akasha_smart_booking b
  WHERE b.usaha_id = NEW.usaha_id
    AND b.smart_booking_id = NEW.smart_booking_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  PERFORM public.send_fcm_push_notification(
    v_booking.usaha_id,
    'admin',
    'DP booking diterima',
    'DP ' || v_booking.reference_code || ' berhasil dicatat.',
    jsonb_build_object(
      'type', 'akasha_smart_booking.dp_received',
      'smart_booking_id', v_booking.smart_booking_id,
      'reference_code', v_booking.reference_code,
      'route', '/reservasi/' || v_booking.smart_booking_id::text
    ),
    'high'
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_notify_admin_akasha_smart_booking_activity
  ON app_private.akasha_smart_booking_activity_event;
CREATE TRIGGER trg_notify_admin_akasha_smart_booking_activity
AFTER INSERT ON app_private.akasha_smart_booking_activity_event
FOR EACH ROW
EXECUTE FUNCTION app_private.notify_admin_akasha_smart_booking_activity();

CREATE OR REPLACE FUNCTION app_private.notify_admin_akasha_smart_booking_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_booking app_private.akasha_smart_booking%ROWTYPE;
BEGIN
  IF NEW.requested_by_type <> 'customer'
     OR NEW.request_type NOT IN ('item_change', 'variant_change', 'quantity_change', 'alternative_interest') THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_booking
  FROM app_private.akasha_smart_booking b
  WHERE b.usaha_id = NEW.usaha_id
    AND b.smart_booking_id = NEW.smart_booking_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  PERFORM public.send_fcm_push_notification(
    v_booking.usaha_id,
    'admin',
    'Perubahan barang booking',
    v_booking.customer_name || ' mengajukan perubahan barang ' || v_booking.reference_code,
    jsonb_build_object(
      'type', 'akasha_smart_booking.item_change_requested',
      'smart_booking_id', v_booking.smart_booking_id,
      'reference_code', v_booking.reference_code,
      'route', '/reservasi/' || v_booking.smart_booking_id::text
    ),
    'high'
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_notify_admin_akasha_smart_booking_change
  ON app_private.akasha_smart_booking_change_request;
CREATE TRIGGER trg_notify_admin_akasha_smart_booking_change
AFTER INSERT ON app_private.akasha_smart_booking_change_request
FOR EACH ROW
EXECUTE FUNCTION app_private.notify_admin_akasha_smart_booking_change();

CREATE OR REPLACE FUNCTION app_private.enqueue_akasha_smart_booking_pickup_reminders()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_booking record;
  v_reminder_days integer;
  v_inserted integer;
  v_queued integer := 0;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  FOR v_booking IN
    SELECT b.smart_booking_id, b.usaha_id, b.reference_code,
           b.customer_name, b.requested_pickup_date
    FROM app_private.akasha_smart_booking b
    WHERE b.dp_amount > 0
      AND b.stock_lock_status = 'not_locked'
      AND b.workflow_status NOT IN ('cancelled', 'expired', 'fulfilled')
      AND b.requested_pickup_date IS NOT NULL
      AND b.requested_pickup_date - v_today IN (3, 2, 1)
    ORDER BY b.requested_pickup_date, b.created_at
  LOOP
    v_reminder_days := v_booking.requested_pickup_date - v_today;

    INSERT INTO app_private.akasha_smart_booking_pickup_reminder_log (
      usaha_id, smart_booking_id, pickup_date, reminder_days
    )
    VALUES (
      v_booking.usaha_id, v_booking.smart_booking_id,
      v_booking.requested_pickup_date, v_reminder_days
    )
    ON CONFLICT (usaha_id, smart_booking_id, pickup_date, reminder_days)
    DO NOTHING;

    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    IF v_inserted = 0 THEN
      CONTINUE;
    END IF;

    PERFORM public.send_fcm_push_notification(
      v_booking.usaha_id,
      'admin',
      'Pengambilan booking H-' || v_reminder_days,
      v_booking.reference_code || ' · ' || v_booking.customer_name ||
        ' · pengambilan ' || v_booking.requested_pickup_date::text ||
        '. Periksa dan kunci barang bila diperlukan.',
      jsonb_build_object(
        'type', 'akasha_smart_booking.pickup_reminder',
        'smart_booking_id', v_booking.smart_booking_id,
        'reference_code', v_booking.reference_code,
        'reminder_days', v_reminder_days,
        'route', '/reservasi/' || v_booking.smart_booking_id::text
      ),
      'high'
    );

    v_queued := v_queued + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'reminders_queued', v_queued,
    'business_date', v_today
  );
END;
$function$;

SELECT cron.schedule(
  'akasha-smart-booking-pickup-reminders',
  '0 1 * * *',
  'SELECT app_private.enqueue_akasha_smart_booking_pickup_reminders();'
);

CREATE OR REPLACE FUNCTION app_private.admin_get_akasha_smart_booking_unit_lock_projection(
  p_smart_booking_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_booking app_private.akasha_smart_booking%ROWTYPE;
  v_result jsonb;
BEGIN
  SELECT * INTO v_booking
  FROM app_private.akasha_smart_booking b
  WHERE b.smart_booking_id = p_smart_booking_id
    AND NOT EXISTS (
      SELECT 1 FROM app_private.akasha_smart_booking_archive a
      WHERE a.usaha_id = b.usaha_id AND a.smart_booking_id = b.smart_booking_id
    );

  IF NOT FOUND OR auth.uid() IS NULL
     OR NOT app_private.has_usaha_access(v_booking.usaha_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: booking tidak ditemukan'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT jsonb_build_object(
    'stock_lock_status', v_booking.stock_lock_status,
    'locked_units', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'unit_barang_id', u.unit_barang_id,
        'kode_unit', u.kode_unit,
        'barang_id', u.barang_id,
        'varian_barang_id', u.varian_barang_id,
        'line_id', l.smart_booking_line_id,
        'komponen_paket_id', ul.komponen_paket_id,
        'item_name', l.item_name_snapshot,
        'variant_name', l.variant_label_snapshot,
        'locked_at', ul.locked_at
      ) ORDER BY l.line_position, u.kode_unit)
      FROM app_private.akasha_smart_booking_unit_lock ul
      JOIN public.unit_barang u
        ON u.usaha_id = ul.usaha_id
       AND u.unit_barang_id = ul.unit_barang_id
      JOIN app_private.akasha_smart_booking_line l
        ON l.usaha_id = ul.usaha_id
       AND l.smart_booking_line_id = ul.smart_booking_line_id
      WHERE ul.usaha_id = v_booking.usaha_id
        AND ul.smart_booking_id = p_smart_booking_id
        AND ul.released_at IS NULL
    ), '[]'::jsonb)
  )
  INTO v_result;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.get_akasha_smart_booking_customer_lock_status(
  p_session_token text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_status text;
BEGIN
  SELECT b.stock_lock_status
    INTO v_status
  FROM app_private.akasha_smart_booking_customer_session s
  JOIN app_private.akasha_smart_booking b
    ON b.usaha_id = s.usaha_id
   AND b.smart_booking_id = s.smart_booking_id
  WHERE s.session_token_hash = app_private.akasha_smart_booking_hmac(
      'portal-session', p_session_token
    )
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND NOT EXISTS (
      SELECT 1 FROM app_private.akasha_smart_booking_archive a
      WHERE a.usaha_id = b.usaha_id AND a.smart_booking_id = b.smart_booking_id
    )
  LIMIT 1;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'SESSION_INVALID: sesi portal tidak valid atau telah berakhir'
      USING ERRCODE = '28000';
  END IF;

  RETURN jsonb_build_object('stock_lock_status', v_status);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_get_akasha_smart_booking(p_smart_booking_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT app_private.admin_get_akasha_smart_booking($1)
      || app_private.admin_get_akasha_smart_booking_unit_lock_projection($1);
$function$;

CREATE OR REPLACE FUNCTION public.admin_get_akasha_smart_booking_lock_requirements(p_smart_booking_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT app_private.admin_get_akasha_smart_booking_lock_requirements($1);
$function$;

CREATE OR REPLACE FUNCTION public.admin_lock_akasha_smart_booking_units(
  p_smart_booking_id uuid,
  p_expected_revision integer,
  p_units jsonb,
  p_idempotency_key text,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT app_private.admin_lock_akasha_smart_booking_units($1, $2, $3, $4, $5);
$function$;

CREATE OR REPLACE FUNCTION public.get_akasha_smart_booking_portal(p_session_token text)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT app_private.get_akasha_smart_booking_portal($1)
      || app_private.get_akasha_smart_booking_customer_lock_status($1);
$function$;

REVOKE ALL ON FUNCTION public.admin_get_akasha_smart_booking_lock_requirements(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_akasha_smart_booking_lock_requirements(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_lock_akasha_smart_booking_units(uuid, integer, jsonb, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_lock_akasha_smart_booking_units(uuid, integer, jsonb, text, uuid) TO authenticated;
