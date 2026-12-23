import { beforeEach, describe, expect, it, vi } from "vitest";

const supabaseMock = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  storage: { from: vi.fn() },
}));
const returnServiceMock = vi.hoisted(() => ({
  getReturnWorkspace: vi.fn(),
}));

vi.mock("@/app/providers/supabase/client", () => ({ supabase: supabaseMock }));
vi.mock("@/features/pengembalian/service", () => returnServiceMock);

import { getOperationalReturnUnitPresentation } from "@/features/pengembalian/operational";

function queryBuilder(result: { data: unknown[]; error: null }) {
  const builder = {} as Record<string, ReturnType<typeof vi.fn>>;
  for (const method of ["select", "eq", "in", "order"]) {
    builder[method] = vi.fn(() => builder);
  }
  builder.then = vi.fn((resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve));
  return builder;
}

describe("operational return workspace presentation metadata", () => {
  beforeEach(() => {
    supabaseMock.rpc.mockReset();
    supabaseMock.from.mockReset();
    supabaseMock.storage.from.mockReset();
    returnServiceMock.getReturnWorkspace.mockReset();

    returnServiceMock.getReturnWorkspace.mockResolvedValue({
      rental: { penyewaan_id: "rental-1", usaha_id: "usaha-1" },
      renter: { penyewa_id: "renter-1", nama_lengkap: "Penyewa", nomor_telepon: null },
      units: [],
      returnRecords: [],
    });
  });

  it("enriches assigned units with variant names and variant-first product photos", async () => {
    supabaseMock.rpc.mockResolvedValue({
      data: {
        rental: {
          penyewaan_id: "rental-1",
          usaha_id: "usaha-1",
          nomor_penyewaan: "RNT-001",
          jadwal_mulai: "2026-12-01T08:00:00Z",
          jadwal_kembali: "2026-12-02T08:00:00Z",
          tolerance_deadline: "2026-12-02T18:00:00Z",
          actual_pickup_at: "2026-12-01T08:00:00Z",
          actual_return_started_at: null,
          actual_return_completed_at: null,
          status: "active",
          total_amount: 250000,
          currency_code: "IDR",
          catatan: null,
          created_at: "2026-12-01T07:00:00Z",
          updated_at: "v1",
        },
        renter: { penyewa_id: "renter-1", nama_lengkap: "Penyewa", nomor_telepon: null },
        units: [{
          unit_barang_id: "unit-1",
          kode_unit: "TECHNICAL-UNIT-001",
          barang_id: "product-1",
          barang_nama: "Jaket",
          varian_barang_id: "variant-1",
          unit_status: "rented",
          kondisi_ringkas: null,
          assignment: {
            penetapan_unit_id: "assignment-1",
            detail_penyewaan_id: "detail-1",
            komponen_penyewaan_id: null,
            status: "assigned",
          },
          return: null,
          inspection: null,
          maintenance: null,
          readiness_state: "inspection_pending",
        }],
      },
      error: null,
    });

    const tableRows: Record<string, unknown[]> = {
      barang: [{ barang_id: "product-1", nama: "Jaket" }],
      varian_barang: [{ varian_barang_id: "variant-1", nama: "Hitam · L" }],
      barang_media: [{
        barang_id: "product-1",
        storage_bucket: "rental-public-media",
        storage_path: "usaha-1/jaket.webp",
        is_cover: true,
        urutan: 1,
      }],
      varian_barang_media: [{
        varian_barang_id: "variant-1",
        storage_bucket: "rental-public-media",
        storage_path: "usaha-1/jaket-hitam-l.webp",
        is_cover: true,
        urutan: 1,
      }],
    };
    supabaseMock.from.mockImplementation((table: string) => queryBuilder({
      data: tableRows[table] ?? [],
      error: null,
    }));
    supabaseMock.storage.from.mockImplementation((bucket: string) => ({
      getPublicUrl: (path: string) => ({ data: { publicUrl: `https://media.example.test/${bucket}/${path}` } }),
    }));

    const result = await getOperationalReturnUnitPresentation("usaha-1", [{
      unit_barang_id: "unit-1",
      barang_id: "product-1",
      varian_barang_id: "variant-1",
    }]);

    expect(result["unit-1"]).toMatchObject({
      barang_nama: "Jaket",
      varian_nama: "Hitam · L",
      photo_url: "https://media.example.test/rental-public-media/usaha-1/jaket-hitam-l.webp",
    });
    expect(supabaseMock.storage.from).toHaveBeenCalledWith("rental-public-media");
  });

  it("falls back to the product cover when no variant cover exists", async () => {
    supabaseMock.rpc.mockResolvedValue({
      data: {
        rental: { penyewaan_id: "rental-1", usaha_id: "usaha-1" },
        renter: { penyewa_id: "renter-1", nama_lengkap: "Penyewa", nomor_telepon: null },
        units: [{
          unit_barang_id: "unit-1",
          kode_unit: "TECHNICAL-UNIT-001",
          barang_id: "product-1",
          barang_nama: "Carrier",
          varian_barang_id: "variant-1",
          unit_status: "rented",
          kondisi_ringkas: null,
          assignment: null,
          return: null,
          inspection: null,
          maintenance: null,
          readiness_state: "inspection_pending",
        }],
      },
      error: null,
    });
    supabaseMock.from.mockImplementation((table: string) => queryBuilder({
      data: table === "barang"
        ? [{ barang_id: "product-1", nama: "Carrier" }]
        : table === "varian_barang"
          ? [{ varian_barang_id: "variant-1", nama: "45 L" }]
          : table === "barang_media"
          ? [{
              barang_id: "product-1",
              storage_bucket: "rental-public-media",
              storage_path: "usaha-1/carrier.webp",
              is_cover: true,
              urutan: 1,
            }]
          : [],
      error: null,
    }));
    supabaseMock.storage.from.mockImplementation((bucket: string) => ({
      getPublicUrl: (path: string) => ({ data: { publicUrl: `https://media.example.test/${bucket}/${path}` } }),
    }));

    const result = await getOperationalReturnUnitPresentation("usaha-1", [{
      unit_barang_id: "unit-1",
      barang_id: "product-1",
      varian_barang_id: "variant-1",
    }]);

    expect(result["unit-1"]).toMatchObject({
      barang_nama: "Carrier",
      varian_nama: "45 L",
      photo_url: "https://media.example.test/rental-public-media/usaha-1/carrier.webp",
    });
  });
});
