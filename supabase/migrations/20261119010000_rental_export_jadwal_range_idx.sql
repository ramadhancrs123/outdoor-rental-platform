CREATE INDEX IF NOT EXISTS penyewaan_usaha_jadwal_mulai_nomor_idx
  ON public.penyewaan (usaha_id, jadwal_mulai DESC, nomor_penyewaan DESC);
