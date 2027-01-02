CREATE OR REPLACE FUNCTION app_private.get_akasha_smart_booking_customer_lock_status(
  p_session_token text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_status text;
  v_phone text;
BEGIN
  SELECT b.stock_lock_status, b.customer_phone
    INTO v_status, v_phone
  FROM app_private.akasha_smart_booking_customer_session s
  JOIN app_private.akasha_smart_booking b
    ON b.usaha_id = s.usaha_id
   AND b.smart_booking_id = s.smart_booking_id
  WHERE s.session_token_hash = app_private.akasha_smart_booking_hmac(
      'portal-session', p_session_token
    )
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND NOT EXISTS (
      SELECT 1 FROM app_private.akasha_smart_booking_archive a
      WHERE a.usaha_id = b.usaha_id
        AND a.smart_booking_id = b.smart_booking_id
    )
  LIMIT 1;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'SESSION_INVALID: sesi portal tidak valid atau telah berakhir'
      USING ERRCODE = '28000';
  END IF;

  RETURN jsonb_build_object(
    'stock_lock_status', v_status,
    'customer_phone', v_phone
  );
END;
$function$;
