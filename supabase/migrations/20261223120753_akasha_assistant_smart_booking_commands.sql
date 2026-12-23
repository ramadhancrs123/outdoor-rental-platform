-- ============================================================================
-- AKASHA ASSISTANT: admin Smart Booking commands
-- Creates the same Smart Booking aggregate as the existing booking workflow,
-- including customer access code + private portal link. Credentials are returned
-- only to the authenticated Edge Function caller and must be stripped before
-- any tool result is sent to an LLM provider.
-- Item amendments reuse the established Smart Booking item resolver so prices,
-- tariffs, promotions and line snapshots are recalculated from current catalog.
-- No inventory lock, rental activation, checkout, payment or finance mutation.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_create_akasha_smart_booking_from_assistant(
  p_usaha_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_pickup_date date,
  p_return_date date,
  p_items jsonb,
  p_idempotency_key text,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_admin_id uuid;
  v_slug text;
  v_timezone text;
  v_name text := btrim(coalesce(p_customer_name, ''));
  v_phone text := btrim(coalesce(p_customer_phone, ''));
  v_phone_digits text;
  v_key text := btrim(coalesce(p_idempotency_key, ''));
  v_booking jsonb;
  v_response jsonb;
  v_booking_id uuid;
  v_reservation_id uuid;
  v_request_id uuid;
  v_access_code text;
  v_portal_token text;
  v_expiry timestamptz;
  v_line_count integer;
BEGIN
  IF v_actor IS NULL OR p_usaha_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'AUTHORIZATION_ERROR: sesi admin dan konteks Usaha wajib diisi'
      USING ERRCODE = '42501';
  END IF;

  v_admin_id := app_private.require_usaha_permission(p_usaha_id, 'reservation.amend');

  IF length(v_name) < 2 OR length(v_name) > 120 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: nama pelanggan harus terdiri dari 2-120 karakter'
      USING ERRCODE = '22023';
  END IF;

  v_phone_digits := regexp_replace(v_phone, '[^0-9]', '', 'g');
  IF length(v_phone_digits) < 8 OR length(v_phone_digits) > 16 OR length(v_phone) < 8 OR length(v_phone) > 32 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: nomor WhatsApp tidak valid'
      USING ERRCODE = '22023';
  END IF;

  IF length(v_key) < 8 OR length(v_key) > 64 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: idempotency key tidak valid'
      USING ERRCODE = '22023';
  END IF;

  IF p_pickup_date IS NULL OR p_return_date IS NULL OR p_return_date < p_pickup_date THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: tanggal pickup dan pengembalian tidak valid'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_items) < 1
     OR jsonb_array_length(p_items) > 10 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: booking harus berisi 1-10 jenis barang rental'
      USING ERRCODE = '22023';
  END IF;

  SELECT u.slug, coalesce(nullif(u.timezone, ''), 'Asia/Jakarta')
    INTO v_slug, v_timezone
  FROM public.usaha u
  WHERE u.usaha_id = p_usaha_id
    AND u.status = 'active';

  IF v_slug IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Usaha aktif tidak ditemukan'
      USING ERRCODE = 'P0002';
  END IF;

  IF p_pickup_date < (now() AT TIME ZONE v_timezone)::date THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: tanggal pickup tidak boleh di masa lalu'
      USING ERRCODE = '22023';
  END IF;

  -- The existing Smart Booking command remains the single pricing/catalog
  -- authority. It resolves active rental products, variants, packages and tariffs.
  v_booking := jsonb_build_object(
    'nama', v_name,
    'telepon', v_phone,
    'mulai_rencana', p_pickup_date::text,
    'selesai_rencana', p_return_date::text,
    'lines', p_items,
    'purchase_lines', '[]'::jsonb,
    'catatan', NULL
  );

  v_response := public.command_create_akasha_smart_booking(
    v_slug,
    v_booking,
    'assistant-' || v_key
  );

  v_booking_id := nullif(v_response->>'smart_booking_id', '')::uuid;
  v_reservation_id := nullif(v_response->>'reservation_id', '')::uuid;
  v_request_id := nullif(v_response->>'request_id', '')::uuid;
  v_access_code := nullif(v_response->>'access_code', '');
  v_portal_token := nullif(v_response->>'portal_link_token', '');

  IF v_booking_id IS NULL OR v_reservation_id IS NULL OR v_request_id IS NULL THEN
    RAISE EXCEPTION 'INTEGRITY_ERROR: command Smart Booking tidak mengembalikan relasi booking yang lengkap'
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*)::integer
    INTO v_line_count
  FROM app_private.akasha_smart_booking_line l
  WHERE l.usaha_id = p_usaha_id
    AND l.smart_booking_id = v_booking_id;

  IF v_line_count < 1 THEN
    RAISE EXCEPTION 'INTEGRITY_ERROR: snapshot barang Smart Booking tidak ditemukan'
      USING ERRCODE = '23514';
  END IF;

  -- A replay may re-derive the active access code and issue a fresh private
  -- portal token through this authenticated response path. Neither secret is
  -- stored in the idempotency response, audit record, or conversation history.
  IF v_access_code IS NOT NULL AND v_portal_token IS NOT NULL THEN
    UPDATE public.permintaan_sewa
    SET sumber = 'admin_assistant',
        processed_by_admin_id = v_admin_id,
        processed_at = coalesce(processed_at, now())
    WHERE usaha_id = p_usaha_id
      AND permintaan_sewa_id = v_request_id;

    UPDATE app_private.akasha_smart_booking_activity_event e
    SET actor_type = 'admin',
        actor_admin_id = v_admin_id,
        internal_metadata = coalesce(e.internal_metadata, '{}'::jsonb)
          || jsonb_build_object('source', 'admin-assistant')
    WHERE e.usaha_id = p_usaha_id
      AND e.smart_booking_id = v_booking_id
      AND e.event_type = 'booking.received'
      AND e.actor_type = 'system';

    UPDATE public.audit_log a
    SET actor_auth_user_id = v_actor,
        actor_akun_admin_id = v_admin_id,
        source_application = 'akasha-assistant',
        request_id = p_request_id,
        change_summary = coalesce(a.change_summary, '{}'::jsonb)
          || jsonb_build_object('created_by', 'admin_assistant', 'inventory_effect', 'none')
    WHERE a.usaha_id = p_usaha_id
      AND a.entity_id IN (v_booking_id, v_reservation_id, v_request_id)
      AND a.actor_auth_user_id IS NULL
      AND a.source_application IN ('akasha-smart-booking', 'website-booking');
  END IF;

  SELECT a.expires_at
    INTO v_expiry
  FROM app_private.akasha_smart_booking_customer_access a
  WHERE a.usaha_id = p_usaha_id
    AND a.smart_booking_id = v_booking_id
    AND a.revoked_at IS NULL
  ORDER BY a.credential_version DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'smart_booking_id', v_booking_id,
    'reference_code', v_response->>'reference_code',
    'reservation_id', v_reservation_id,
    'reservation_number', v_response->>'reservation_number',
    'request_id', v_request_id,
    'workflow_status', v_response->>'workflow_status',
    'line_count', v_line_count,
    'quote_total', coalesce(nullif(v_response->>'quote_total', '')::numeric,
                            nullif(v_response->>'total_estimate', '')::numeric, 0),
    'currency_code', 'IDR',
    'stock_lock_created', false,
    'credentials_created', v_access_code IS NOT NULL AND v_portal_token IS NOT NULL,
    'credential_requires_rotation', coalesce((v_response->>'credential_requires_rotation')::boolean, false),
    'expires_at', v_expiry,
    'access_code', v_access_code,
    'portal_link_token', v_portal_token
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_create_akasha_smart_booking_from_assistant(uuid, text, text, date, date, jsonb, text, uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_create_akasha_smart_booking_from_assistant(uuid, text, text, date, date, jsonb, text, uuid)
  TO authenticated;

COMMENT ON FUNCTION public.admin_create_akasha_smart_booking_from_assistant(uuid, text, text, date, date, jsonb, text, uuid)
  IS 'Creates an admin-origin Smart Booking using the existing trusted catalog/pricing pipeline. Issues customer access code and private portal link once; caller must strip credentials from every LLM tool response.';

CREATE OR REPLACE FUNCTION public.admin_update_akasha_smart_booking_items_from_assistant(
  p_smart_booking_id uuid,
  p_expected_revision integer,
  p_items jsonb,
  p_idempotency_key text,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_booking app_private.akasha_smart_booking%ROWTYPE;
  v_admin_id uuid;
  v_key text := btrim(coalesce(p_idempotency_key, ''));
  v_request_hash text;
  v_idem_id uuid;
  v_existing_hash text;
  v_existing_response jsonb;
  v_change_request_id uuid;
  v_response jsonb;
BEGIN
  IF v_actor IS NULL OR p_smart_booking_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'AUTHORIZATION_ERROR: sesi admin dan identitas booking wajib diisi'
      USING ERRCODE = '42501';
  END IF;

  IF p_expected_revision IS NULL OR length(v_key) < 8 OR length(v_key) > 64 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: revision atau idempotency key tidak valid'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_items) < 1
     OR jsonb_array_length(p_items) > 10 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: daftar barang harus berisi 1-10 jenis'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_booking
  FROM app_private.akasha_smart_booking b
  WHERE b.smart_booking_id = p_smart_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Smart Booking tidak ditemukan'
      USING ERRCODE = 'P0002';
  END IF;

  v_admin_id := app_private.require_usaha_permission(v_booking.usaha_id, 'reservation.amend');

  v_request_hash := encode(
    extensions.digest(
      convert_to(jsonb_build_object(
        'usaha_id', v_booking.usaha_id,
        'smart_booking_id', p_smart_booking_id,
        'expected_revision', p_expected_revision,
        'items', p_items,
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
    'assistant_update_akasha_smart_booking_items', v_request_hash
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
      AND ik.command_name = 'assistant_update_akasha_smart_booking_items'
      AND ik.key = v_key;

    IF v_existing_hash IS DISTINCT FROM v_request_hash THEN
      RAISE EXCEPTION 'BUSINESS_CONFLICT: idempotency key sudah digunakan untuk perubahan berbeda'
        USING ERRCODE = '23505';
    END IF;
    IF v_existing_response IS NULL THEN
      RAISE EXCEPTION 'UNKNOWN_OUTCOME: perubahan Smart Booking sedang diproses'
        USING ERRCODE = '40001';
    END IF;
    RETURN v_existing_response;
  END IF;

  IF p_expected_revision IS DISTINCT FROM v_booking.revision THEN
    RAISE EXCEPTION 'STALE_REVISION: booking telah berubah. Baca ulang sebelum mengoreksi barang.'
      USING ERRCODE = '40001';
  END IF;

  IF v_booking.workflow_status IN ('cancelled', 'expired', 'fulfilled') THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: booking sudah ditutup dan tidak menerima koreksi barang'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO app_private.akasha_smart_booking_change_request (
    usaha_id, smart_booking_id, request_type, requested_by_type,
    requested_by_admin_id, payload, reason, request_status,
    previous_workflow_status
  )
  VALUES (
    v_booking.usaha_id, v_booking.smart_booking_id, 'item_change', 'admin',
    v_admin_id, jsonb_build_object('items', p_items),
    'Koreksi barang melalui Akasha Assistant', 'pending',
    v_booking.workflow_status
  )
  RETURNING smart_booking_change_request_id INTO v_change_request_id;

  v_response := app_private.admin_apply_akasha_smart_booking_item_change(
    v_change_request_id,
    p_expected_revision,
    'assistant-apply-' || v_key,
    'Koreksi barang melalui Akasha Assistant',
    'Barang pada reservasi Anda telah diperbarui oleh tim Akasha.'
  );

  INSERT INTO public.audit_log (
    usaha_id, actor_auth_user_id, actor_akun_admin_id, action,
    entity_type, entity_id, source_application, request_id, change_summary
  )
  VALUES (
    v_booking.usaha_id, v_actor, v_admin_id, 'amend_items',
    'akasha_smart_booking', v_booking.smart_booking_id,
    'akasha-assistant', p_request_id,
    jsonb_build_object(
      'change_request_id', v_change_request_id,
      'line_count', v_response->'line_count',
      'quote_total', v_response->'quote_total',
      'inventory_effect', 'none'
    )
  );

  UPDATE public.idempotency_key
  SET response_status = 200,
      response_body = v_response
  WHERE idempotency_key_id = v_idem_id;

  RETURN v_response;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_akasha_smart_booking_items_from_assistant(uuid, integer, jsonb, text, uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_akasha_smart_booking_items_from_assistant(uuid, integer, jsonb, text, uuid)
  TO authenticated;

COMMENT ON FUNCTION public.admin_update_akasha_smart_booking_items_from_assistant(uuid, integer, jsonb, text, uuid)
  IS 'Admin-only Smart Booking item correction. Reuses the established catalog/tariff/promotion resolver, revision check, audit and activity workflow; never mutates rental, inventory, checkout, payment or finance records.';

NOTIFY pgrst, 'reload schema';
