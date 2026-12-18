# Akasha Smart Booking — Phase 6 Verification

**Tanggal:** 10 November 2026 (Asia/Jakarta)
**Keputusan:** HOLD — belum siap dipromosikan ke produksi.

## Cakupan yang lulus

### Browser E2E lokal (Playwright/Chromium)

Customer flow diuji pada viewport 390×844 dan 1280×800:
- /booking dan /booking/checkout redirect ke /katalog.
- Pemilihan rental dan pembelian memerlukan konfirmasi eksplisit.
- Keranjang campuran rental + pembelian, review akhir, periode rental, data customer, dan pemberitahuan stok tidak dikunci tampil benar.
- Payload POST memuat rental lines, purchase lines, tanggal rental, dan UUID Idempotency-Key.
- API booking sengaja di-mock di browser. Halaman sukses, referensi, kode akses, private link, QR, export PNG (signature valid), dan export PDF (signature valid) lulus.
- Portal menampilkan login kode akses dan noindex. GET portal tanpa sesi menerima 401, sesuai kontrak.

Admin flow diuji dalam kondisi authenticated pada 390×844 dan 1280×800:
- Antrean Smart Booking dimuat, disclosure no-stock-lock tampil.
- Search no-match dan reset berfungsi.
- Tidak ditemukan horizontal overflow, page error, console error, HTTP error, atau request failure.

Semua skenario browser di atas lulus. Customer POST menggunakan mock dan tidak menulis data; Admin browser bersifat read-only.

### Otomatis

**Web**
- Smart Booking tests: 15/15.
- TypeScript: lulus.
- ESLint terarah Smart Booking: lulus.
- Next.js production build: lulus; 16 static pages dihasilkan dan route API Smart Booking masuk build.

**Admin**
- Vitest serial: 62 test files, 340/340 tests lulus.
- TypeScript: lulus.
- ESLint terarah Smart Booking: lulus.
- Refine/Vite production build: lulus, 3.409 modules.
- Full repository ESLint belum lulus: 15 errors dan 9 warnings, berasal dari Finance, Hiking, reservasi, serta Edge Functions Hiking yang tidak terkait Smart Booking. ESLint terarah Smart Booking tetap lulus.
- Build masih memberi peringatan ukuran chunk besar (sekitar 1,69 MB dan 1,19 MB sebelum gzip).

## Backend dan keamanan produksi

- Smart Booking migrations terdaftar pada production migration history.
- Edge Function akasha-smart-booking ACTIVE version 7, verify_jwt aktif.
- Tabel internal berada di schema private, RLS aktif, anon/authenticated tidak punya SELECT langsung.
- Mutation functions internal bukan executable untuk anon/authenticated; Admin wrappers menolak anon dan memeriksa membership/permission.
- Edge probes tanpa write: allowed origin 204, disallowed origin 403, wrong method 405, POST tanpa ingress secret 401, payload terlalu besar 413.
- Security Advisor juga menampilkan 21 authenticated SECURITY DEFINER execution warnings. Audit RPC Smart Booking menemukan anon tidak memiliki EXECUTE pada wrapper publik; wrapper memakai permission/membership guard dan internal mutation functions tidak dapat dieksekusi oleh anon/authenticated. Warning tetap perlu ditinjau sebagai bagian audit semua RPC.
- Performance Advisor menandai 3 foreign key tanpa index pada tabel conversion; ukur query plan dan tambahkan index yang terbukti diperlukan sebelum beban produksi meningkat.
- SQL atomic conversion telah diperiksa untuk delegasi ke command rental/sale, row lock, idempotency dan revision guard. Ini bukan bukti transaksi nyata berhasil.

## Temuan / blocker

1. Production helper app_private.has_usaha_access(uuid) memeriksa membership aktif tetapi tidak memeriksa revoked_at IS NULL. Guard Admin lain memeriksanya. Saat audit tidak ditemukan membership dengan revoked_at terisi; tetap perlu rekonsiliasi dan regression test.
2. Full Admin ESLint gagal: 15 errors dan 9 warnings di modul Finance, Hiking, dan Edge Functions Hiking yang tidak terkait Smart Booking. Targeted Smart Booking lint tetap bersih.
3. Supabase Security Advisor menyatakan Leaked Password Protection belum aktif untuk Supabase Auth.
4. Belum tersedia Supabase staging/QA branch. Tidak dilakukan booking nyata, renter creation/reuse, change approval, Walk-in, atau atomic checkout di production karena akan mengubah data rental, stok, dan keuangan.
5. Deployment Vercel READY yang ada masih memakai commit sebelum Smart Booking. Web production /booking masih halaman lama dan /booking/portal 404. Admin 200 dari SPA fallback tidak membuktikan modul Smart Booking sudah deploy.
6. Belum ada Preview deployment untuk verifikasi setelah commit lokal.

## Urutan sebelum promosi

1. Sediakan QA project/branch terisolasi dengan tenant, Admin, renter, catalog, receiving account, stok, dan transaksi fixture.
2. Jalankan E2E real backend hingga mixed booking, customer login, change request, approval, Walk-in prefill, atomic checkout, inventory/payment linkage, tracking, rollback, retry/idempotency, dan concurrency.
3. Perbaiki atau tegaskan kontrak revoked membership pada has_usaha_access.
4. Selesaikan atau beri waiver eksplisit untuk 15 error full lint.
5. Push commit yang direview dan deploy Web/Admin ke Vercel Preview; verifikasi env, ingress, runtime log, dan full E2E.
6. Promosikan ke production hanya setelah QA dan Preview lulus.

**Tidak ada Git push, PR, deploy Vercel, booking produksi, atau checkout operasional yang dilakukan dalam validasi ini.**
