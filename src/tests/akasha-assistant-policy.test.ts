import { describe, expect, it } from "vitest";
import {
  assistantOutputTokenBudget,
  buildAssistantSystemPrompt,
  inferRequiredDomainTool,
  normalizeAdminFacingAnswer,
  resolveAssistantDetailLevel,
  selectAssistantToolNames,
} from "../../supabase/functions/akasha-assistant/assistant-policy";

describe("Akasha Assistant personalization and answer policy", () => {
  const context = {
    adminName: "Admin Operasional",
    usahaName: "Akasha Outdoor",
    timezone: "Asia/Jakarta",
    nowIso: "2026-12-22T13:00:00.000Z",
    defaultToleranceHours: 10,
  };

  it("injects the active business context and inventory entity distinctions", () => {
    const prompt = buildAssistantSystemPrompt("assistant", "auto", context);
    expect(prompt).toContain('"Akasha Outdoor"');
    expect(prompt).toContain("Asia/Jakarta");
    expect(prompt).toContain("waktu saat ini");
    expect(prompt).toContain("10 jam");
    expect(prompt).toContain("master produk barang.status");
    expect(prompt).toContain("varian_barang.status");
    expect(prompt).toContain("unit_barang.status");
    expect(prompt).toContain("get_inventory_history");
    expect(prompt).toContain("predict_smart_booking_item_availability");
    expect(prompt).toContain("tidak pernah masuk ke hasil tool yang diteruskan ke provider");
    expect(prompt).toContain("update_smart_booking_items");
    expect(prompt).toContain("create_smart_booking");
    expect(prompt).toContain("get_procurement_evidence");
    expect(prompt).toContain("Jangan mengarang ROI/payback");
    expect(prompt).toContain("Permintaan Smart Booking yang belum terkonversi adalah sinyal demand");
    expect(prompt).toContain("Jangan memanggil tool tambahan atau mengulang pagination");
    expect(prompt).toContain("bukan riwayat semua perubahan database");
    expect(prompt).toContain("jumlah record");
  });

  it("humanizes common leaked booking fields, statuses, currency, and removes unnecessary privacy notes", () => {
    const answer = normalizeAdminFacingAnswer([
      "pickup_today: 0; total_bookings: 4",
      "AK4VXLMK · `change_requested` · IDR 350.000",
      "`AK9AQA53` · `received`",
      "(Catatan privasi: Nama dan nomor telepon pelanggan disembunyikan sesuai kebijakan sistem).",
      "```json",
      "{\"workflow_status\": \"change_requested\"}",
      "```",
    ].join("\n"));

    expect(answer).toContain("Pickup hari ini: 0; Total booking: 4");
    expect(answer).toContain("AK4VXLMK · Ada permintaan perubahan · Rp350.000");
    expect(answer).toContain("AK9AQA53 · Diterima");
    expect(answer).not.toContain("Catatan privasi");
    expect(answer).toContain('"workflow_status": "change_requested"');
  });

  it("guides the model to write natural Indonesian operator answers instead of technical tool output", () => {
    const prompt = buildAssistantSystemPrompt("assistant", "auto", context);
    expect(prompt).toContain("rekan kerja operasional yang sigap, ramah");
    expect(prompt).toContain("Jangan tampilkan nama tool, tabel database, RPC, API, nama field");
    expect(prompt).toContain("change_requested = Ada permintaan perubahan");
    expect(prompt).toContain("bukan IDR 350.000");
    expect(prompt).toContain("Jangan menambahkan catatan privasi");
    expect(prompt).not.toContain("Sertakan jumlah hasil, filter yang digunakan");
  });

  it("scales output tokens by the requested level and conversation mode", () => {
    expect(assistantOutputTokenBudget("assistant", "concise")).toBe(900);
    expect(assistantOutputTokenBudget("assistant", "auto")).toBe(2048);
    expect(assistantOutputTokenBudget("consultation", "auto")).toBe(2560);
    expect(assistantOutputTokenBudget("agent", "detailed")).toBe(3072);
  });

  it("requires a database tool for high-confidence inventory inspection intents", () => {
    expect(inferRequiredDomainTool("Cek barang nonaktif di database sekarang")).toBe("search_inventory_catalog");
    expect(inferRequiredDomainTool("Cari unit yang dinonaktifkan")).toBe("search_inventory_catalog");
    expect(inferRequiredDomainTool("Tampilkan barang yang tidak aktif")).toBe("search_inventory_catalog");
    expect(inferRequiredDomainTool("Barang mana saja yang nonaktif?")).toBe("search_inventory_catalog");
    expect(inferRequiredDomainTool("Apa perbedaan status barang aktif dan nonaktif?")).toBeNull();
    expect(inferRequiredDomainTool("Jangan cek barang nonaktif dulu")).toBeNull();
    expect(inferRequiredDomainTool("Tampilkan riwayat inventaris tenda")).toBe("get_inventory_history");
    expect(inferRequiredDomainTool("Riwayat inventaris tenda, bisa ditampilkan?" )).toBe("get_inventory_history");
    expect(inferRequiredDomainTool("Lihat history unit UNIT-001 dari database")).toBe("get_inventory_history");
    expect(inferRequiredDomainTool("Cek riwayat di database", "Sebelumnya kita membahas inventaris tenda yang nonaktif")).toBe("get_inventory_history");
    expect(inferRequiredDomainTool("Prediksi ketersediaan tenda untuk Smart Booking tanggal 25 Desember 2026 sampai 27 Desember 2026")).toBe("predict_smart_booking_item_availability");
    expect(inferRequiredDomainTool("Apakah jaket aktif bisa disewa besok sampai lusa untuk booking?" )).toBe("predict_smart_booking_item_availability");
    expect(inferRequiredDomainTool("Buat bookingan dan cek ketersediaan tenda tanggal 25 sampai 27 Desember")).toBeNull();
    expect(inferRequiredDomainTool("Prediksi availability tenda untuk pickup 25 Desember dan kembali 26 Desember pada Smart Booking")).toBe("predict_smart_booking_item_availability");
    expect(inferRequiredDomainTool("Prediksi tenda untuk Smart Booking tanggal 25-26 Desember 2026")).toBe("predict_smart_booking_item_availability");
    expect(inferRequiredDomainTool("Prediksi ketersediaan tenda untuk Smart Booking")).toBeNull();
    expect(inferRequiredDomainTool("Jangan cek ketersediaan tenda untuk Smart Booking 25 sampai 27 Desember")).toBeNull();
    expect(inferRequiredDomainTool("Cek riwayat di database")).toBeNull();
    expect(inferRequiredDomainTool("Apakah saya perlu membeli Tenda 4P lagi?" )).toBe("get_procurement_evidence");
    expect(inferRequiredDomainTool("Analisis pengadaan barang Bandana / Slayer" )).toBe("get_procurement_evidence");
    expect(inferRequiredDomainTool("Perlu restock Buff bulan depan?" )).toBe("get_procurement_evidence");
    expect(inferRequiredDomainTool("Apa itu metode pengadaan EOQ?" )).toBeNull();
    expect(inferRequiredDomainTool("Jelaskan perbedaan barang dan varian")).toBeNull();
    expect(inferRequiredDomainTool("Ringkas booking aktif")).toBeNull();
    expect(inferRequiredDomainTool("Bagaimana kondisi operasional hari ini?")).toBe("get_daily_operational_brief");
    expect(inferRequiredDomainTool("Buat briefing pekerjaan operasional hari ini")).toBe("get_daily_operational_brief");
    expect(inferRequiredDomainTool("Tampilkan antrean pengembalian")).toBe("list_return_queue");
    expect(inferRequiredDomainTool("Mana rental yang terlambat?")).toBe("list_rentals");
    expect(inferRequiredDomainTool("Tampilkan antrean inspeksi unit")).toBe("list_inspection_queue");
    expect(inferRequiredDomainTool("Daftar perawatan yang masih berjalan")).toBe("list_maintenance_queue");
    expect(inferRequiredDomainTool("Tampilkan notifikasi yang belum dibaca")).toBe("get_notification_digest");
    expect(inferRequiredDomainTool("Booking mana yang perlu ditangani admin?")).toBe("list_smart_booking_pending_actions");
    expect(inferRequiredDomainTool("Jangan tampilkan antrean pengembalian dulu")).toBeNull();
    expect(inferRequiredDomainTool("Cari produk katalog Sleeping Bag")).toBe("search_catalog_products");
    expect(inferRequiredDomainTool("Tampilkan paket sewa camping")).toBe("search_catalog_packages");
    expect(inferRequiredDomainTool("Cari pelanggan Nurdin")).toBe("search_renters");
    expect(inferRequiredDomainTool("Riwayat pelanggan Nurdin")).toBe("search_renters");
    expect(inferRequiredDomainTool("Cari supplier perlengkapan outdoor")).toBe("search_suppliers");
    expect(inferRequiredDomainTool("Evaluasi kinerja pemasok")).toBe("search_suppliers");
    expect(inferRequiredDomainTool("Daftar pembelian terbaru")).toBe("list_purchases");
    expect(inferRequiredDomainTool("Ringkasan penjualan bulan ini")).toBe("get_sales_overview");
    expect(inferRequiredDomainTool("Tampilkan daftar transaksi penjualan")).toBe("list_sales");
    expect(inferRequiredDomainTool("Berapa saldo Kas Operasional?")).toBe("get_operational_cash_status");
    expect(inferRequiredDomainTool("Tampilkan laporan keuangan bulan ini")).toBe("get_financial_report_summary");
    expect(inferRequiredDomainTool("Daftar pembayaran bulan ini")).toBe("list_finance_payments");
    expect(inferRequiredDomainTool("Ringkas pengeluaran bulan ini")).toBe("list_finance_expenses");
    expect(inferRequiredDomainTool("Tampilkan promosi yang aktif")).toBe("list_active_promotions");
    expect(inferRequiredDomainTool("Periksa status program loyalitas")).toBe("get_loyalty_program_status");
    expect(inferRequiredDomainTool("Tampilkan reservasi legacy")).toBe("list_legacy_reservations");
    expect(inferRequiredDomainTool("Tampilkan daftar permintaan sewa lama")).toBe("list_reservation_requests");
    expect(inferRequiredDomainTool("Tampilkan testimoni pelanggan")).toBe("get_testimonial_digest");
    expect(inferRequiredDomainTool("Laporan inventaris bulan ini")).toBe("get_inventory_report_summary");
    expect(inferRequiredDomainTool("Buat laporan Smart Booking Desember")).toBe("get_smart_booking_report_summary");
    expect(inferRequiredDomainTool("Cek status sinkronisasi Google Sheets")).toBe("get_data_hub_sync_status");
    expect(inferRequiredDomainTool("Tolong dibuatkan Smart Booking untuk tenda yang tersedia tanggal 2026-12-27 sampai 2026-12-29")).not.toBe("predict_smart_booking_item_availability");
    expect(inferRequiredDomainTool("Cek apakah barang booking tadi tersedia untuk pickup tanggal 2026-12-27 sampai 2026-12-29", "Saya membuat Smart Booking AKABC234")).toBeNull();
    expect(inferRequiredDomainTool("Jelaskan apa itu Google Sheets")).toBeNull();
  });

  it("selects bounded domain toolsets instead of exposing every module to every request", () => {
    const bookingTools = selectAssistantToolNames("Tampilkan antrean Smart Booking yang perlu ditangani", "assistant");
    expect(bookingTools).toContain("list_smart_booking_pending_actions");
    expect(bookingTools).toContain("get_smart_booking_detail");
    expect(bookingTools).not.toContain("create_smart_booking");
    expect(bookingTools).not.toContain("update_smart_booking_items");
    expect(bookingTools).toContain("search_catalog_products");
    expect(bookingTools).toContain("search_catalog_packages");
    expect(bookingTools).not.toContain("prepare_action_proposal");
    const createTools = selectAssistantToolNames("Buat Smart Booking untuk Budi besok", "assistant");
    expect(createTools).toContain("create_smart_booking");
    expect(createTools).not.toContain("update_smart_booking_items");
    expect(createTools).not.toContain("prepare_action_proposal");
    expect(createTools.has("predict_smart_booking_item_availability")).toBe(true);
    const colloquialCreateTools = selectAssistantToolNames("Buat bookingan untuk Budi", "assistant");
    expect(colloquialCreateTools).toContain("create_smart_booking");
    expect(colloquialCreateTools).not.toContain("prepare_action_proposal");
    const inflectedCreateTools = selectAssistantToolNames("Tolong dibuatkan Smart Booking untuk Budi", "assistant");
    expect(inflectedCreateTools).toContain("create_smart_booking");
    expect(inflectedCreateTools).not.toContain("prepare_action_proposal");
    const editTools = selectAssistantToolNames("Ganti sleeping bag jadi tiga pada Smart Booking", "assistant");
    expect(editTools).toContain("update_smart_booking_items");
    expect(editTools).not.toContain("create_smart_booking");
    const followUpTools = selectAssistantToolNames("Ganti sleeping bag jadi tiga\\nBuat bookingan untuk Budi tanggal 25 sampai 27 Desember", "assistant");
    expect(followUpTools).toContain("update_smart_booking_items");
    expect(bookingTools).not.toContain("get_finance_dashboard");
    expect(bookingTools).not.toContain("get_testimonial_digest");

    const financeTools = selectAssistantToolNames("Periksa saldo Kas Operasional dan laporan keuangan", "assistant");
    expect(financeTools).toContain("get_operational_cash_status");
    expect(financeTools).toContain("get_financial_report_summary");
    expect(financeTools).not.toContain("get_return_operational_detail");

    const defaultTools = selectAssistantToolNames("Halo, apa yang bisa dibantu?", "assistant");
    expect(defaultTools).toContain("get_daily_operational_brief");
    expect(defaultTools.size).toBeLessThan(15);
  });

  it("adds supporting cross-module reads for consultation and agent modes without model/provider routing", () => {
    const consultationTools = selectAssistantToolNames("Apakah perlu menambah unit sleeping bag?", "consultation", "get_procurement_evidence");
    expect(consultationTools).toContain("get_procurement_evidence");
    expect(consultationTools).toContain("get_operational_cash_status");
    expect(consultationTools).toContain("get_supplier_performance");
    expect(consultationTools).toContain("get_financial_report_summary");

    const agentTools = selectAssistantToolNames("Bantu saya menyelesaikan pengembalian rental", "agent");
    expect(agentTools).toContain("get_return_operational_detail");
    expect(agentTools).toContain("list_inspection_queue");
    expect(agentTools).toContain("list_maintenance_queue");
  });

  it("never exposes the excluded hiking module through assistant toolsets", () => {
    const names = selectAssistantToolNames("Analisis semua operasional bisnis", "agent");
    expect([...names].some((name) => /hiking|gpx|weather_forecast|pendakian/i.test(name))).toBe(false);
  });

  it("normalizes supported detail levels and fails safe to adaptive", () => {
    expect(resolveAssistantDetailLevel("detailed")).toBe("detailed");
    expect(resolveAssistantDetailLevel("concise")).toBe("concise");
    expect(resolveAssistantDetailLevel("unknown")).toBe("auto");
  });
});
