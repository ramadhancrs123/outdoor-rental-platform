-- Sold serialized units are historical assets and must no longer be counted
-- as operational inventory. Keep inactive distinct from sold for audit.

DO $migration$
DECLARE
  v_signature regprocedure := 'public.inventory_product_overview(uuid)'::regprocedure;
  v_definition text;
  v_patched text;
  v_old text := '    count(u.unit_barang_id) FILTER (WHERE u.status <> ''inactive'')::bigint,';
  v_new text := '    count(u.unit_barang_id) FILTER (WHERE u.status NOT IN (''inactive'',''sold''))::bigint,';
BEGIN
  v_definition := pg_get_functiondef(v_signature);
  v_patched := replace(v_definition, v_old, v_new);

  IF v_patched = v_definition
     AND position(v_new IN v_definition) = 0 THEN
    RAISE EXCEPTION 'EXPECTED_PATCH_MISSING: inventory_product_overview sold-unit exclusion';
  END IF;

  IF v_patched <> v_definition THEN
    EXECUTE v_patched;
  END IF;
END;
$migration$;

DO $migration$
DECLARE
  v_signature regprocedure :=
    'app_private.akasha_smart_booking_component_availability(uuid,uuid,uuid,numeric,timestamptz,date,date,numeric)'::regprocedure;
  v_definition text;
  v_patched text;
  v_old text := '    count(*) FILTER (WHERE ub.status <> ''inactive'')::integer,';
  v_new text := '    count(*) FILTER (WHERE ub.status NOT IN (''inactive'',''sold''))::integer,';
BEGIN
  v_definition := pg_get_functiondef(v_signature);
  v_patched := replace(v_definition, v_old, v_new);

  IF v_patched = v_definition
     AND position(v_new IN v_definition) = 0 THEN
    RAISE EXCEPTION 'EXPECTED_PATCH_MISSING: Smart Booking sold-unit exclusion';
  END IF;

  IF v_patched <> v_definition THEN
    EXECUTE v_patched;
  END IF;
END;
$migration$;
