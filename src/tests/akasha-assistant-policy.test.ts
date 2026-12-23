import { describe, expect, it } from "vitest";
import {
  assistantOutputTokenBudget,
  buildAssistantSystemPrompt,
  inferRequiredDomainTool,
  resolveAssistantDetailLevel,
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
    expect(prompt).toContain("get_procurement_evidence");
    expect(prompt).toContain("Jangan mengarang ROI/payback");
    expect(prompt).toContain("Permintaan Smart Booking yang belum terkonversi adalah sinyal demand");
    expect(prompt).toContain("Jangan memanggil tool tambahan atau mengulang pagination");
    expect(prompt).toContain("bukan riwayat semua perubahan database");
    expect(prompt).toContain("jumlah hasil");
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
  });

  it("normalizes supported detail levels and fails safe to adaptive", () => {
    expect(resolveAssistantDetailLevel("detailed")).toBe("detailed");
    expect(resolveAssistantDetailLevel("concise")).toBe("concise");
    expect(resolveAssistantDetailLevel("unknown")).toBe("auto");
  });
});
