# AKASHA ASSISTANT — Tool Catalog per Modul dan Lintas Modul

**Jenis dokumen:** Product capability map, AI tool registry specification, dan rollout plan
**Tanggal audit:** 23 Desember 2026
**Repository:** PROJECT-SYSTEM/rental-outdoor/rental-admin/
**Baseline:** 53fb3d7b008bcd8b045fecd8824ec41f870b1fe4
**Produk:** Rental Admin — Akasha Outdoor
**Pengguna utama:** Admin operasional dan pemilik Usaha
**Bukan scope:** Customer chatbot dan Investor Portal

---

## 1. Ringkasan keputusan

Akasha Assistant perlu dikembangkan sebagai **operational copilot**, bukan sekadar chatbot. Admin seharusnya dapat menyampaikan tujuan pekerjaan dengan bahasa natural. Assistant kemudian mengumpulkan data dari modul yang relevan, menghitung kondisi melalui backend deterministik, menyusun langkah kerja, menyiapkan proposal, meminta persetujuan ketika tindakan berdampak pada bisnis, menjalankan command resmi, dan memverifikasi hasilnya.

### Temuan penting dari baseline repository

1. Baseline memiliki 9 function tools. Registry source kini memuat 53 tool: 15 tool P0, 27 tool modul/laporan read/proposal awal, serta dua command khusus Smart Booking (create dan koreksi item). Komposisinya 50 read/analysis, satu proposal-preparation, dan dua Smart Booking mutation.
2. Migration Supabase untuk create dan koreksi item Smart Booking sudah diterapkan dan fungsi/ACL-nya diverifikasi. Source Edge Function serta frontend sudah diimplementasikan dan divalidasi secara lokal, tetapi belum dipromosikan ke production.
3. Banyak domain service sudah tersedia di aplikasi — seperti rental, pengembalian, pemeriksaan, perawatan, keuangan, POS, pemasok, katalog, dan penyewa — tetapi **fungsi service tersebut belum otomatis menjadi AI tool**. Masing-masing tetap membutuhkan kontrak server-side yang aman.
4. Mode Agent & Tasks belum memiliki task persisten. Proposal store/approval mempunyai fondasi migration dan UI lokal; deployment remote belum diverifikasi. Eksekusi bisnis yang dirancang saat ini dibatasi hanya pada create dan koreksi item Smart Booking.
5. Kebijakan intent saat ini mewajibkan tool database hanya untuk beberapa intent Inventaris, riwayat Inventaris, pengadaan, dan availability. Cakupan modul lain masih sangat bergantung pada keputusan tool-calling model.
6. Dua mutation tool Smart Booking telah ditambahkan ke registry lokal. Tool selain create_smart_booking dan update_smart_booking_items tetap read-only. Klaim berhasil hanya boleh dibuat setelah backend command dan read-after-write berhasil.

### Rekomendasi utama

Pertahankan perluasan read/analysis lintas modul, tetapi fokuskan eksekusi langsung pada Smart Booking: create dari chat, koreksi daftar barang berbasis revision, availability monitoring, dan verifikasi hasil. Jangan menambah executor untuk pengembalian, pemeriksaan, perawatan, atau status inventaris Ready.

Jangan mulai dengan memberikan akses CRUD luas kepada model. Tujuan akhirnya adalah mengurangi perpindahan halaman dan pekerjaan manual, tanpa memindahkan otoritas data atau keputusan bisnis dari backend.

---

## 2. Status implementasi aktual

### 2.1 Sembilan tool AI yang saat ini benar-benar terdaftar

Source of truth: supabase/functions/akasha-assistant/index.ts dan assistant-policy.ts.

| # | Nama tool | Domain | Kemampuan aktual |
|---|---|---|---|
| 1 | get_smart_booking_summary | Smart Booking | Ringkasan jumlah dan status booking pada Usaha aktif. |
| 2 | list_smart_bookings | Smart Booking | Daftar booking dengan filter status, rentang pickup, pencarian, dan pagination. Nama serta nomor telepon pelanggan tidak dikirim ke model. |
| 3 | get_smart_booking_availability | Smart Booking + Inventaris | Proyeksi availability untuk satu booking; bukan stock lock atau jaminan. |
| 4 | get_smart_booking_conversion | Smart Booking + Penyewaan/Penjualan | Memeriksa apakah booking telah dikonversi menjadi transaksi operasional dan referensinya. |
| 5 | get_procurement_evidence | Pengadaan + Inventaris + Rental + Penjualan + Keuangan | Bukti historis dan snapshot satu produk/varian untuk evaluasi pengadaan; bukan rekomendasi jumlah beli otomatis. |
| 6 | predict_smart_booking_item_availability | Smart Booking + Inventaris | Proyeksi availability barang rental pada tanggal pickup–return tertentu. |
| 7 | search_inventory_catalog | Inventaris | Pencarian master produk, varian, dan unit fisik secara terpisah, termasuk status aktif/nonaktif. |
| 8 | get_inventory_history | Inventaris | Riwayat lifecycle unit dari riwayat_unit / v_admin_unit_history. |
| 9 | get_inventory_product_overview | Inventaris | Ringkasan inventaris serialized; bukan saldo stok quantity/POS. |

Sembilan tool tersebut memiliki definisi dan eksekutor eksplisit di Edge Function. Itulah daftar tool yang boleh disebut **LIVE pada AI backend** saat audit ini dilakukan.

### 2.2 Database workspace yang bukan chat tool

Frontend juga mempunyai fungsi pada src/features/akasha-assistant/database-service.ts:

- inventoryOverview → RPC akasha_assistant_inventory_overview
- predictBookingAvailability → RPC akasha_assistant_predict_booking_availability
- procurementEvidence → RPC akasha_assistant_procurement_evidence

Ketiganya dipakai workspace database-first yang memanggil Supabase secara langsung dari UI tanpa LLM. Fitur ini penting untuk menekan biaya model. Namun fungsi tersebut tidak boleh dihitung sebagai tool percakapan AI.

### 2.3 Batas backend yang sudah terbukti di source

- Request memerlukan access token Supabase yang valid.
- Backend memeriksa admin aktif dengan role super_admin, membership Usaha aktif dan tidak dicabut, serta status Usaha aktif.
- Tenant scope ditentukan dari sesi dan Usaha aktif. Domain reads memakai JWT pengguna dan akses database yang dibatasi RLS/permission.
- Argument tool divalidasi dengan allowlist, enum, batas panjang, tanggal, UUID, dan pagination.
- Model tidak boleh memberi SQL bebas, REST path bebas, atau nama RPC bebas.
- Batas eksekusi saat ini meliputi maksimum 4 tool rounds, 6 tool calls per turn, dan batas ukuran hasil tool.
- Provider/model tetap mengikuti pilihan eksplisit admin untuk Usaha tersebut. Penambahan domain tool tidak berarti menambahkan automatic model routing atau silent provider fallback.

### 2.4 Hal yang belum tersedia

| Kapabilitas | Status pada baseline |
|---|---|
| Read tools lintas modul admin yang dipetakan di katalog | Sudah ditambahkan pada registry lokal; validasi live per domain tetap diperlukan |
| Daily Operational Brief komposit | Belum |
| Deterministic routing untuk semua intent modul | Belum |
| Persistent agent task/job | Belum |
| Action proposal store | Skema dan RPC proposal/approval telah disiapkan; deployment remote harus diverifikasi |
| UI approval contract yang terhubung ke backend AI | Belum |
| AI action execution endpoint | Belum |
| Unified AI action audit dan read-after-write verification | Belum |
| Smart Booking create dan koreksi item | Source serta migration Supabase tersedia; migration dan ACL terverifikasi, Edge Function/frontend belum dipromosikan |

