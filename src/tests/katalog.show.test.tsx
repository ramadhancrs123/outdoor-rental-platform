import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reactQueryMocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
  useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  invalidateQueries: vi.fn(),
  useQueryClient: vi.fn(() => ({ invalidateQueries: reactQueryMocks.invalidateQueries })),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: reactQueryMocks.useQuery,
  useMutation: reactQueryMocks.useMutation,
  useQueryClient: reactQueryMocks.useQueryClient,
}));
vi.mock("@/features/katalog", () => ({
  getCatalogContext: vi.fn(),
  getCatalogMediaUrl: vi.fn(() => "https://media.example.test/carrier-cover.jpg"),
  getCatalogProduct: vi.fn(),
  setCatalogProductStatus: vi.fn(),
  setCatalogProductVisibility: vi.fn(),
}));

import { CatalogShow } from "@/pages/katalog/show";
import type { CatalogProductDetail } from "@/features/katalog/types";
import { CATALOG_PRODUCT_MEDIA_BUCKET } from "@/features/katalog/types";

const product: CatalogProductDetail = {
  barang_id: "product-1",
  usaha_id: "usaha-1",
  kategori_barang_id: "category-1",
  nama: "Carrier",
  slug: "carrier",
  deskripsi: "Carrier untuk perlengkapan pendakian.",
  ringkasan_publik: "Carrier hiking dengan kapasitas luas.",
  status: "active",
  is_public: false,
  is_rentable: true,
  is_sellable: false,
  harga_jual: null,
  inventory_mode: "serialized",
  updated_at: "2026-11-02T00:00:00.000Z",
  kategori: { kategori_barang_id: "category-1", nama: "Tas & Carrier", status: "active" },
  active_tariff: {
    tarif_sewa_id: "tariff-1",
    usaha_id: "usaha-1",
    barang_id: "product-1",
    varian_barang_id: null,
    paket_sewa_id: null,
    nama: "Sewa Harian",
    durasi_unit: "hari",
    durasi_nilai: 1,
    nominal: 25000,
    currency_code: "IDR",
    berlaku_mulai: "2026-11-01T00:00:00.000Z",
    berlaku_sampai: null,
    status: "active",
    updated_at: "2026-11-01T00:00:00.000Z",
  },
  variants: [{
    varian_barang_id: "variant-45l",
    barang_id: "product-1",
    usaha_id: "usaha-1",
    nama: "45 L",
    kode_internal: null,
    deskripsi: "Kapasitas ringkas untuk perjalanan singkat.",
    atribut_pembeda: { kapasitas: "45 L" },
    status: "active",
    is_rentable: null,
    is_sellable: null,
    harga_jual: null,
    inventory_mode: null,
    updated_at: "2026-11-01T00:00:00.000Z",
  }],
  tariffs: [{
    tarif_sewa_id: "tariff-1",
    usaha_id: "usaha-1",
    barang_id: "product-1",
    varian_barang_id: null,
    paket_sewa_id: null,
    nama: "Sewa Harian",
    durasi_unit: "hari",
    durasi_nilai: 1,
    nominal: 25000,
    currency_code: "IDR",
    berlaku_mulai: "2026-11-01T00:00:00.000Z",
    berlaku_sampai: null,
    status: "active",
    updated_at: "2026-11-01T00:00:00.000Z",
  }],
  media: [{
    barang_media_id: "media-1",
    usaha_id: "usaha-1",
    barang_id: "product-1",
    storage_bucket: CATALOG_PRODUCT_MEDIA_BUCKET,
    storage_path: "usaha-1/product-1/media-1/carrier.jpg",
    media_type: "image/jpeg",
    urutan: 1,
    is_cover: true,
    status: "valid",
  }],
  package_references: [],
};

function renderDetail(detail: CatalogProductDetail = product) {
  reactQueryMocks.useQuery.mockImplementation((options: { queryKey: unknown[] }) => (
    options.queryKey[1] === "context"
      ? {
          data: { usahaId: "usaha-1", usahaName: "Akasha Store", usahaSlug: "akasha-store" },
          isPending: false,
          error: null,
        }
      : {
          data: detail,
          isPending: false,
          error: null,
          refetch: vi.fn(),
        }
  ));

  return render(
    <MemoryRouter initialEntries={["/katalog/show/product-1"]}>
      <Routes>
        <Route path="/katalog/show/:id" element={<CatalogShow />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Catalog product detail responsive layout", () => {
  beforeEach(() => {
    reactQueryMocks.useQuery.mockReset();
    reactQueryMocks.useMutation.mockClear();
    reactQueryMocks.invalidateQueries.mockReset();
    reactQueryMocks.useQueryClient.mockClear();
  });

  it("keeps the product identity and information compact with a readable mobile layout", () => {
    const { container } = renderDetail();
    const mediaSection = screen.getByRole("region", { name: "Media dan informasi produk" });
    const cards = mediaSection.querySelectorAll('[data-slot="card"]');
    const gallery = cards[0];
    const information = screen.getByText("Informasi produk").closest('[data-slot="card"]');

    expect(mediaSection.className).toContain("min-w-0");
    expect(mediaSection.className).toContain("catalog-detail-media-layout");
    expect(cards).toHaveLength(2);
    expect(gallery?.className).toContain("w-full");
    expect(gallery?.className).toContain("min-w-0");
    expect(information?.className).toContain("w-full");
    expect(information?.className).toContain("min-w-0");
    expect(screen.getByText("Deskripsi dan ringkasan")).toBeInTheDocument();
    expect(screen.getByText("Tarif aktif")).toBeInTheDocument();
    expect(container.querySelector('img[alt="Cover Carrier"]')?.className).toContain("object-contain");
    expect(screen.getByRole("button", { name: "Nonaktifkan" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tampilkan" })).toBeInTheDocument();
  });

  it("confirms a product status action directly from the catalog detail", async () => {
    renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "Nonaktifkan" }));

    expect(await screen.findByRole("heading", { name: "Nonaktifkan barang?" })).toBeInTheDocument();
    expect(screen.getByText(/Data barang, unit fisik, dan histori tetap tersimpan/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Konfirmasi" })).toBeInTheDocument();
  });

  it("keeps the legacy media warning outside the responsive media grid", () => {
    renderDetail({
      ...product,
      media: [...product.media, {
        barang_media_id: "legacy-media",
        usaha_id: "usaha-1",
        barang_id: "product-1",
        storage_bucket: "legacy-product-bucket",
        storage_path: "legacy/carrier.jpg",
        media_type: "image/jpeg",
        urutan: 2,
        is_cover: false,
        status: "valid",
      }],
    });

    const warning = screen.getByText("Beberapa foto lama belum dapat ditampilkan").closest('[role="alert"]');
    const mediaSection = screen.getByRole("region", { name: "Media dan informasi produk" });

    expect(warning).toBeTruthy();
    expect(mediaSection.contains(warning)).toBe(false);
  });
});
