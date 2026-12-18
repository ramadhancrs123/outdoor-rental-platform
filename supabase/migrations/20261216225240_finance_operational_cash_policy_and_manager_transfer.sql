-- Keep the operational reserve editable from the cash-account workspace.
-- The reserve remains on the active participation row so period-close snapshots
-- and existing payout guards continue to use the same source of truth.

CREATE OR REPLACE FUNCTION app_private.get_operational_cash_policy(p_usaha_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
  v_timezone text;
  v_business_date date;
  v_part public.investor_participation%rowtype;
  v_participation_count integer;
  v_currency_count integer;
  v_currency char(3);
BEGIN
  v_admin_id := app_private.assert_investor_admin(p_usaha_id);

  SELECT u.timezone
  INTO v_timezone
  FROM public.usaha u
  WHERE u.usaha_id = p_usaha_id
    AND u.status = 'active';

  IF v_timezone IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: usaha aktif tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  v_business_date := (now() AT TIME ZONE v_timezone)::date;

  SELECT count(*)
  INTO v_participation_count
  FROM public.investor_participation p
  WHERE p.usaha_id = p_usaha_id
    AND p.status = 'active'
    AND p.effective_from <= v_business_date
    AND (p.effective_until IS NULL OR p.effective_until > v_business_date);

  IF v_participation_count = 0 THEN
    RETURN jsonb_build_object(
      'status', 'CONFIG_REQUIRED',
      'business_date', v_business_date,
      'timezone', v_timezone
    );
  END IF;

  IF v_participation_count <> 1 THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: konfigurasi kas aktif tidak tunggal; periksa periode Investor/Pengelola'
      USING ERRCODE = '23514';
  END IF;

  SELECT p.*
  INTO v_part
  FROM public.investor_participation p
  WHERE p.usaha_id = p_usaha_id
    AND p.status = 'active'
    AND p.effective_from <= v_business_date
    AND (p.effective_until IS NULL OR p.effective_until > v_business_date)
  ORDER BY p.effective_from DESC
  LIMIT 1;

  SELECT count(DISTINCT a.mata_uang), min(a.mata_uang)::char(3)
  INTO v_currency_count, v_currency
  FROM public.akun_keuangan a
  WHERE a.usaha_id = p_usaha_id
    AND a.status = 'active'
    AND a.fungsi_akun = 'operasional';

  RETURN jsonb_build_object(
    'status', 'OK',
    'participation_id', v_part.participation_id,
    'investor_id', v_part.investor_id,
    'pengelola_akun_admin_id', v_part.pengelola_akun_admin_id,
    'operational_reserve_amount', v_part.operational_reserve_amount,
    'period_start_day', v_part.period_start_day,
    'period_end_day', v_part.period_end_day,
    'effective_from', v_part.effective_from,
    'effective_until', v_part.effective_until,
    'updated_at', v_part.updated_at,
    'business_date', v_business_date,
    'timezone', v_timezone,
    'currency_code', v_currency,
    'currency_count', v_currency_count
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.command_set_operational_cash_reserve(
  p_usaha_id uuid,
  p_reserve_amount numeric,
  p_idempotency_key text,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
  v_timezone text;
  v_business_date date;
  v_part public.investor_participation%rowtype;
  v_participation_count integer;
  v_period_start date;
  v_locked_period_start date;
  v_previous_amount numeric;
  v_idempotency_id uuid;
  v_hash text;
  v_existing_hash text;
  v_existing_response jsonb;
  v_response jsonb;
BEGIN
  v_admin_id := app_private.assert_investor_admin(p_usaha_id);

  IF p_reserve_amount IS NULL
     OR p_reserve_amount < 0
     OR p_reserve_amount > 999999999999.99
     OR round(p_reserve_amount, 2) <> p_reserve_amount THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: saldo minimum harus berupa angka 0 atau lebih dengan maksimal dua desimal'
      USING ERRCODE = '22023';
  END IF;

  IF nullif(btrim(coalesce(p_idempotency_key, '')), '') IS NULL
     OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: idempotency_key dan request_id wajib diisi'
      USING ERRCODE = '22023';
  END IF;

  SELECT u.timezone
  INTO v_timezone
  FROM public.usaha u
  WHERE u.usaha_id = p_usaha_id
    AND u.status = 'active';

  IF v_timezone IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: usaha aktif tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  v_business_date := (now() AT TIME ZONE v_timezone)::date;

  SELECT count(*)
  INTO v_participation_count
  FROM public.investor_participation p
  WHERE p.usaha_id = p_usaha_id
    AND p.status = 'active'
    AND p.effective_from <= v_business_date
    AND (p.effective_until IS NULL OR p.effective_until > v_business_date);

  IF v_participation_count = 0 THEN
    RAISE EXCEPTION 'CONFIG_REQUIRED: konfigurasi Pengelola belum tersedia untuk usaha aktif'
      USING ERRCODE = '55000';
  END IF;

  IF v_participation_count <> 1 THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: konfigurasi kas aktif tidak tunggal; periksa periode Investor/Pengelola'
      USING ERRCODE = '23514';
  END IF;

  SELECT p.*
  INTO v_part
  FROM public.investor_participation p
  WHERE p.usaha_id = p_usaha_id
    AND p.status = 'active'
    AND p.effective_from <= v_business_date
    AND (p.effective_until IS NULL OR p.effective_until > v_business_date)
  ORDER BY p.effective_from DESC
  LIMIT 1;

  SELECT period_start
  INTO v_period_start
  FROM app_private.investor_period_for_date(
    v_business_date,
    v_part.period_start_day,
    v_part.period_end_day
  );

  -- Use the same lock key as stakeholder cash segregation so reserve edits
  -- and cash transfers cannot pass each other with stale reserve values.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_usaha_id::text || ':' || v_period_start::text, 0)
  );

  SELECT count(*)
  INTO v_participation_count
  FROM public.investor_participation p
  WHERE p.usaha_id = p_usaha_id
    AND p.status = 'active'
    AND p.effective_from <= v_business_date
    AND (p.effective_until IS NULL OR p.effective_until > v_business_date);

  IF v_participation_count <> 1 THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: konfigurasi kas berubah; muat ulang sebelum menyimpan saldo minimum'
      USING ERRCODE = '23514';
  END IF;

  SELECT p.*
  INTO v_part
  FROM public.investor_participation p
  WHERE p.usaha_id = p_usaha_id
    AND p.status = 'active'
    AND p.effective_from <= v_business_date
    AND (p.effective_until IS NULL OR p.effective_until > v_business_date)
  ORDER BY p.effective_from DESC
  LIMIT 1
  FOR UPDATE;

  SELECT period_start
  INTO v_locked_period_start
  FROM app_private.investor_period_for_date(
    v_business_date,
    v_part.period_start_day,
    v_part.period_end_day
  );

  IF v_locked_period_start IS DISTINCT FROM v_period_start THEN
    RAISE EXCEPTION 'BUSINESS_CONFLICT: rentang periode berubah; muat ulang sebelum menyimpan saldo minimum'
      USING ERRCODE = '23514';
  END IF;

  v_hash := md5(jsonb_build_object(
    'usaha_id', p_usaha_id,
    'participation_id', v_part.participation_id,
    'business_date', v_business_date,
    'reserve_amount', p_reserve_amount
  )::text);

  INSERT INTO public.idempotency_key(
    usaha_id, actor_auth_user_id, key, command_name, request_hash
  )
  VALUES (
    p_usaha_id, auth.uid(), btrim(p_idempotency_key),
    'set_operational_cash_reserve', v_hash
  )
  ON CONFLICT (usaha_id, actor_auth_user_id, command_name, key) DO NOTHING
  RETURNING idempotency_key_id INTO v_idempotency_id;

  IF v_idempotency_id IS NULL THEN
    SELECT response_body, request_hash
    INTO v_existing_response, v_existing_hash
    FROM public.idempotency_key
    WHERE usaha_id = p_usaha_id
      AND actor_auth_user_id = auth.uid()
      AND command_name = 'set_operational_cash_reserve'
      AND key = btrim(p_idempotency_key);

    IF v_existing_hash IS DISTINCT FROM v_hash THEN
      RAISE EXCEPTION 'BUSINESS_CONFLICT: idempotency key sudah digunakan untuk pengaturan berbeda'
        USING ERRCODE = '23505';
    END IF;

    IF v_existing_response IS NOT NULL THEN
      RETURN v_existing_response;
    END IF;

    RAISE EXCEPTION 'UNKNOWN_OUTCOME: hasil penyimpanan saldo minimum belum dapat dipastikan'
      USING ERRCODE = '40001';
  END IF;

  v_previous_amount := v_part.operational_reserve_amount;

  IF v_previous_amount IS DISTINCT FROM p_reserve_amount THEN
    UPDATE public.investor_participation
    SET operational_reserve_amount = p_reserve_amount
    WHERE participation_id = v_part.participation_id
      AND usaha_id = p_usaha_id
      AND status = 'active';

    INSERT INTO public.audit_log(
      usaha_id, actor_auth_user_id, actor_akun_admin_id, action,
      entity_type, entity_id, source_application, request_id, change_summary
    )
    VALUES (
      p_usaha_id, auth.uid(), v_admin_id, 'set_operational_cash_reserve',
      'investor_participation', v_part.participation_id, 'admin-command',
      p_request_id,
      jsonb_build_object(
        'previous_reserve_amount', v_previous_amount,
        'new_reserve_amount', p_reserve_amount,
        'business_date', v_business_date,
        'timezone', v_timezone
      )
    );

    INSERT INTO public.outbox_event(
      usaha_id, event_type, aggregate_type, aggregate_id, payload
    )
    VALUES (
      p_usaha_id, 'finance.operational_reserve.changed',
      'investor_participation', v_part.participation_id,
      jsonb_build_object(
        'participation_id', v_part.participation_id,
        'previous_reserve_amount', v_previous_amount,
        'operational_reserve_amount', p_reserve_amount,
        'business_date', v_business_date
      )
    );
  END IF;

  v_response := jsonb_build_object(
    'status', 'recorded',
    'participation_id', v_part.participation_id,
    'previous_reserve_amount', v_previous_amount,
    'operational_reserve_amount', p_reserve_amount,
    'business_date', v_business_date
  );

  UPDATE public.idempotency_key
  SET response_status = 200,
      response_body = v_response
  WHERE idempotency_key_id = v_idempotency_id;

  RETURN v_response;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_operational_cash_policy(p_usaha_id uuid)
RETURNS jsonb
LANGUAGE sql
SET search_path TO ''
AS $function$
  SELECT app_private.get_operational_cash_policy(p_usaha_id);
$function$;

CREATE OR REPLACE FUNCTION public.command_set_operational_cash_reserve(
  p_usaha_id uuid,
  p_reserve_amount numeric,
  p_idempotency_key text,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE sql
SET search_path TO ''
AS $function$
  SELECT app_private.command_set_operational_cash_reserve(
    p_usaha_id, p_reserve_amount, p_idempotency_key, p_request_id
  );
$function$;

REVOKE ALL ON FUNCTION app_private.get_operational_cash_policy(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.command_set_operational_cash_reserve(uuid, numeric, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_operational_cash_policy(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.command_set_operational_cash_reserve(uuid, numeric, text, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.get_operational_cash_policy(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.command_set_operational_cash_reserve(uuid, numeric, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_operational_cash_policy(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.command_set_operational_cash_reserve(uuid, numeric, text, uuid) TO authenticated;
