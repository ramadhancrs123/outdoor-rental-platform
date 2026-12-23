-- Keep the legacy Smart Booking availability overload consistent with the
-- current read model: archived and sold serialized units are not operational
-- stock and must not inflate total_serialized_units.

DO $migration$
DECLARE
  v_signature regprocedure :=
    'app_private.akasha_smart_booking_component_availability(uuid,uuid,uuid,numeric,timestamptz,numeric)'::regprocedure;
  v_definition text;
  v_patched text;
  v_old text := '    count(*)::integer,';
  v_new text := '    count(*) FILTER (WHERE ub.status NOT IN (''inactive'',''sold''))::integer,';
BEGIN
  v_definition := pg_get_functiondef(v_signature);
  v_patched := replace(v_definition, v_old, v_new);

  IF v_patched = v_definition
     AND position(v_new IN v_definition) = 0 THEN
    RAISE EXCEPTION 'EXPECTED_PATCH_MISSING: legacy Smart Booking active serialized units';
  END IF;

  IF v_patched <> v_definition THEN
    EXECUTE v_patched;
  END IF;
END;
$migration$;
