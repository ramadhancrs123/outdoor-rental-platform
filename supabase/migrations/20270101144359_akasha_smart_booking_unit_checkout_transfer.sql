-- Let a Smart Booking rental transaction consume only the physical units
-- already locked for the same booking. Ordinary walk-in stays READY-only.

CREATE OR REPLACE FUNCTION app_private.is_akasha_smart_booking_locked_unit_for_rental(
  p_usaha_id uuid,
  p_unit_barang_id uuid,
  p_penyewaan_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM app_private.akasha_smart_booking_unit_lock ul
    WHERE ul.usaha_id = p_usaha_id
      AND ul.unit_barang_id = p_unit_barang_id
      AND ul.released_at IS NULL
      AND (
        ul.smart_booking_id::text =
          nullif(current_setting('app.akasha_smart_booking_checkout_id', true), '')
        OR EXISTS (
          SELECT 1
          FROM public.penyewaan r
          JOIN app_private.akasha_smart_booking b
            ON b.usaha_id = r.usaha_id
           AND b.reservasi_id = r.reservasi_id
          WHERE r.usaha_id = p_usaha_id
            AND r.penyewaan_id = p_penyewaan_id
            AND b.smart_booking_id = ul.smart_booking_id
        )
      )
  );
$function$;

DO $migration$
DECLARE
  v_definition text;
  v_original text;
  v_replacement text;