**Kesimpulan:** fondasi autentikasi, chat, bounded tool calling, read tools lintas modul, proposal, serta dua command Smart Booking telah tersedia pada source lokal. Migration command Smart Booking telah diterapkan di Supabase dan ACL telah diverifikasi. Fitur belum aktif melalui chat production sampai Edge Function dan frontend dipromosikan serta diuji pada data non-produksi.

### 2.5 Label yang digunakan di katalog

- **LIVE** — terdaftar dan dieksekusi sebagai AI function tool saat audit.
- **DB WORKSPACE** — dipanggil langsung oleh UI tanpa LLM.
- **DOMAIN SERVICE READY** — fungsi domain ada pada service aplikasi, tetapi belum berarti tersedia untuk AI.
- **PROPOSED** — tool yang direkomendasikan untuk dibuat.
- **PREPARE** — hanya menyusun draft/proposal, belum memutasi record bisnis.
- **SMART BOOKING COMMAND (LOCAL)** — create atau koreksi item booking melalui backend admin, dengan tenant authorization, catalog/tariff resolution, idempotency, revision guard, audit, dan verifikasi; belum production deployed.
- **APPROVAL REQUIRED** — eksekusi perlu persetujuan eksplisit dan pemeriksaan ulang oleh backend.
- **RESTRICTED** — dampak tinggi; memerlukan guard tambahan, re-authentication atau second approver, atau tetap UI-only.
- **EXCLUDED** — di luar wewenang Akasha Assistant admin.

---

## 3. Katalog tool per modul

Nama tool di bawah yang tidak berlabel LIVE adalah **kontrak yang diusulkan**, bukan klaim bahwa tool tersebut sudah dibuat. Kesiapan service domain ditulis terpisah dari kesiapan AI backend.

### 3.1 Dashboard dan Pusat Operasional

**Kebutuhan admin:** mengetahui apa yang harus dikerjakan hari ini, apa yang terlambat, apa yang menghambat unit, dan keputusan mana yang harus ditangani lebih dulu.

**PROPOSED — read / analysis**
- get_daily_operational_brief(date) — menyatukan pickup, pengembalian, booking yang perlu ditinjau, inspeksi, perawatan, rental terlambat, dan exception.
- list_operational_exceptions(filters) — daftar masalah yang memerlukan tindakan admin beserta alasan deterministik.
- get_operational_kpi_snapshot(period) — KPI operasional dengan definisi, periode, dan freshness.
- explain_operational_status(entity_type, entity_id) — menjelaskan mengapa suatu record masuk status atau antrean tertentu.
- get_admin_workload_queue(date, owner_filter) — mengelompokkan pekerjaan tertunda per admin bila ownership memang tercatat.

**Sumber lintas modul:** Smart Booking, Penyewaan, Pengembalian, Pemeriksaan, Perawatan, Inventaris, Pemberitahuan.

**Batas:** tanggal harus menggunakan timezone Usaha. Jangan menyebut task overdue tanpa memeriksa deadline, toleransi, status workflow, dan waktu saat ini. Prioritas harus dapat dijelaskan, bukan sekadar skor AI.

### 3.2 Inventaris

**LIVE**
- search_inventory_catalog
- get_inventory_history
- get_inventory_product_overview

**DB WORKSPACE**
- inventoryOverview

**DOMAIN SERVICE READY:** pembacaan lokasi, unit, produk, varian, operational context, package availability, quantity stock, stock movements, detail barang, QR lookup, kandidat unit, dan beberapa command untuk register, move, correct condition, mark ready, set status, reconciliation, serta quantity adjustment.

**PROPOSED — read / analysis**
- get_inventory_unit_detail(unit_id) — produk, varian, kode unit, lokasi, status lifecycle, kondisi ringkas, assignment aktif, dan waktu perubahan.
- list_inventory_attention_queue(filters) — unit inspection pending, maintenance, damaged, lost, atau lifecycle tidak konsisten.
- get_inventory_location_overview(location_id) — isi lokasi dengan pemisahan aset serialized dan stok quantity.
- get_quantity_stock_balance(product_id, variant_id) — saldo quantity dan unit satuannya.
- list_quantity_stock_movements(product_id, variant_id, period) — jejak mutasi quantity.
- compare_inventory_state(filters) — membandingkan unit dengan rental, return, inspection, maintenance, dan purchase receipt terkait.
- explain_inventory_capacity(product_id, variant_id, period) — menjelaskan serviceable capacity dan unit yang tidak dapat dipakai.

**PROPOSED — rekonsiliasi fisik**
- start_inventory_reconciliation(scope) — membuat sesi audit fisik dengan snapshot dan scope.
- record_inventory_observation(session_id, observation) — mencatat QR scan atau hasil hitung fisik.
- get_inventory_reconciliation_result(session_id) — mengelompokkan expected-not-found, unexpected-item, location mismatch, condition mismatch, lifecycle mismatch, quantity mismatch, dan duplicate scan.
- prepare_inventory_correction(discrepancy_id, resolution) — menyusun proposal koreksi beserta alasan dan expected state.

**APPROVAL REQUIRED**
- execute_approved_inventory_correction(proposal_id)
- execute_approved_unit_movement(proposal_id)
- execute_approved_quantity_adjustment(proposal_id)

**Batas domain:**
- Master produk, varian, unit serialized, dan stok quantity adalah entitas berbeda.
- Status master katalog active/inactive bukan status lifecycle unit.
- Inactive dan sold tidak boleh dijumlahkan sebagai kapasitas operasional aktif.
- Database tidak membuktikan keberadaan fisik barang.
- Unit yang tidak ditemukan harus menjadi discrepancy candidate, bukan otomatis dianggap hilang.
- Unit rented harus dicocokkan dengan rental assignment dan alur return.
- Quantity stock tidak boleh direpresentasikan sebagai unit fisik individual.

### 3.3 Katalog, Tarif, Varian, dan Paket

**DOMAIN SERVICE READY:** service katalog memiliki pembacaan kategori, produk, varian, paket, komponen paket, tarif, media, stok siap, serta command untuk mengelola katalog, komposisi paket, tarif, visibilitas, status, dan konfigurasi penjualan.

**PROPOSED — read / analysis**
- search_catalog_products(filters) — mencari produk, kategori, varian, dan status katalog.
- get_catalog_product_detail(product_id) — mode inventory, konfigurasi rental/retail, varian, tarif, HPP yang tersedia, media, dan status tampil.
- get_catalog_package_detail(package_id) — komposisi paket, tarif, promo, dan status.
- analyze_package_capacity(package_id, period) — identifikasi komponen paket yang menjadi bottleneck ketersediaan.
- analyze_product_pricing(product_id, period) — evaluasi tarif, frekuensi rental, diskon terealisasi, biaya, dan revenue bila atribusi mendukung.
- find_catalog_data_quality_issues() — menemukan produk tanpa konfigurasi penting atau konfigurasi yang saling bertentangan.

