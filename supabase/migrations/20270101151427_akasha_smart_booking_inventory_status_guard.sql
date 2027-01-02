DO $migration$
DECLARE
  v_definition text;
  v_original text;
  v_replacement text;
BEGIN
  v_definition := pg_get_functiondef(
    'app_private.command_set_inventory_unit_operational_status(uuid,uuid,text,text,text,timestamp with time zone,text,uuid)'::regprocedure
  );

  v_original := '  IF v_unit.status = ''rented'' THEN';
  v_replacement := '  IF v_unit.status = ''booking'' THEN' || E'\n' ||
    '    RAISE EXCEPTION ''BUSINESS_CONFLICT: unit sedang dikunci untuk Smart Booking. Kelola unit melalui detail booking terlebih dahulu.'' USING ERRCODE=''23514'';' || E'\n' ||
    '  END IF;' || E'\n\n' ||
    v_original;

  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: inventory status transition anchor not found';
  END IF;

  v_definition := replace(v_definition, v_original, v_replacement);
  EXECUTE v_definition;
END;
$migration$;