BEGIN
  -- Rental candidate projection: expose booking units only to their own rental.
  v_definition := pg_get_functiondef(
    'app_private.find_inventory_unit_candidates(uuid,uuid,uuid,timestamp with time zone,timestamp with time zone,uuid,uuid,integer)'::regprocedure
  );

  v_original := '    (c.status = ''ready'' AND NOT c.conflict) AS eligibility,';
  v_replacement := '    ((c.status = ''ready'' OR (c.status = ''booking'' AND app_private.is_akasha_smart_booking_locked_unit_for_rental(p_usaha_id, c.unit_barang_id, p_exclude_penyewaan_id))) AND NOT c.conflict) AS eligibility,';
  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: find_inventory_unit_candidates eligibility fragment not found';
  END IF;
  v_definition := replace(v_definition, v_original, v_replacement);

  v_original := '      WHEN c.status <> ''ready'' THEN ''STATUS_NOT_READY''';
  v_replacement := '      WHEN c.status <> ''ready'' AND NOT (c.status = ''booking'' AND app_private.is_akasha_smart_booking_locked_unit_for_rental(p_usaha_id, c.unit_barang_id, p_exclude_penyewaan_id)) THEN ''STATUS_NOT_READY''';
  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: find_inventory_unit_candidates reason fragment not found';
  END IF;
  v_definition := replace(v_definition, v_original, v_replacement);

  v_original := '  ORDER BY c.preferred DESC, (c.status = ''ready'' AND NOT c.conflict) DESC, c.unit_code ASC';
  v_replacement := '  ORDER BY c.preferred DESC, ((c.status = ''ready'' OR (c.status = ''booking'' AND app_private.is_akasha_smart_booking_locked_unit_for_rental(p_usaha_id, c.unit_barang_id, p_exclude_penyewaan_id))) AND NOT c.conflict) DESC, c.unit_code ASC';
  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: find_inventory_unit_candidates order fragment not found';
  END IF;
  v_definition := replace(v_definition, v_original, v_replacement);
  EXECUTE v_definition;

  -- The database assignment guard accepts only a unit locked for this rental.
  v_definition := pg_get_functiondef('app_private.validate_unit_assignment()'::regprocedure);
  v_original := '  IF v_status IS DISTINCT FROM ''ready'' THEN';
  v_replacement := '  IF v_status IS DISTINCT FROM ''ready'' AND NOT (v_status = ''booking'' AND app_private.is_akasha_smart_booking_locked_unit_for_rental(NEW.usaha_id, NEW.unit_barang_id, (SELECT dp.penyewaan_id FROM public.detail_penyewaan dp WHERE dp.usaha_id = NEW.usaha_id AND dp.detail_penyewaan_id = NEW.detail_penyewaan_id))) THEN';
  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: validate_unit_assignment status fragment not found';
  END IF;
  v_definition := replace(v_definition, v_original, v_replacement);
  EXECUTE v_definition;

  v_definition := pg_get_functiondef(
    'app_private.command_assign_rental_unit_checked(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,uuid)'::regprocedure
  );
  v_original := '  IF v_unit.status <> ''ready'' THEN';
  v_replacement := '  IF v_unit.status <> ''ready'' AND NOT (v_unit.status = ''booking'' AND app_private.is_akasha_smart_booking_locked_unit_for_rental(p_usaha_id, p_unit_barang_id, p_penyewaan_id)) THEN';
  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: command_assign_rental_unit_checked status fragment not found';
  END IF;
  v_definition := replace(v_definition, v_original, v_replacement);
  EXECUTE v_definition;

  -- Direct rental capacity counts the current booking's own locked units once,
  -- but never exposes those units to another checkout.
  v_definition := pg_get_functiondef(
    'app_private.validate_direct_rental_capacity(uuid,timestamp with time zone,timestamp with time zone,jsonb)'::regprocedure
  );
  v_original := '      AND ub.status = ''ready''';
  v_replacement := '      AND (ub.status = ''ready'' OR (ub.status = ''booking'' AND app_private.is_akasha_smart_booking_locked_unit_for_rental(p_usaha_id, ub.unit_barang_id, NULL)))';
  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: validate_direct_rental_capacity READY filter not found';
  END IF;
  v_definition := replace(v_definition, v_original, v_replacement);
  EXECUTE v_definition;

  -- Keep the checkout command intact while enabling its nested activation
  -- commands to identify this booking's locked unit set.
  v_definition := pg_get_functiondef(
    'app_private.admin_checkout_akasha_smart_booking(uuid,integer,timestamp with time zone,timestamp with time zone,jsonb,jsonb,uuid,text,numeric,timestamp with time zone,text,jsonb,text,uuid,boolean)'::regprocedure
  );
  v_original := '  -- Each nested command re-resolves current catalog price, promo, rental';
  v_replacement := '  IF v_booking.stock_lock_status = ''locked'' THEN' || E'\n' ||
    '    PERFORM set_config(''app.akasha_smart_booking_checkout_id'', v_booking.smart_booking_id::text, true);' || E'\n' ||
    '  END IF;' || E'\n' ||
    '  -- Each nested command re-resolves current catalog price, promo, rental';
  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: Smart Booking checkout insertion point not found';
  END IF;
  v_definition := replace(v_definition, v_original, v_replacement);
  EXECUTE v_definition;

  -- At pickup, converted booking units become rented. Keep the original rental
  -- handover checks and audit behavior untouched.
  v_definition := pg_get_functiondef(
    'app_private.command_complete_rental_handover(uuid,uuid,timestamp with time zone,text,text,uuid)'::regprocedure
  );

  v_original := '    SELECT DISTINCT pu.unit_barang_id' || E'\n' ||
    '    FROM public.penetapan_unit pu' || E'\n' ||
    '    JOIN public.detail_penyewaan dp' || E'\n' ||
    '      ON dp.usaha_id = pu.usaha_id' || E'\n' ||
    '     AND dp.detail_penyewaan_id = pu.detail_penyewaan_id' || E'\n' ||
    '    WHERE pu.usaha_id = p_usaha_id' || E'\n' ||
    '      AND dp.penyewaan_id = p_penyewaan_id' || E'\n' ||
    '      AND pu.status = ''assigned''' || E'\n' ||
    '    ORDER BY pu.unit_barang_id';
  v_replacement := '    SELECT DISTINCT pu.unit_barang_id, ub.status' || E'\n' ||
    '    FROM public.penetapan_unit pu' || E'\n' ||
    '    JOIN public.detail_penyewaan dp' || E'\n' ||
    '      ON dp.usaha_id = pu.usaha_id' || E'\n' ||
    '     AND dp.detail_penyewaan_id = pu.detail_penyewaan_id' || E'\n' ||
    '    JOIN public.unit_barang ub' || E'\n' ||
    '      ON ub.usaha_id = pu.usaha_id' || E'\n' ||
    '     AND ub.unit_barang_id = pu.unit_barang_id' || E'\n' ||
    '    WHERE pu.usaha_id = p_usaha_id' || E'\n' ||
    '      AND dp.penyewaan_id = p_penyewaan_id' || E'\n' ||
    '      AND pu.status = ''assigned''' || E'\n' ||
    '    ORDER BY pu.unit_barang_id';
  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: rental handover unit loop not found';
  END IF;
  v_definition := replace(v_definition, v_original, v_replacement);

  v_original := '      AND ub.status = ''ready'';';
  v_replacement := '      AND (ub.status = ''ready'' OR (ub.status = ''booking'' AND EXISTS (' || E'\n' ||
    '        SELECT 1 FROM app_private.akasha_smart_booking_unit_lock ul' || E'\n' ||
    '        WHERE ul.usaha_id = p_usaha_id' || E'\n' ||
    '          AND ul.unit_barang_id = ub.unit_barang_id' || E'\n' ||
    '          AND ul.converted_to_penyewaan_id = p_penyewaan_id' || E'\n' ||
    '          AND ul.released_at IS NOT NULL' || E'\n' ||
    '      )));';
  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: rental handover READY update not found';
  END IF;
  v_definition := replace(v_definition, v_original, v_replacement);

  v_original := '      v_unit.unit_barang_id,' || E'\n' ||
    '      ''rental_pickup'',' || E'\n' ||
    '      v_handover_at,' || E'\n' ||
    '      ''ready'',' || E'\n' ||
    '      ''rented'',';
  v_replacement := '      v_unit.unit_barang_id,' || E'\n' ||
    '      ''rental_pickup'',' || E'\n' ||
    '      v_handover_at,' || E'\n' ||
    '      v_unit.status,' || E'\n' ||
    '      ''rented'',';
  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: rental handover history status not found';
  END IF;
  v_definition := replace(v_definition, v_original, v_replacement);
  EXECUTE v_definition;