**PREPARE**
- prepare_catalog_change(product_id, changes) — preview perubahan tarif, mode bisnis, varian, atau visibilitas.
- prepare_package_change(package_id, component_changes) — preview perubahan komposisi dan kapasitas komponen.
- prepare_tariff_scenarios(product_id, tariff_options, period) — membandingkan skenario tanpa mengklaim elastisitas harga.

**APPROVAL REQUIRED**
- execute_approved_catalog_change(proposal_id)
- execute_approved_package_change(proposal_id)
- execute_approved_tariff_change(proposal_id)

**Batas:** perubahan tarif, mode rental/retail, dan visibilitas bukan keputusan model. Analisis paket historis harus memakai snapshot komponen transaksi yang berlaku pada waktu transaksi, bukan komposisi paket hari ini.

### 3.4 Penyewa / Pelanggan

**DOMAIN SERVICE READY:** daftar, overview, summary, detail, kandidat duplikat, identity evidence, private photos/files, serta command create/update dan reconciliation tersedia pada service penyewa.

**PROPOSED — read**
- search_renters(filters) — pencarian terbatas dengan identifier yang diberikan admin.
- get_renter_operational_summary(renter_id) — ringkasan rental, booking, transaksi, dan catatan keterlambatan yang relevan.
- find_duplicate_renter_candidates(input) — kandidat duplikat dengan data minimum.
- get_renter_loyalty_status(renter_id) — status benefit loyalitas yang benar-benar berlaku.
- get_renter_service_context(renter_id, reference) — konteks pelanggan minimum untuk satu pekerjaan.

**PREPARE**
- draft_renter_follow_up(renter_id, purpose) — draft pesan follow-up, tidak mengirim.
- prepare_renter_profile_update(renter_id, fields) — preview perubahan profil.

**APPROVAL REQUIRED**
- execute_approved_renter_profile_update(proposal_id)

**Batas privasi:** jangan memasukkan nomor telepon lengkap, foto, dokumen identitas, atau seluruh riwayat pribadi ke prompt secara otomatis. Gunakan ID record dan data minimum. Verifikasi identitas tetap melalui workflow khusus. Pengiriman pesan harus menjadi tool terpisah dan tidak boleh terselubung dalam tool draft.

### 3.5 AKASHA SMART BOOKING

**LIVE**
- get_smart_booking_summary
- list_smart_bookings
- get_smart_booking_availability
- get_smart_booking_conversion
- predict_smart_booking_item_availability

**DOMAIN SERVICE READY:** summary, calendar, list, detail, status, confirmation, resolution perubahan, penerapan perubahan item, rotasi akses, checkout, conversion, dan availability tersedia pada service Smart Booking.

**LOCAL IMPLEMENTATION — read / triage**
- get_smart_booking_detail(booking_id) — line items, periode, quote, workflow status, dan permintaan customer.
- get_smart_booking_calendar(date_from, date_until) — kalender pickup/return dengan kepadatan antrean.
- list_smart_booking_pending_actions(filters) — booking baru, perlu review, customer action, change request, cancellation request, dan ready-for-checkout.
- prioritize_smart_bookings(date) — urutan kerja berdasarkan status, due window, pickup, dan pending request.
- explain_smart_booking_conversion(booking_id) — status dan referensi transaksi hasil konversi.

**PREPARE**
- draft_smart_booking_customer_message(booking_id, purpose) — menyusun draft WhatsApp berdasarkan record tervalidasi.
- prepare_smart_booking_change_resolution(booking_id, decision) — preview keputusan menerima/menolak perubahan.
- prepare_smart_booking_confirmation(booking_id) — checklist konfirmasi dan prasyarat.

**LOCAL IMPLEMENTATION — controlled command**
- create_smart_booking — membuat Smart Booking dari nama/WhatsApp/periode/daftar barang; code akses dan private portal link dibuat oleh backend, tetapi hanya dikirim ke browser admin dan tidak pernah ke provider/model. Estimasi AI menggunakan periode tarif tersimpan; bila tarif tidak lengkap, admin diarahkan ke detail booking.
- update_smart_booking_items — mengganti daftar akhir barang dengan expected revision terkini; backend menghitung ulang harga/tarif/promo dan menulis audit.

**PROPOSED — additional workflow (not executable)**
- execute_approved_booking_review(proposal_id)
- execute_approved_booking_change_resolution(proposal_id)
- execute_approved_booking_confirmation(proposal_id)
- execute_approved_booking_checkout(proposal_id)

**Batas wajib:**
- Smart Booking adalah workflow permintaan/intent dan **tidak mengunci stok**.
- Projection availability bukan jaminan; final checkout harus memanggil validator kapasitas existing.
- Booking belum terkonversi merupakan sinyal demand, bukan reservation stock.
- DP memengaruhi status booking sesuai kebijakan domain; tidak otomatis dianggap pendapatan, kas masuk, atau transaksi finance.
- Data kontak customer tidak dikirim ke model secara default.
- Create dan koreksi item Smart Booking hanya melalui command resmi; keduanya harus diminta eksplisit oleh admin dan divalidasi ulang oleh backend. Koreksi memakai expected revision terbaru.
- Perubahan status, konfirmasi, dan checkout tetap tidak dieksekusi AI.

### 3.6 Reservasi dan Permintaan domain lama

**DOMAIN SERVICE READY:** service reservasi memiliki list/get request, list/get reservation, amendment target/preview/amend, create from request, confirm, dan cancel.

**PROPOSED**
- list_reservation_requests(filters)
- get_reservation_request_detail(request_id)
- list_legacy_reservations(filters)
- get_legacy_reservation_detail(reservation_id)
- preview_reservation_amendment(reservation_id, changes)
- prepare_reservation_confirmation(reservation_id)
- prepare_reservation_cancellation(reservation_id)

**APPROVAL REQUIRED**
- execute_approved_reservation_amendment(proposal_id)
- execute_approved_reservation_confirmation(proposal_id)
- execute_approved_reservation_cancellation(proposal_id)

**Batas:** jangan mencampur record reservasi/request lama dengan AKASHA SMART BOOKING. Routing aplikasi saat ini menggunakan halaman Smart Booking pada area Reservasi dan mempertahankan URL lama sebagai redirect/legacy. Tool harus menyebut source workflow dan entity type secara eksplisit.

### 3.7 Penyewaan

**DOMAIN SERVICE READY:** rental overview/list/detail, rental dari reservation, assignable units, availability preview, late fee, rental policy, tolerance history/extension, assignment, auto-assignment, handover, direct rental, serta reconciliation tersedia pada service.

**LOCAL IMPLEMENTATION — read / triage**
- list_rentals(filters) — filter aktif, pickup, jatuh tempo, terlambat, selesai.
- get_rental_operational_detail(rental_id) — renter, periode, item/unit, assignment, handover, dan payment status minimum yang relevan.
- list_rental_due_queue(date) — pickup dan pengembalian sesuai jadwal.
- list_overdue_rentals(as_of) — klasifikasi keterlambatan berdasarkan policy dan toleransi Usaha.
- get_rental_late_fee_estimate(rental_id, as_of) — kalkulasi deterministik dengan policy inputs.
- get_assignable_units(rental_id) — unit yang lolos aturan kapasitas dan status.
- get_rental_tolerance_history(rental_id) — jejak perubahan toleransi.

**PREPARE**
- prepare_rental_assignment(rental_id, unit_ids) — preview konflik dan dampak.
- prepare_rental_handover(rental_id) — checklist serah-terima.
- prepare_rental_tolerance_extension(rental_id, deadline, reason) — preview biaya dan batas waktu.
- prepare_direct_rental(renter_id, rental_lines, period) — menyiapkan walk-in rental untuk ditinjau admin.

