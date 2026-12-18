CREATE OR REPLACE FUNCTION app_private.get_rental_export_pack(
  p_usaha_id uuid,
  p_start_at timestamptz,
  p_end_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_timezone text := 'Asia/Jakarta';
  v_late_fee_enabled boolean;
  v_late_fee_per_hour numeric;
  v_default_tolerance_hours numeric;
  v_total_rentals bigint;
  v_rental_rows jsonb := '[]'::jsonb;
  v_rental_ids text[] := '{}'::text[];
  v_detail_rows jsonb := '[]'::jsonb;
  v_detail_ids text[] := '{}'::text[];
  v_assignment_rows jsonb := '[]'::jsonb;
  v_component_rows jsonb := '[]'::jsonb;
  v_renter_rows jsonb := '[]'::jsonb;
  v_renter_ids text[] := '{}'::text[];
  v_payment_rows jsonb := '[]'::jsonb;
  v_review_rows jsonb := '[]'::jsonb;
  v_assessment_rows jsonb := '{}'::jsonb;
  v_barang_rows jsonb := '[]'::jsonb;
  v_varian_rows jsonb := '[]'::jsonb;
  v_paket_rows jsonb := '[]'::jsonb;
BEGIN
  IF NOT app_private.has_usaha_access(p_usaha_id) THEN
    RAISE EXCEPTION 'AUTHORIZATION_ERROR: admin tidak memiliki akses ke usaha' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(timezone, 'Asia/Jakarta'),
         late_fee_enabled,
         late_fee_per_hour,
         default_tolerance_hours
    INTO v_timezone, v_late_fee_enabled, v_late_fee_per_hour, v_default_tolerance_hours
    FROM public.usaha
   WHERE usaha_id = p_usaha_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Usaha aktif tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  v_total_rentals := (
    SELECT count(*) FROM public.penyewaan
     WHERE usaha_id = p_usaha_id
       AND jadwal_mulai >= p_start_at
       AND jadwal_mulai < p_end_at
  );

  v_rental_rows := (
    SELECT coalesce(jsonb_agg(r ORDER BY r.jadwal_mulai DESC, r.nomor_penyewaan DESC), '[]'::jsonb)
      FROM (
        SELECT * FROM public.penyewaan
         WHERE usaha_id = p_usaha_id
           AND jadwal_mulai >= p_start_at
           AND jadwal_mulai < p_end_at
         ORDER BY jadwal_mulai DESC, nomor_penyewaan DESC
         LIMIT 10001
      ) r
  );

  v_rental_ids := (
    SELECT coalesce(array_agg(r.penyewaan_id::text), '{}'::text[])
      FROM public.penyewaan r
     WHERE r.usaha_id = p_usaha_id
       AND r.jadwal_mulai >= p_start_at
       AND r.jadwal_mulai < p_end_at
  );

  v_detail_rows := (
    SELECT coalesce(jsonb_agg(d ORDER BY d.created_at ASC, d.detail_penyewaan_id ASC), '[]'::jsonb)
      FROM public.detail_penyewaan d
     WHERE d.usaha_id = p_usaha_id
       AND d.penyewaan_id::text = ANY(v_rental_ids)
  );
  v_detail_ids := (
    SELECT coalesce(array_agg(d.detail_penyewaan_id::text), '{}'::text[])
      FROM public.detail_penyewaan d
     WHERE d.usaha_id = p_usaha_id
       AND d.penyewaan_id::text = ANY(v_rental_ids)
  );

  v_assignment_rows := (
    SELECT coalesce(jsonb_agg(a ORDER BY a.ditetapkan_at ASC), '[]'::jsonb)
      FROM public.penetapan_unit a
     WHERE a.usaha_id = p_usaha_id
       AND a.detail_penyewaan_id::text = ANY(v_detail_ids)
       AND a.status = 'assigned'
  );

  v_component_rows := (
    SELECT coalesce(jsonb_agg(c ORDER BY c.created_at ASC, c.komponen_penyewaan_id ASC), '[]'::jsonb)
      FROM public.komponen_penyewaan c
     WHERE c.usaha_id = p_usaha_id
       AND c.detail_penyewaan_id::text = ANY(v_detail_ids)
  );

  v_renter_ids := (
    SELECT coalesce(array_agg(DISTINCT r.penyewa_id::text), '{}'::text[])
      FROM public.penyewaan r
     WHERE r.usaha_id = p_usaha_id
       AND r.penyewaan_id::text = ANY(v_rental_ids)
  );
  v_renter_rows := (
    SELECT coalesce(jsonb_agg(p), '[]'::jsonb)
      FROM public.penyewa p
     WHERE p.usaha_id = p_usaha_id
       AND p.penyewa_id::text = ANY(v_renter_ids)
  );

  v_payment_rows := (
    SELECT coalesce(jsonb_agg(p ORDER BY p.dibayar_at ASC, p.pembayaran_id ASC), '[]'::jsonb)
      FROM public.pembayaran p
     WHERE p.usaha_id = p_usaha_id
       AND p.penyewaan_id::text = ANY(v_rental_ids)
       AND p.status = 'recorded'
  );

  v_review_rows := (
    SELECT coalesce(jsonb_agg(e ORDER BY e.created_at ASC, e.evaluasi_konsekuensi_id ASC), '[]'::jsonb)
      FROM public.evaluasi_konsekuensi_penyewaan e
     WHERE e.usaha_id = p_usaha_id
       AND e.penyewaan_id::text = ANY(v_rental_ids)
       AND e.jenis_konsekuensi = 'late_fee'
  );

  IF v_late_fee_enabled THEN
    v_assessment_rows := (
      SELECT coalesce(jsonb_object_agg(r.penyewaan_id::text, a), '{}'::jsonb)
        FROM public.penyewaan r
        JOIN LATERAL app_private.calculate_rental_late_fee(p_usaha_id, r.penyewaan_id) a ON TRUE
       WHERE r.usaha_id = p_usaha_id
         AND r.penyewaan_id::text = ANY(v_rental_ids)
         AND r.status IN ('active', 'return_in_progress')
         AND (r.jadwal_kembali IS NULL OR r.jadwal_kembali < now())
    );
  END IF;

  v_barang_rows := (
    SELECT coalesce(jsonb_agg(b), '[]'::jsonb) FROM public.barang b WHERE b.usaha_id = p_usaha_id
  );
  v_varian_rows := (
    SELECT coalesce(jsonb_agg(v), '[]'::jsonb) FROM public.varian_barang v WHERE v.usaha_id = p_usaha_id
  );
  v_paket_rows := (
    SELECT coalesce(jsonb_agg(p), '[]'::jsonb) FROM public.paket_sewa p WHERE p.usaha_id = p_usaha_id
  );

  RETURN jsonb_build_object(
    'timezone', v_timezone,
    'late_fee_enabled', coalesce(v_late_fee_enabled, false),
    'late_fee_per_hour', coalesce(v_late_fee_per_hour, 0),
    'default_tolerance_hours', coalesce(v_default_tolerance_hours, 10),
    'total_rentals', v_total_rentals,
    'rentals', v_rental_rows,
    'detail_penyewaan', v_detail_rows,
    'penetapan_unit', v_assignment_rows,
    'komponen_penyewaan', v_component_rows,
    'penyewa', v_renter_rows,
    'pembayaran', v_payment_rows,
    'evaluasi_konsekuensi', v_review_rows,
    'assessments', v_assessment_rows,
    'catalog', jsonb_build_object('barang', v_barang_rows, 'varian', v_varian_rows, 'paket', v_paket_rows)
  );
END;
$function$;

REVOKE ALL ON FUNCTION app_private.get_rental_export_pack(uuid, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_rental_export_pack(uuid, timestamptz, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_rental_export_pack(
  p_usaha_id uuid,
  p_start_at timestamptz,
  p_end_at timestamptz
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path TO ''
AS $function$
  SELECT app_private.get_rental_export_pack(p_usaha_id, p_start_at, p_end_at);
$function$;

REVOKE ALL ON FUNCTION public.get_rental_export_pack(uuid, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_rental_export_pack(uuid, timestamptz, timestamptz) TO authenticated;
