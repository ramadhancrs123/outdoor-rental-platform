-- Preserve integral numeric quantities (e.g. 1.00000) when aggregating lock requirements.
-- Validation above guarantees each quantity is a whole number before this cast.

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

  SELECT coalesce(sum((r.value->>'required_quantity')::numeric), 0)::integer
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