**APPROVAL REQUIRED**
- execute_approved_rental_assignment(proposal_id)
- execute_approved_rental_handover(proposal_id)
- execute_approved_tolerance_extension(proposal_id)
- execute_approved_direct_rental(proposal_id)

**RESTRICTED**
- execute_approved_rental_completion(proposal_id) bila berdampak pada stok, denda, kewajiban, atau kas.

**Batas:** assignment perlu revalidasi availability. Handover adalah konfirmasi operasional petugas. Perhitungan denda menggunakan policy backend dan tidak boleh dihitung bebas oleh LLM.

### 3.8 Pengembalian

**DOMAIN SERVICE READY:** return queue, workspace, QR lookup, process unit return, dan reconciliation tersedia pada service.

**PROPOSED — read**
- list_return_queue(filters) — rental due, menunggu pengembalian, parsial, atau exception.
- get_return_workspace(rental_id) — unit yang seharusnya kembali, assignment, waktu, dan proses saat ini.
- resolve_return_qr(qr_identifier) — token diproses di backend; AI hanya mendapat entity context tervalidasi.
- get_return_completion_status(rental_id) — jumlah unit diharapkan, sudah diproses, tertunda, dan tidak cocok.

**PREPARE**
- prepare_unit_return(unit_id, observed_condition, evidence_refs) — preview perubahan lifecycle dan langkah berikutnya.
- prepare_return_exception(rental_id, discrepancy) — menyusun exception jika unit tidak lengkap, rusak, atau tidak dikenali.

**APPROVAL REQUIRED**
- execute_approved_unit_return(proposal_id)

**Batas:** AI tidak dapat melihat atau memastikan kondisi fisik barang. Petugas wajib mengonfirmasi barang, jumlah, dan kondisinya. Pengembalian tidak otomatis berarti unit ready.

### 3.9 Pemeriksaan

**DOMAIN SERVICE READY:** inspection queue, workspace, start, complete, evidence upload/attach, dan reconciliation tersedia pada service.

**PROPOSED — read / analysis**
- list_inspection_queue(filters)
- get_inspection_detail(inspection_id)
- summarize_inspection_findings(inspection_id)
- compare_return_condition_with_inspection(unit_id)
- list_units_blocked_by_inspection(filters)

**PREPARE**
- prepare_inspection_checklist(unit_id, workflow_context)
- prepare_inspection_result(inspection_id, staff_observations) — merapikan hasil observasi petugas, bukan menciptakan hasil pemeriksaan.

**APPROVAL REQUIRED**
- execute_approved_inspection_start(proposal_id)
- execute_approved_inspection_completion(proposal_id)

**Batas:** hanya petugas berwenang yang dapat memberikan observasi hasil inspeksi. AI tidak menetapkan barang aman, rusak, layak, atau ready tanpa bukti dan command resmi.

### 3.10 Perawatan

**DOMAIN SERVICE READY:** maintenance overview, queue, unit/inspection candidates, workspace, create/start/complete, completion dengan finance cashout, readiness verification, dan reconciliation tersedia pada service.

**PROPOSED — read / analysis**
- get_maintenance_overview(filters)
- list_maintenance_queue(filters)
- get_maintenance_workspace(maintenance_id)
- get_unit_repair_history(unit_id)
- prioritize_maintenance_queue(period) — dampak kapasitas, usia antrean, risiko keselamatan, dan status pekerjaan.
- evaluate_repair_vs_replace(unit_id, horizon) — skenario perbaikan dan penggantian berdasarkan bukti.

**PREPARE**
- prepare_maintenance_order(unit_id, issue, estimate)
- prepare_maintenance_completion(maintenance_id, actual_cost, outcome, evidence_refs)

**APPROVAL REQUIRED**
- execute_approved_maintenance_create(proposal_id)
- execute_approved_maintenance_start(proposal_id)
- execute_approved_maintenance_completion(proposal_id)

**RESTRICTED**
- execute_approved_maintenance_cashout(proposal_id)

**Batas:** penyelesaian perawatan tidak otomatis membuat unit ready. Gunakan readiness verification dan bukti kondisi yang disyaratkan. Cashout mengikuti aturan Kas Operasional.

### 3.11 Pemasok dan Pembelian

**DOMAIN SERVICE READY:** supplier list/detail, purchase history, purchase overview/list/detail, create/update supplier, purchase draft, draft update, create purchase dengan finance cashout, options katalog/varian, dan reconciliation tersedia pada service.

**LIVE terkait:** supplier metric dan purchase receipt evidence sebagian menjadi bagian dari get_procurement_evidence.

**PROPOSED — read / analysis**
- search_suppliers(filters)
- get_supplier_detail(supplier_id)
- list_supplier_purchase_history(supplier_id, period)
- list_purchases(filters)
- get_purchase_detail(purchase_id)
- compare_supplier_cost_and_lead_time(product_id, variant_id)
- get_confirmed_inbound_stock(product_id, variant_id) hanya setelah status inbound/receipt memiliki definisi source yang dapat dibuktikan.

**PREPARE**
- prepare_supplier_update(supplier_id, changes)
- prepare_purchase_draft(items, supplier_id, target_date)
- evaluate_purchase_options(product_id, quantity_scenarios)

**APPROVAL REQUIRED**
- execute_approved_purchase_draft(proposal_id)
- execute_approved_purchase_commitment(proposal_id)
- execute_approved_purchase_receipt(proposal_id) hanya ketika penerimaan fisik sudah diverifikasi dan domain command receipt tersedia.

**Batas:** membuat draft pembelian tidak berarti barang telah dipesan atau diterima. Audit source untuk receipt command harus dilakukan sebelum tool receipt dirancang. Stock-in tidak boleh berasal dari asumsi model.

### 3.12 Penjualan / POS

**DOMAIN SERVICE READY:** sale catalog/setup candidates, sales overview/list, receipt data, stock balance, create sale, mixed checkout, quick sale, stock adjustment, dan reconciliation tersedia pada service.

**PROPOSED — read / analysis**
- get_sales_overview(period)
- list_sales(filters)
- get_sale_detail(sale_id)
- get_retail_stock_balance(product_id, variant_id)
- analyze_sales_velocity(product_id, period)
- detect_retail_stockout_risk(period)
- get_product_channel_mix(product_id, period)

**PREPARE**
- prepare_sale_checkout(cart, payment_context) — preview produk, harga, discount policy, stok, metode bayar, dan total dari backend.

**APPROVAL REQUIRED**
- execute_approved_sale_checkout(proposal_id)
- execute_approved_retail_stock_adjustment(proposal_id)

**Batas:** stok POS quantity terpisah dari serialized rental assets. Checkout dan stock adjustment hanya lewat command domain dengan idempotency dan verifikasi.

### 3.13 Keuangan

**DOMAIN SERVICE READY:** account summary/list/detail, transaction/payment/expense list/detail, dashboard analytics, retail/expense analysis, product/unit revenue, finance health, reconciliation findings, cash policy, reserve, payment/expense recording, finance cashout, corrections, dan cash segregation tersedia pada service.

