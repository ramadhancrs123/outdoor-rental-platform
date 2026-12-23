import { describe, expect, it, vi } from "vitest";
import {
  executeOperationalTool,
  isOperationalTool,
  OPERATIONAL_TOOL_DEFINITIONS,
  type OperationalRpcReader,
  type OperationalTableReader,
} from "../../supabase/functions/akasha-assistant/operational-tools";

const context = {
  usahaId: "11111111-1111-4111-8111-111111111111",
  adminId: "22222222-2222-4222-8222-222222222222",
  timezone: "Asia/Jakarta",
};

function readers(
  table: OperationalTableReader,
  rpc: OperationalRpcReader = async () => null,
) {
  return { readTable: table, readRpc: rpc, context };
}

describe("Akasha Assistant operational tools", () => {
  it("registers the P0 operational read tools without exposing mutation tools", () => {
    const names = OPERATIONAL_TOOL_DEFINITIONS.map((tool) => tool.name);
    expect(names).toContain("get_daily_operational_brief");
    expect(names).toContain("list_rentals");
    expect(names).toContain("list_return_queue");
    expect(names).toContain("list_inspection_queue");
    expect(names).toContain("list_maintenance_queue");
    expect(names).toContain("get_notification_digest");
    expect(isOperationalTool("get_daily_operational_brief")).toBe(true);
    expect(isOperationalTool("execute_approved_unit_return")).toBe(false);
    expect(names.some((name) => /execute|approve|update|delete|create/i.test(name))).toBe(false);
  });

  it("classifies rental deadlines using the recorded return and tolerance timestamps", async () => {
    const now = Date.now();
    const rows = [
      {
        penyewaan_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        nomor_penyewaan: "R-101", status: "active",
        jadwal_mulai: new Date(now - 86_400_000).toISOString(),
        jadwal_kembali: new Date(now - 3_600_000).toISOString(),
        tolerance_deadline: new Date(now + 3_600_000).toISOString(),
      },
      {
        penyewaan_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        nomor_penyewaan: "R-102", status: "active",
        jadwal_mulai: new Date(now - 172_800_000).toISOString(),
        jadwal_kembali: new Date(now - 86_400_000).toISOString(),
        tolerance_deadline: new Date(now - 3_600_000).toISOString(),
      },
      {
        penyewaan_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        nomor_penyewaan: "R-103", status: "active",
        jadwal_mulai: new Date(now - 86_400_000).toISOString(),
        jadwal_kembali: new Date(now + 86_400_000).toISOString(),
        tolerance_deadline: new Date(now + 172_800_000).toISOString(),
      },
    ];
    const readTable = vi.fn<OperationalTableReader>(async () => ({ rows, total: rows.length }));
    const result = await executeOperationalTool({
      name: "list_return_queue",
      args: { due_state: "late_within_tolerance", limit: 10 },
      ...readers(readTable),
    }) as { items: Array<{ rental_number: string; due_state: string }>; total_matching: number };

    expect(result.total_matching).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ rental_number: "R-101", due_state: "late_within_tolerance" });
    expect(readTable).toHaveBeenCalledWith("penyewaan", expect.any(URLSearchParams));
  });

  it("sanitizes renter contact and payment data from rental detail before returning it to the model", async () => {
    const raw = {
      rental: {
        penyewaan_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        nomor_penyewaan: "R-201",
        status: "active",
        jadwal_mulai: "2026-12-23T02:00:00.000Z",
        jadwal_kembali: "2026-12-24T02:00:00.000Z",
        tolerance_deadline: "2026-12-24T12:00:00.000Z",
        total_amount: 150000,
        currency_code: "IDR",
      },
      renter: { penyewa_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", nama_lengkap: "Rahasia", nomor_telepon: "081234567890" },
      payments: [{ amount: 100000, reference_text: "private-bank-reference" }],
      lines: [{
        detail_penyewaan_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        barang_nama: "Tenda",
        varian_nama: "4 orang",
        jumlah: 1,
        subtotal: 150000,
        assignments: [{ unit_barang_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", kode_unit: "TD-01", status: "assigned" }],
      }],
    };
    const readRpc = vi.fn<OperationalRpcReader>(async () => raw);
    const result = await executeOperationalTool({
      name: "get_rental_operational_detail",
      args: { rental_id: raw.rental.penyewaan_id },
      ...readers(vi.fn<OperationalTableReader>(), readRpc),
    });

    const serialized = JSON.stringify(result);
    expect(serialized).toContain("Tenda");
    expect(serialized).toContain("TD-01");
    expect(serialized).not.toContain("Rahasia");
    expect(serialized).not.toContain("081234567890");
    expect(serialized).not.toContain("private-bank-reference");
    expect(readRpc).toHaveBeenCalledWith("get_operational_rental_workspace", {
      p_usaha_id: context.usahaId,
      p_penyewaan_id: raw.rental.penyewaan_id,
    });
  });

  it("strips renter identity and contact data from the return workspace before it reaches the model", async () => {
    const rentalId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const raw = {
      rental: {
        penyewaan_id: rentalId, nomor_penyewaan: "R-302", status: "return_in_progress",
        jadwal_mulai: "2026-12-20T02:00:00Z", jadwal_kembali: "2026-12-22T02:00:00Z",
        tolerance_deadline: "2026-12-22T12:00:00Z", total_amount: 200000, currency_code: "IDR",
      },
      renter: { penyewa_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", nama_lengkap: "Identitas Privat", nomor_telepon: "081234567890" },
      units: [{
        unit_barang_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", kode_unit: "TN-03",
        unit_status: "inspection_pending", kondisi_ringkas: "Perlu inspeksi",
        assignment: { penetapan_unit_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", status: "assigned" },
        return: { diterima_at: "2026-12-23T01:00:00Z", kondisi_awal: "basah", status_pemeriksaan: "pending", catatan: "Catatan pengembalian" },
        inspection: null, maintenance: null, readiness_state: "inspection_pending",
      }],
    };
    const readRpc = vi.fn<OperationalRpcReader>(async () => raw);
    const result = await executeOperationalTool({
      name: "get_return_operational_detail",
      args: { rental_id: rentalId },
      ...readers(vi.fn<OperationalTableReader>(), readRpc),
    });
    const serialized = JSON.stringify(result);
    expect(serialized).toContain("R-302");
    expect(serialized).toContain("TN-03");
    expect(serialized).not.toContain("Identitas Privat");
    expect(serialized).not.toContain("081234567890");
    expect(serialized).not.toContain("renter");
  });

  it("returns a useful partial daily brief when one domain read fails", async () => {
    const readTable = vi.fn<OperationalTableReader>(async (resource) => {
      if (resource === "perawatan") throw new Error("private backend failure");
      return { rows: [], total: 0 };
    });
    const readRpc = vi.fn<OperationalRpcReader>(async (name) => {
      if (name === "admin_get_akasha_smart_booking_summary") return { total: 2, received: 1 };
      if (name === "admin_list_akasha_smart_bookings") return { total: 0, offset: 0, items: [] };
      if (name === "akasha_assistant_inventory_overview") {
        return {
          as_of: new Date().toISOString(),
          summary: {
            active_products: 5, ready_units: 8, rented_units: 2,
            inspection_pending_units: 1, maintenance_units: 2,
            damaged_units: 0, lost_units: 0, inactive_units: 3,
          },
        };
      }
      return null;
    });
    const result = await executeOperationalTool({
      name: "get_daily_operational_brief",
      args: { date: "2026-12-23" },
      ...readers(readTable, readRpc),
    }) as { sections: Record<string, { state: string; data?: unknown }> };

    expect(result.sections.smart_booking_summary.state).toBe("complete");
    expect(result.sections.inventory_capacity.state).toBe("complete");
    expect(result.sections.maintenance_queue.state).toBe("unavailable");
    expect(result.sections.maintenance_queue.data).toBeUndefined();
  });

  it("returns a date-aware Smart Booking estimate without exposing customer contact fields", async () => {
    const tariffId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const readRpc = vi.fn<OperationalRpcReader>(async () => ({
      smart_booking_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      reference_code: "AKABC234",
      workflow_status: "received",
      revision: 1,
      customer_name: "Budi Santoso",
      customer_phone: "081234567890",
      requested_pickup_date: "2026-12-27",
      requested_return_date: "2026-12-29",
      quote_total: 250000,
      lines: [{
        line_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        kind: "rental", name: "Tenda 4P", quantity: 1,
        barang_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        varian_barang_id: null, paket_sewa_id: null,
        unit_price: 250000, tarif_sewa_id: tariffId, subtotal: 250000,
      }],
    }));
    const readTable = vi.fn<OperationalTableReader>(async (resource) => resource === "tarif_sewa"
      ? { total: 1, rows: [{ tarif_sewa_id: tariffId, durasi_unit: "hari", durasi_nilai: 1 }] }
      : { total: 0, rows: [] });

    const result = await executeOperationalTool({
      name: "get_smart_booking_detail",
      args: { smart_booking_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
      ...readers(readTable, readRpc),
    }) as Record<string, unknown>;

    expect(result).toMatchObject({
      reference_code: "AKABC234",
      quote_snapshot_total: 250000,
      estimate: { status: "complete", total: 500000, currency_code: "IDR" },
      items: [{ line_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", kind: "rental", barang_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", varian_barang_id: null, paket_sewa_id: null, quantity: 1 }],
    });
    expect(JSON.stringify(result)).not.toContain("Budi Santoso");
    expect(JSON.stringify(result)).not.toContain("081234567890");
  });

  it("reads each pending Smart Booking state separately so completed rows cannot hide work items", async () => {
    const readRpc = vi.fn<OperationalRpcReader>(async (_name, args) => ({
      total: 1,
      offset: 0,
      items: [{
        smart_booking_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        reference_code: "AK-101",
        workflow_status: args.p_status,
        requested_pickup_date: "2026-12-24",
        requested_return_date: "2026-12-25",
        quote_total: 120000,
        currency_code: "IDR",
        line_count: 1,
        line_summary: [{ kind: "rental", name: "Tenda", variant: "4 orang", quantity: 1 }],
      }],
    }));
    const result = await executeOperationalTool({
      name: "list_smart_booking_pending_actions",
      args: { limit: 5 },
      ...readers(vi.fn<OperationalTableReader>(), readRpc),
    }) as { total: number; items: Array<{ workflow_status: string }> };

    expect(readRpc).toHaveBeenCalledTimes(6);
    expect(result.total).toBe(6);
    expect(result.items).toHaveLength(5);
    expect(result.items.every((item) => item.workflow_status !== "fulfilled")).toBe(true);
  });

  it("rejects malformed identifiers and unsupported filters before touching data", async () => {
    const readTable = vi.fn<OperationalTableReader>(async () => ({ rows: [], total: 0 }));
    await expect(executeOperationalTool({
      name: "get_return_operational_detail",
      args: { rental_id: "not-a-uuid" },
      ...readers(readTable),
    })).rejects.toThrow("TOOL_ARGUMENTS_INVALID");
    await expect(executeOperationalTool({
      name: "list_rentals",
      args: { status: "everything" },
      ...readers(readTable),
    })).rejects.toThrow("TOOL_ARGUMENTS_INVALID");
    expect(readTable).not.toHaveBeenCalled();
  });
});
