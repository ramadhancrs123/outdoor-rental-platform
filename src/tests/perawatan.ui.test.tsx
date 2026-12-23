import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const maintenanceMock = vi.hoisted(() => ({
  getPerawatanContext: vi.fn(),
  getMaintenanceOverview: vi.fn(),
  listMaintenanceQueue: vi.fn(),
  listMaintenanceInspectionCandidates: vi.fn(),
  listMaintenanceUnitCandidates: vi.fn(),
  createMaintenance: vi.fn(),
  reconcileMaintenanceCommand: vi.fn(),
}));
const inspectionMock = vi.hoisted(() => ({
  listInspectionQueue: vi.fn(),
  semanticInspectionLabel: (value: string | null | undefined) => value ?? "-",
}));

vi.mock("@/features/perawatan", () => maintenanceMock);
vi.mock("@/features/pemeriksaan", () => inspectionMock);
vi.mock("@/features/perawatan/utils", () => ({
  formatMaintenanceDateTime: (value: string | null | undefined) => value ?? "-",
  semanticMaintenanceLabel: (value: string | null | undefined) => ({
    repair: "Perbaikan",
    cleaning: "Pembersihan",
    replacement: "Penggantian",
    inspection_follow_up: "Tindak lanjut pemeriksaan",
    planned: "Direncanakan",
    in_progress: "Berjalan",
    completed: "Selesai",
    maintenance_required: "Perlu Perawatan",
    cleaning_required: "Perlu Dibersihkan",
  }[value ?? ""] ?? value ?? "-"),
}));

import { PerawatanCreate } from "@/pages/perawatan/create";
import { PerawatanList } from "@/pages/perawatan/list";

const context = {
  akunAdminId: "admin-1",
  akunAdminNama: "Admin Akasha",
  usahaId: "usaha-a",
  usahaNama: "Akasha Outdoor",
  businessTimezone: "Asia/Jakarta",
};

function renderApp(entry: string, element: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/perawatan" element={element} />
          <Route path="/perawatan/create" element={<PerawatanCreate />} />
          <Route path="/perawatan/:id" element={<div>Detail Perawatan</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Perawatan compact UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    maintenanceMock.getPerawatanContext.mockResolvedValue(context);
    maintenanceMock.getMaintenanceOverview.mockResolvedValue({ total: 8, planned: 2, inProgress: 3, completed: 3 });
    maintenanceMock.listMaintenanceQueue.mockResolvedValue([{
      perawatan_id: "maintenance-1",
      usaha_id: "usaha-a",
      unit_barang_id: "unit-1",
      pemeriksaan_id: "inspection-1",
      jenis_perawatan: "repair",
      deskripsi_pekerjaan: "Ganti resleting sisi kiri dan uji buka-tutup.",
      status: "in_progress",
      dimulai_at: "2026-12-20T08:00:00Z",
      selesai_at: null,
      biaya: 50000,
      currency_code: "IDR",
      pelaksana: "Teknisi",
      catatan: null,
      created_at: "2026-12-20T07:00:00Z",
      updated_at: "2026-12-20T08:00:00Z",
      kode_unit: "CAR-045",
      barang_nama: "Carrier",
      unit_status: "maintenance",
      pemeriksaan_hasil: "issue_found",
      verification_result: null,
      is_latest_for_unit: true,
    }]);
    maintenanceMock.listMaintenanceInspectionCandidates.mockResolvedValue([]);
    maintenanceMock.listMaintenanceUnitCandidates.mockResolvedValue([
      { unit_barang_id: "unit-1", kode_unit: "CAR-045", status: "ready", barang_nama: "Carrier", varian_nama: "45 L" },
    ]);
    maintenanceMock.createMaintenance.mockResolvedValue({ perawatan_id: "maintenance-new", status: "planned" });
    inspectionMock.listInspectionQueue.mockResolvedValue([]);
  });

  it("shows visual KPI cards and compact maintenance job cards", async () => {
    renderApp("/perawatan", <PerawatanList />);
    expect(await screen.findByRole("heading", { name: "Perawatan" })).toBeInTheDocument();
    const summary = screen.getByRole("group", { name: "Ringkasan perawatan" });
    expect(within(summary).getByText("Total")).toBeInTheDocument();
    expect(await within(summary).findByText("8")).toBeInTheDocument();
    expect(within(summary).getByText("Berjalan")).toBeInTheDocument();

    const card = await screen.findByTestId("maintenance-card");
    expect(within(card).getByText("Carrier")).toBeInTheDocument();
    expect(within(card).getByText("CAR-045 · Perbaikan")).toBeInTheDocument();
    expect(within(card).getByText("Berjalan")).toBeInTheDocument();
    expect(card).toHaveAttribute("href", "/perawatan/maintenance-1");
  });

  it("lets admin quickly find and select a manual unit by item, variant, or unit code", async () => {
    renderApp("/perawatan/create", <PerawatanCreate />);
    await screen.findByRole("heading", { name: "Buat Perawatan" });
    fireEvent.click(screen.getByRole("button", { name: "Pilih Unit Langsung" }));

    const search = screen.getByPlaceholderText("Cari barang, varian, atau kode unit...");
    fireEvent.change(search, { target: { value: "45 L" } });
    const group = await screen.findByTestId("maintenance-unit-group");
    expect(within(group).getByText("Carrier · 45 L")).toBeInTheDocument();
    fireEvent.click(within(group).getByText("1 unit siap disewakan"));
    fireEvent.click(within(group).getByRole("button", { name: /CAR-045/ }));
    expect(screen.getByText("CAR-045 · Unit siap disewakan")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
    expect(await screen.findByRole("button", { name: /Detail Pekerjaan/ })).toHaveAttribute("aria-current", "step");
    fireEvent.change(screen.getByLabelText("Deskripsi Pekerjaan"), { target: { value: "Perbaiki tali carrier." } });
    fireEvent.change(screen.getByPlaceholderText("Alasan perawatan manual"), { target: { value: "Jahitan terlepas." } });
    fireEvent.click(screen.getByRole("button", { name: "Tinjau" }));
    expect(await screen.findByRole("button", { name: /Tinjau/ })).toHaveAttribute("aria-current", "step");
    fireEvent.click(screen.getByRole("button", { name: "Buat Perawatan" }));
    await screen.findByText("Detail Perawatan");
    await waitFor(() => expect(maintenanceMock.createMaintenance).toHaveBeenCalledWith(
      "usaha-a",
      expect.objectContaining({ unitBarangId: "unit-1", pemeriksaanId: null, deskripsiPekerjaan: "Perbaiki tali carrier.", catatan: "Jahitan terlepas." }),
      expect.any(String),
    ));
  });
});