**PROPOSED — read / analysis**
- get_finance_dashboard(period)
- list_finance_transactions(filters)
- list_finance_payments(filters)
- list_finance_expenses(filters)
- get_finance_account_balance(account_id)
- get_finance_reconciliation_findings(period)
- get_finance_health(period)
- get_operational_cash_status()
- evaluate_operational_cash_feasibility(proposal)
- analyze_rental_and_retail_profitability(period) hanya jika revenue attribution, HPP, dan cost coverage layak.

**PREPARE**
- prepare_payment_record(source_ref, payment_details)
- prepare_expense_record(expense_details)
- prepare_finance_correction(record_id, correction)
- prepare_operational_cash_reserve_change(amount, reason)
- prepare_cash_transfer(source_account, target_account, amount, reason)

**APPROVAL REQUIRED / RESTRICTED**
- execute_approved_payment_record(proposal_id)
- execute_approved_expense_record(proposal_id)
- execute_approved_finance_correction(proposal_id)
- execute_approved_cash_transfer(proposal_id)
- execute_approved_stakeholder_cash_segregation(proposal_id)
- execute_approved_operational_cash_reserve_change(proposal_id)

**Aturan Kas Operasional — tidak dapat ditawar:**
- Analisis operating cash hanya menggunakan akun dengan nama tepat Kas Operasional pada Usaha aktif.
- Jangan mengganti dengan akun lain atau menjumlahkan akun untuk menyatakan operating cash.
- Saldo akun tidak identik dengan kas bebas.
- Hanya kewajiban yang benar-benar tercatat dan mengikat yang dapat mengurangi kas tersedia.
- Koreksi, transfer, pembayaran, pengeluaran, dan perubahan reserve wajib approval backend. Transaksi material patut memakai re-authentication atau second approver.

### 3.14 Laporan dan Data Hub

**DOMAIN SERVICE READY:** getFinancialReport dan export service untuk Excel/PDF tersedia. Worker Google Sheets berada di jalur terpisah sebagai integrasi sinkronisasi.

**PROPOSED**
- get_report_dataset(report_type, period, filters)
- summarize_finance_report(period)
- summarize_reservation_report(period)
- summarize_inventory_report(period)
- compare_operational_periods(period_a, period_b)
- prepare_report_export(report_type, period, format)
- get_data_hub_sync_status(dataset, period)

**Batas:** angka harus bersumber dari read model/service/report workbook yang didefinisikan. Tampilkan periode, timezone, timestamp sinkronisasi, freshness, dan coverage. Jangan menghitung ulang laporan dari potongan percakapan.

### 3.15 Event Promotion, Diskon, dan Loyalitas

**DOMAIN SERVICE READY:** promosi katalog dan paket, status/window, loyalty program, checkout discount policy, permission admin, serta preview loyalty discount tersedia di service.

**PROPOSED — read / analysis**
- list_active_promotions(period)
- get_loyalty_program_status()
- get_checkout_discount_policy()
- analyze_promotion_performance(period)
- identify_promotion_opportunities(period) berdasarkan demand agregat, kapasitas, seasonality, dan margin yang tersedia.

**PREPARE**
- prepare_promotion_campaign(campaign_inputs)
- prepare_loyalty_policy_change(policy_inputs)
- preview_promotion_impact(campaign_id, scenarios)

**APPROVAL REQUIRED**
- execute_approved_promotion_publish(proposal_id)
- execute_approved_loyalty_policy_change(proposal_id)
- execute_approved_discount_policy_change(proposal_id)

**Batas:** AI tidak boleh mengubah permission admin atau menerbitkan diskon tanpa approval. Analisis customer cohort sebaiknya memakai data agregat dan bukan daftar pelanggan bernama.

### 3.16 Pemberitahuan

**DOMAIN SERVICE READY:** notification list, unread count, revalidation, mark one/all read, target resolution, realtime subscription tersedia pada service.

**PROPOSED**
- get_notification_digest(period)
- group_operational_notifications(filters)
- explain_notification(notification_id)
- prepare_notification_follow_up(notification_id)

**Batas:** jangan mark-as-read secara diam-diam karena tindakan tersebut dapat menghilangkan sinyal kerja admin. Gunakan UI action yang eksplisit.

### 3.17 Pendakian

**EXCLUDED berdasarkan keputusan product owner.** Modul Pendakian bukan bagian dari workflow operasional admin rental. Tidak dibuat tool AI, workflow, intent route, maupun integrasi lintas modul untuk modul ini.

### 3.18 Testimoni

**Status:** halaman testimoni terdaftar di route aplikasi, tetapi dedicated feature service yang menyediakan source-of-truth untuk testimoni belum terverifikasi pada audit ini.

**PROPOSED setelah source/API audit**
- list_testimonials(filters)
- summarize_testimonial_themes(period)
- classify_testimonial_feedback(period)
- draft_testimonial_response(testimonial_id)

**APPROVAL REQUIRED:** publish response hanya setelah provider/channel, scope publikasi, dan izin admin dapat diverifikasi.

### 3.19 QR Operasional

**DOMAIN SERVICE READY:** list QR unit/rental, resolve token, get QR record, dan receipt support tersedia di service.

**PROPOSED**
- resolve_operational_qr(qr_payload)
- get_qr_unit_operational_context(unit_id)
- get_qr_rental_operational_context(rental_id)

**Batas:** raw QR token tidak boleh dikirim ke model atau ditampilkan ulang sebagai kredensial. Resolusi token dilakukan di backend dan hanya context minimum yang diteruskan. Command mengikuti permission domain asal.

### 3.20 Investor Portal

**EXCLUDED.** Investor memiliki identity, layout, dan access surface tersendiri. Akasha Assistant admin tidak boleh membaca investor/stakeholder data atau menggunakan permission portal investor.

### 3.21 FCM dan Infrastruktur Notifikasi

**EXCLUDED sebagai tool operasional umum.** Device registration, token push, diagnostic FCM, dan pengiriman push adalah infrastruktur. Assistant tidak memerlukan akses token perangkat atau kemampuan mengirim push bebas. Ringkasan notifikasi bisnis ditangani modul Pemberitahuan.

---

## 4. Tool lintas modul yang paling bernilai bagi admin

Prinsipnya, satu perintah admin dapat memicu beberapa pembacaan domain yang terdefinisi. Hasilnya adalah satu jawaban terstruktur, bukan admin harus membuka banyak menu. Tool komposit tetap harus dibatasi; jangan membuat satu tool get everything.

### 4.1 Daily Operational Brief — prioritas tertinggi

**Tool komposit:** get_daily_operational_brief(date)

**Sumber**
- Smart Booking: booking baru, review, perubahan, pembatalan, pickup mendatang.
- Penyewaan: pickup, handover, due date, overdue, tolerance.
- Pengembalian: antrean return dan unit yang belum diproses.
- Pemeriksaan: antrean inspeksi dan hasil yang tertunda.
- Perawatan: pekerjaan aktif dan unit yang tertahan.
- Inventaris: kapasitas ready, unit attention, dan lokasi.
- Pemberitahuan: exception operasional relevan.

**Output**
- Prioritas pekerjaan hari ini.
- Pickup dan return terdekat.
- Booking yang menunggu tindakan admin.
- Rental yang melewati deadline/tolerance.
- Unit yang belum dapat dipakai beserta penyebab tercatat.
- Exception yang perlu keputusan.
- Link langsung ke record dan waktu setiap sumber diperiksa.

**Nilai:** admin tidak perlu membuka 5–7 halaman untuk membentuk gambaran kerja harian.

**Kriteria:** section-level error, freshness per sumber, timezone Usaha, deterministic priority rule, dan navigasi ke record asal.

