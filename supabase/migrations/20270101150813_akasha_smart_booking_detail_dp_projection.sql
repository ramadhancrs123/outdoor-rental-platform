DO $migration$
DECLARE
  v_definition text;
  v_original text;
  v_replacement text;
BEGIN
  v_definition := pg_get_functiondef(
    'app_private.admin_get_akasha_smart_booking(uuid)'::regprocedure
  );

  v_original := '    ''quote_total'', v_booking.quote_total,' || E'\n' ||
                '    ''currency_code'', v_booking.currency_code,';
  v_replacement := '    ''quote_total'', v_booking.quote_total,' || E'\n' ||
                   '    ''dp_amount'', v_booking.dp_amount,' || E'\n' ||
                   '    ''currency_code'', v_booking.currency_code,';

  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: Smart Booking detail quote_total projection anchor not found';
  END IF;

  v_definition := replace(v_definition, v_original, v_replacement);
  EXECUTE v_definition;
END;
$migration$;