END;
$migration$;

CREATE OR REPLACE FUNCTION app_private.transfer_smart_booking_unit_lock_to_rental()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_penyewaan_id uuid;
  v_reservasi_id uuid;
  v_smart_booking_id uuid;
  v_admin_id uuid;
  v_unit_code text;
  v_updated integer;
BEGIN
  IF NEW.status <> 'assigned' THEN
    RETURN NEW;
  END IF;

  SELECT p.penyewaan_id, p.reservasi_id
    INTO v_penyewaan_id, v_reservasi_id
  FROM public.detail_penyewaan dp
  JOIN public.penyewaan p
    ON p.usaha_id = dp.usaha_id
   AND p.penyewaan_id = dp.penyewaan_id
  WHERE dp.usaha_id = NEW.usaha_id
    AND dp.detail_penyewaan_id = NEW.detail_penyewaan_id;

  v_smart_booking_id := nullif(
    current_setting('app.akasha_smart_booking_checkout_id', true), ''
  )::uuid;

  IF v_smart_booking_id IS NULL AND v_reservasi_id IS NOT NULL THEN
    SELECT b.smart_booking_id
      INTO v_smart_booking_id
    FROM app_private.akasha_smart_booking b
    WHERE b.usaha_id = NEW.usaha_id
      AND b.reservasi_id = v_reservasi_id;
  END IF;

  IF v_smart_booking_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT aa.akun_admin_id INTO v_admin_id
  FROM public.akun_admin aa
  WHERE aa.auth_user_id = auth.uid()
    AND aa.status = 'active';

  SELECT u.kode_unit INTO v_unit_code
  FROM public.unit_barang u
  WHERE u.usaha_id = NEW.usaha_id
    AND u.unit_barang_id = NEW.unit_barang_id;

  UPDATE app_private.akasha_smart_booking_unit_lock ul
  SET released_at = now(),
      release_reason = 'Dialihkan ke transaksi rental',
      converted_to_penyewaan_id = v_penyewaan_id
  WHERE ul.usaha_id = NEW.usaha_id
    AND ul.smart_booking_id = v_smart_booking_id
    AND ul.unit_barang_id = NEW.unit_barang_id
    AND ul.released_at IS NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated > 0 THEN
    INSERT INTO public.riwayat_unit (
      usaha_id, unit_barang_id, jenis_kejadian, terjadi_at,
      status_sebelum, status_sesudah, sumber_type, sumber_id,
      actor_akun_admin_id, catatan, metadata
    )
    VALUES (
      NEW.usaha_id, NEW.unit_barang_id, 'BOOKING_UNIT_ASSIGNED', now(),
      'booking', 'booking', 'penyewaan', v_penyewaan_id,
      v_admin_id,
      'Unit booking dialihkan ke transaksi ' || coalesce(v_unit_code, ''),
      jsonb_build_object(
        'smart_booking_id', v_smart_booking_id,
        'penyewaan_id', v_penyewaan_id,
        'penetapan_unit_id', NEW.penetapan_unit_id
      )
    );

    UPDATE app_private.akasha_smart_booking b
    SET stock_lock_status = 'not_locked'
    WHERE b.usaha_id = NEW.usaha_id
      AND b.smart_booking_id = v_smart_booking_id
      AND b.stock_lock_status = 'locked'
      AND NOT EXISTS (
        SELECT 1
        FROM app_private.akasha_smart_booking_unit_lock ul
        WHERE ul.usaha_id = NEW.usaha_id
          AND ul.smart_booking_id = v_smart_booking_id
          AND ul.released_at IS NULL
      );
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_transfer_smart_booking_unit_lock_to_rental
  ON public.penetapan_unit;
CREATE TRIGGER trg_transfer_smart_booking_unit_lock_to_rental
AFTER INSERT OR UPDATE OF status ON public.penetapan_unit
FOR EACH ROW
EXECUTE FUNCTION app_private.transfer_smart_booking_unit_lock_to_rental();