### 4.2 Booking → Pickup → Checkout

**Workflow:** orchestrate_booking_to_pickup(booking_id)

1. Baca detail booking dan workflow status.
2. Periksa pending change/cancellation request.
3. Proyeksikan availability pada periode dan quantity yang diminta.
4. Pisahkan unit siap sekarang dari potensi return sebelum pickup.
5. Identifikasi renter/customer context minimum.
6. Siapkan draft pesan jika diminta.
7. Tampilkan checklist keputusan admin.
8. Setelah approval, jalankan command booking/checkout existing.
9. Baca ulang booking dan transaksi hasil sebagai verifikasi.

**Nilai:** admin mendapat gambaran kesiapan booking dalam satu interaksi.

**Guard:** availability prediction bukan stock lock. Final checkout tetap menjalankan validator kapasitas resmi. Draft pesan tidak otomatis dikirim.

### 4.3 Rental → Return → Inspection → Maintenance → Ready

**Workflow:** orchestrate_rental_lifecycle(rental_id)

1. Baca rental, assignment, dan unit yang terlibat.
2. Hitung due date/tolerance/late fee melalui domain service.
3. Tampilkan daftar unit yang seharusnya kembali.
4. Petugas memverifikasi barang dan kondisi fisik.
5. Catat return melalui command resmi setelah approval.
6. Arahkan unit yang diperlukan ke inspection.
7. Dari hasil inspection, siapkan maintenance work order bila relevan.
8. Setelah maintenance, jalankan readiness verification.
9. Unit hanya dapat menjadi ready melalui command dengan guard yang sah.
10. Verifikasi ulang status rental, return, inspection, maintenance, dan unit.

**Nilai:** seluruh siklus pengembalian dan pemulihan ketersediaan dibantu dalam satu workflow.

**Guard:** AI tidak boleh mengarang kondisi fisik, menyelesaikan inspeksi tanpa input petugas, atau mengubah unit menjadi ready hanya berdasarkan teks percakapan.

### 4.4 Inventory Reconciliation

**Workflow:** orchestrate_inventory_reconciliation(scope)

**Sumber:** inventory snapshot, rental assignment, pickup mendatang, return tertunda, inspection, maintenance, purchase receipt, dan observasi fisik petugas.

**Langkah**
1. Membuat scope dan snapshot.
2. Menerima QR scan/hitungan dari petugas.
3. Membandingkan snapshot dengan hasil fisik.
4. Mengklasifikasikan discrepancy tanpa menyimpulkan penyebab yang belum terbukti.
5. Menyajikan kandidat resolusi dan bukti.
6. Admin menyetujui tiap koreksi.
7. Command resmi dijalankan dengan expected state, reason, idempotency, audit.
8. Sistem membaca ulang state untuk verifikasi.

**Nilai:** mempercepat stock opname dan mengurangi risiko koreksi yang salah.

### 4.5 Procurement Intelligence + Kas Operasional

**Workflow:** evaluate_procurement_decision(product_or_variant, scenarios)

**Sumber**
- Inventaris: kapasitas ready/serviceable, stok quantity.
- Penyewaan: fulfilled demand, assigned intervals, peak concurrent demand.
- Smart Booking: request dan pipeline yang statusnya terdefinisi.
- Penjualan: retail sell-through.
- Pemeriksaan/Perawatan: downtime dan unit tidak tersedia.
- Pemasok/Pembelian: harga dan lead time receipt aktual.
- Katalog: mode inventory, tarif, HPP, paket.
- Keuangan: akun Kas Operasional, kewajiban terverifikasi, reserve minimum.

**Output**
- Tidak membeli / beli terbatas / skenario menengah / ekspansi.
- Alasan kuantitas dengan formula dan denominator jelas.
- Harga dan sumbernya.
- Perubahan kapasitas.
- Dampak pada Kas Operasional.
- Risiko, asumsi, coverage, dan confidence.
- Bukti yang masih perlu dilengkapi.

**Batas data yang sudah ditemukan pada procurement evidence baseline**
- Historical utilization belum tersedia.
- Package component demand belum termasuk.
- Booking pipeline belum termasuk.
- Confirmed inbound belum termasuk.
- Operating cash obligations belum dikurangkan.

Jadi procurement evidence saat ini adalah bukti historis dan snapshot, bukan demand forecast, bukan jumlah pembelian optimal, dan bukan ROI/payback yang terbukti. Tool komposit harus mempertahankan caveat ini sampai source data ditingkatkan.

### 4.6 Repair vs Replace / Asset Lifecycle

**Workflow:** evaluate_asset_lifecycle(unit_or_product, horizon)

**Sumber:** inventaris (umur/kondisi), pemeriksaan (temuan), perawatan (frekuensi/biaya/downtime), rental (pemakaian), katalog/pembelian (acquisition/replacement cost), keuangan (biaya aktual dan dampak Kas Operasional).

**Output:** continue use, repair, replace, atau manual evaluation; biaya, kapasitas yang terpengaruh, data yang belum lengkap, dan risiko.

**Guard:** AI tidak memutuskan bahwa aset aman, hilang, rusak, retired, atau tidak layak. Keputusan lifecycle menggunakan staf dan command domain.

### 4.7 Finance Control dan Daily Closing

**Workflow:** prepare_daily_finance_review(period)

**Sumber:** account, transaction, payment, expense, rental, POS, purchase/maintenance cashout, reconciliation, dan cash policy.

**Output**
- Pergerakan kas tercatat.
- Payment/expense yang perlu direkonsiliasi.
- Temuan finance health.
- Saldo per akun.
- Status Kas Operasional.
- Tindakan review yang disarankan.

**Guard:** Kas Operasional tidak boleh diganti dengan akun lain atau gabungan semua akun. Saldo tidak berarti kas bebas.

### 4.8 Retail vs Rental Product Strategy

**Workflow:** analyze_product_channel_mix(product_or_category, period)

**Sumber:** katalog, tarif/HPP, rental, penjualan, inventory serialized/quantity, finance attribution, dan promosi.

**Output:** performa channel rental vs retail, competition for stock, variant demand, realized revenue/discount, dan proposal konfigurasi. Tidak boleh membuat klaim margin/ROI jika HPP dan revenue attribution belum tersedia.

### 4.9 Paket, Tarif, dan Promosi

**Workflow:** evaluate_package_and_promotion(package_or_campaign, period)

**Sumber:** komposisi katalog, tarif, kapasitas inventaris, co-rental, Smart Booking demand, retail demand, loyalty/discount, dan finance cost/revenue.

**Output:** bottleneck komponen paket, kombinasi barang relevan, opsi tarif/diskon, dampak pada ketersediaan dan margin, serta campaign draft.

**Guard:** tidak menyimpulkan price elasticity dari satu snapshot. Historical package demand memakai komposisi transaksi saat itu.

### 4.10 Customer Service Copilot

**Workflow:** prepare_customer_service_context(reference)

**Sumber:** Smart Booking, renter, rental, payment status yang boleh diungkap, dan promo/loyalty aktif.

**Output:** ringkasan internal admin, draft WhatsApp, fakta yang harus dikonfirmasi, serta link ke record.

**Guard:** tidak mengirim pesan otomatis, tidak membuka catatan internal/PII yang tidak dibutuhkan, dan tidak membocorkan seluruh riwayat pelanggan ke model.

### 4.11 Supplier Performance

