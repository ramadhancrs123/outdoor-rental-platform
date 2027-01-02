-- Smart Booking checkout may consume only units locked to that same booking.
-- A normal walk-in has no checkout context, so booking-status units remain unavailable.
DO $migration$
DECLARE
  v_definition text;
  v_original text := '        AND ub.status = ''ready''';
  v_replacement text := '        AND (ub.status = ''ready'' OR (ub.status = ''booking'' AND app_private.is_akasha_smart_booking_locked_unit_for_rental(p_usaha_id, ub.unit_barang_id, NULL)))';
  v_occurrences integer;
BEGIN
  v_definition := pg_get_functiondef(
    'app_private.command_create_direct_rental(uuid,uuid,timestamp with time zone,timestamp with time zone,jsonb,text,text,uuid)'::regprocedure
  );

  v_occurrences := (
    length(v_definition) - length(replace(v_definition, v_original, ''))
  ) / length(v_original);

  IF v_occurrences <> 2 THEN
    RAISE EXCEPTION
      'Migration guard: expected 2 direct-rental capacity checks, found %',
      v_occurrences;
  END IF;

  v_definition := replace(v_definition, v_original, v_replacement);
  EXECUTE v_definition;
END;
$migration$;
