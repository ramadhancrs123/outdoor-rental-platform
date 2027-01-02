-- Include the lock state and customer contact in the existing authenticated portal projection.
DO $migration$
DECLARE
  v_definition text;
  v_original text := '    ''customer_name'', v_booking.customer_name,';
  v_replacement text := '    ''customer_name'', v_booking.customer_name,' || E'\n' ||
    '    ''customer_phone'', v_booking.customer_phone,' || E'\n' ||
    '    ''stock_lock_status'', v_booking.stock_lock_status,';
BEGIN
  v_definition := pg_get_functiondef(
    'app_private.get_akasha_smart_booking_portal(text)'::regprocedure
  );

  IF position(v_original IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Migration guard: Smart Booking portal projection anchor not found';
  END IF;

  IF position('customer_phone' IN v_definition) > 0
     OR position('stock_lock_status' IN v_definition) > 0 THEN
    RAISE EXCEPTION 'Migration guard: portal fields are already present; inspect current definition';
  END IF;

  v_definition := replace(v_definition, v_original, v_replacement);
  EXECUTE v_definition;
END;
$migration$;