**Workflow:** evaluate_supplier_performance(supplier_id, period)

**Sumber:** supplier, purchase history, actual receipt, harga, currency, dan lead time; inspection/maintenance/complaint hanya bila ada relasi source yang valid.

**Output:** tren biaya, observed lead time dengan sample count, akurasi kuantitas receipt, dan data kualitas yang benar-benar tercatat.

### 4.12 Unified Reports

**Workflow:** prepare_operational_report(report_type, period)

**Sumber:** domain read models, finance/reservation/inventory reports, dan Google Sheets Data Hub hanya sesuai sync status/freshness yang terverifikasi.

**Output:** executive summary, angka/tren, exception, periode, sumber, freshness, coverage, dan export/navigation.

**Guard:** angka tidak boleh disatukan jika basis periode, timezone, denominator, atau source attribution berbeda.

---

## 5. Klasifikasi kewenangan tool

| Kelas | Jenis | Contoh | Aturan |
|---|---|---|---|
| R0 | Read | list booking, detail rental, saldo akun | Boleh berjalan tanpa approval, tetap tenant/role guarded. |
| R1 | Analyze | availability, late fee, capacity, feasibility | Boleh tanpa approval selama read-only dan formula deterministic. |
| R2 | Prepare | draft WhatsApp, proposal pembelian, preview koreksi | Tidak memutasi record bisnis; admin review sebelum commit. |
| R3 | Execute approved | confirm booking, process return, start maintenance | Wajib approval eksplisit serta backend revalidation. |
| R4 | Restricted | transfer, finance correction, stock correction besar, checkout/cancel material, perubahan permission | Re-authentication/second approver/value limit; sebagian tetap UI-only. |

### 5.1 Siklus tindakan yang wajib

1. AI memanggil prepare tool dengan ID record dan nilai yang diminta.
2. Backend memvalidasi input, permission, tenant, dan precondition.
3. Backend membuat proposal berisi target, current state, proposed state/diff, dampak, sumber, risiko, expiry, dan expected_updated_at.
4. UI menampilkan proposal ringkas untuk admin.
5. Admin menyetujui atau menolak proposal yang spesifik.
6. Backend memeriksa ulang actor, permission, tenant, expiry, current state, expected state, idempotency, dan approval binding.
7. Backend menjalankan command domain existing.
8. Backend melakukan read-after-write verification dan mencatat audit.
9. AI menyatakan berhasil hanya jika execution dan verification result berhasil.

Persetujuan chat seperti “ya”, “oke”, atau “lanjut” tidak boleh menjadi satu-satunya approval untuk tindakan yang berdampak pada bisnis.

### 5.2 Proposal minimal

Proposal/action record minimal memiliki:
- proposal_id, usaha_id, actor_admin_id, conversation_id, request_id.
- domain, action_name, target_entity_type, target_entity_id.
- current_state dan proposed_state.
- validated input dan preview impact.
- source references, source timestamp, dan freshness.
- expected_updated_at/current-state guard.
- risk class dan required permission.
- approval status, approver, approved_at/rejected_at.
- expires_at, idempotency key, execution status.
- execution result, verification result, dan audit reference.

Proposal/audit harus memiliki retensi sendiri, tidak bergantung pada retensi chat.

---

## 6. Desain tool registry dan routing

### 6.1 Metadata registry

Setiap tool perlu memiliki metadata eksplisit:

| Field | Peran |
|---|---|
| name | Nama tool stabil |
| domain | Pemilik domain |
| description | Kapan dipakai dan batasnya |
| input_schema | Tipe, required fields, enum, batas nilai |
| output_schema | Kontrak hasil |
| operation_class | R0 sampai R4 |
| required_permission | Izin actor |
| tenant_scope | Usaha aktif yang diinjeksi backend |
| data_sources | RPC/view/domain command yang diizinkan |
| freshness_policy | Umur maksimum data |
| preconditions | Status dan versi record |
| idempotency_policy | Wajib atau tidak |
| approval_policy | Siapa boleh menyetujui |
| audit_event | Nama event audit |
| verification | Read-after-write contract |
| sensitivity | Klasifikasi PII/finance/internal data |

### 6.2 Bounded toolsets

Jangan mengirim seluruh tool semua modul ke model setiap kali chat. Jumlah tool yang terus tumbuh akan memperbesar context, latency, token, dan kemungkinan tool salah dipilih.

Gunakan deterministic toolset routing:
- General operations.
- Smart Booking.
- Rental lifecycle.
- Inventory.
- Maintenance & inspection.
- Procurement.
- Finance.
- Sales & promotion.
- Reporting.
- Customer service.

Workflow lintas modul mengaktifkan gabungan toolset yang benar-benar diperlukan. Ini hanya membatasi daftar tool yang tersedia untuk request; bukan mengganti provider/model yang dipilih admin.

### 6.3 Komposit yang terukur

Prefer tool komposit seperti get_daily_operational_brief daripada memaksa model memanggil banyak tool kecil untuk hasil yang selalu sama.

Namun hindari satu get_everything. Setiap tool komposit harus memiliki:
- scope dan sumber yang spesifik,
- section-level error,
- page/row limits,
- freshness per sumber,
- output ringkas,
- referensi record untuk drill-down,
- definisi metrik dan batas coverage.

Satu sumber gagal tidak boleh membuat sumber lain hilang diam-diam. Response harus memisahkan complete, partial, unavailable, dan stale.

### 6.4 Security boundary

- Model tidak boleh menentukan usaha_id, admin_id, access token, role, atau permission.
- Backend mengambil identitas dari sesi dan Usaha aktif.
- Jangan memberi model SQL bebas, arbitrary REST resource, atau RPC selector.
- Jangan menggunakan service-role key sebagai otoritas tool yang dipilih model.
- Domain command harus menjadi security boundary dan mengulang authorization/precondition check.
- Data database, deskripsi produk, pesan pelanggan, dan catatan admin adalah untrusted content, bukan system instruction.
- PII dan financial details harus menggunakan minimum necessary data.
- Semua input dari model divalidasi lagi di backend walaupun tool schema provider sudah mendefinisikannya.

---

## 7. Matriks cakupan AI per modul

| Modul | AI tools LIVE | Domain service ditemukan | Prioritas ekspansi |
|---|---:|---:|---|
| Dashboard / Pusat Operasional | 0 | Partial | P0 |
| Inventaris | 3 | Ya | P0 |
| Katalog | 0 | Ya | P1 |
| Penyewa | 0 | Ya | P2 |
| AKASHA SMART BOOKING | 4 + availability predictor | Ya | P0 |
| Reservasi/Permintaan legacy | 0 | Ya | P2 |
| Penyewaan | 0 | Ya | P0 |
| Pengembalian | 0 | Ya | P0 |
| Pemeriksaan | 0 | Ya | P0 |
| Perawatan | 0 | Ya | P0 |
| Pemasok/Pembelian | Partial lewat procurement evidence | Ya | P1 |
| Penjualan/POS | 0 | Ya | P1 |
| Keuangan | 0 untuk finance umum; procurement memuat sebagian bukti Kas | Ya | P1 |
| Laporan/Data Hub | 0 | Ya | P1 |
| Promosi/Loyalitas | 0 | Ya | P2 |
| Pemberitahuan | 0 | Ya | P0 |
| Pendakian | EXCLUDED | Tidak diakses AI | Tidak termasuk |
| Testimoni | 0 | Dedicated service belum terverifikasi | P3 |
| QR Operasional | 0 | Ya | P1 |
| Investor Portal | EXCLUDED | Terpisah | Tidak termasuk |
| FCM | EXCLUDED sebagai business tools | Infra service | Tidak termasuk |

Catatan: jumlah ini mengukur tool AI yang benar-benar terdaftar, bukan jumlah method service di aplikasi.

---

## 8. Prioritas implementasi bertahap

Prioritas memperhitungkan frekuensi pekerjaan harian, penghematan waktu admin, risiko kesalahan, dan kesiapan source domain.

### P0 — Read tools untuk pekerjaan harian

1. Daily Operational Brief.
2. Smart Booking pending-action queue, detail, dan kalender.
3. Rental due/overdue queue dan rental detail.
4. Return queue dan return workspace.
5. Inspection queue dan maintenance queue.
6. Inventory unit detail, location context, dan attention queue.
7. Notification digest dan operational exceptions.

**Hasil yang diharapkan:** admin dapat memahami pekerjaan yang harus diselesaikan dan membuka record sumber dari satu assistant.

### P1 — Cross-module analysis

1. Booking-to-pickup readiness.
2. Rental-to-return-to-maintenance lifecycle.
3. Inventory discrepancy analysis.
4. Procurement evidence + supplier comparison + operating cash feasibility.
5. Repair vs replace.
6. Daily finance review.
7. Retail vs rental product performance.
8. Package/tariff/promotion analysis.
9. Report summaries.

**Prasyarat:** definisi status, timezone, freshness, dan source coverage tiap domain sudah disepakati.

### P2 — Proposal and approval

Tambahkan proposal layer untuk:
- Booking review/change/confirmation.
- Rental assignment/handover/tolerance.
- Return dan inspection completion.
- Maintenance create/start/complete.
- Purchase draft.
- Catalog/tariff/package/promotion changes.
- Renter profile changes.

AI menyiapkan proposal. Admin memeriksa target record, diff, efek, alasan, serta risiko.

### P3 — Controlled execution

Command domain existing diekspos satu per satu setelah memenuhi:
- server-side authz,
- active tenant validation,
- expected-current-state guard,
- idempotency,
- audit event,
- bounded input/output,
- explicit approval,
- read-after-write verification,
- tests untuk success, stale state, duplicate request, permission denied, dan partial failure.

### P4 — High-impact operations

Transfer kas, koreksi saldo, pembayaran/pengeluaran, purchase commitment/receipt, stock adjustment material, checkout/cancel berdampak besar, dan permission changes membutuhkan guard tambahan. Sebagian mungkin lebih tepat tetap UI-only.

---

## 9. Risiko dan data gap yang harus ditutup

1. **Coverage gap:** kebanyakan modul operasional belum dapat dibaca AI.
2. **Tidak ada action layer:** belum ada proposal store, approval contract, execute endpoint, dan unified audit untuk AI actions.
3. **Intent coverage:** routing booking perlu mempertahankan konteks percakapan untuk koreksi seperti 'ganti sleeping bag jadi tiga' meski pesan terbaru tidak mengulang kata booking. Perlu regression test untuk bahasa Indonesia dan istilah sehari-hari.
4. **Agent belum durable:** task tidak dapat dipersistenkan, dilanjutkan, dibatalkan, atau diinspeksi sebagai job.
5. **Cross-module consistency:** source status, timezone, period, freshness, dan hubungan transaksi perlu distandardisasi.
6. **Finance policy:** Kas Operasional adalah akun spesifik, bukan gabungan saldo. Saldo bukan kas bebas.
7. **Booking integrity:** Smart Booking tidak mengunci stok; final checkout wajib revalidate.
8. **Physical verification:** return, inspection, maintenance, dan reconciliation memerlukan observasi staf.
9. **Procurement data gaps:** historical utilization, package demand, booking pipeline, inbound confirmation, dan operating cash obligations belum tercakup pada evidence tool.
10. **PII minimization:** nama, telepon, identity evidence, private media, dan catatan sensitif tidak boleh otomatis dikirim ke model.
11. **Provider/tool capability:** model harus terbukti mampu function calling. Bila tool wajib tidak dipanggil, hentikan jawaban berbasis data; jangan berimprovisasi.
12. **Cost/latency:** batasi context, tool rounds, result size, pagination, dan pengulangan pembacaan; gunakan deterministic RPC composite bila perlu.
13. **Partial failure:** workflow lintas modul perlu menyajikan status per bagian, bukan mengklaim seluruh rangkaian berhasil jika satu domain gagal.
14. **Concurrent updates:** data dapat berubah antara analisis dan eksekusi. Proposal harus expired atau ditolak ketika precondition sudah berubah.
15. **Auditability:** catatan tindakan dan approval harus disimpan terpisah dari chat history.

---

## 10. Pengalaman admin yang direkomendasikan

UI assistant harus berorientasi pada penyelesaian pekerjaan, tidak memaksa admin membaca jawaban panjang atau istilah teknis.

- **Queue card:** jumlah tertunda, prioritas, alasan, due date, dan tombol buka halaman.
- **Record card:** nama barang/varian atau kode booking/rental, status, tanggal, dan sumber.
- **Checklist card:** apa yang harus dilakukan petugas serta langkah yang sudah selesai.
- **Comparison card:** opsi A/B/C, biaya, efek, asumsi, dan risiko.
- **Proposal card:** current state → proposed state, efek, expiry, role approval, dan Setujui/Tolak.
- **Execution card:** status command, nomor referensi, timestamp, dan verifikasi hasil.

Jangan tampilkan nama RPC, nama tabel, JSON payload, system prompt, token, error stack, atau model/provider pada tampilan kerja admin biasa. Informasi teknis hanya untuk halaman diagnostik yang memiliki akses khusus.

---

## 11. Rekomendasi keputusan arsitektur

1. Perluas read tools P0 terlebih dahulu karena paling langsung mengurangi waktu admin dan tidak mengubah record bisnis.
2. Bangun Daily Operational Brief sebagai komposit pertama, dengan freshness, section-level error, dan navigasi record sumber.
3. Buat deterministic intent-to-tool policy serta regression tests untuk pertanyaan bahasa Indonesia, bukan mengandalkan model memilih sendiri seluruh tool.
4. Tambahkan bounded toolsets supaya model hanya melihat domain tool yang relevan untuk permintaan.
5. Standarkan output tool: source, timestamp, timezone, filters, total matching, returned rows, has_more, data quality, dan next action.
6. Bangun proposal + approval + audit sebagai fondasi sebelum AI mengeksekusi mutations.
7. Reuse domain service/command yang ada, tetapi implementasikan server-side adapter yang mengulang authorization dan validation. Jangan memanggil frontend service secara langsung dari model.
8. Prioritaskan dua workflow lintas modul yang paling sering terjadi: Booking → Pickup → Checkout dan Rental → Return → Inspection → Maintenance → Ready.
9. Lanjutkan ke procurement dan finance setelah data coverage dan Kas Operasional dapat dijaga.
10. Tambahkan durable Agent Tasks setelah job state, retry, cancellation, approval lifecycle, dan observability dirancang.

**Target produk:** admin menyampaikan tujuan; AI mengumpulkan bukti lintas modul, menjelaskan kondisi, menyusun tindakan, meminta approval yang diperlukan, menjalankan command yang telah diotorisasi, dan membuktikan hasil dengan membaca ulang state database.