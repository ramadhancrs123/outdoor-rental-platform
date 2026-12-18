import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, test, vi } from "vitest";

const serviceMock = vi.hoisted(() => ({
  getPenyewaanContext: vi.fn(),
  getRentalOverviewCounts: vi.fn(),
  listRentals: vi.fn(),
  getRental: vi.fn(),
  getRentalCapabilities: vi.fn(),
}));

vi.mock("@/features/penyewaan/service", () => serviceMock);
vi.mock("@/features/penyewaan/utils", () => ({
  semanticRentalLabel: (value: string | null | undefined) => value ?? "-",
  rentalStatusVariant: () => "secondary",
  formatRentalDateTime: (value: string | null | undefined) => value ?? "-",
  formatRentalMoney: (value: string | number | null | undefined) => String(value ?? "-"),
}));

import { RentalList } from "@/pages/penyewaan/list";
import { RentalShow } from "@/pages/penyewaan/show";

const context = { akunAdminId:"admin-1", usahaId:"usaha-a", usahaNama:"Usaha A" };
const rental = {
  penyewaan_id:"rental-1", usaha_id:"usaha-a", reservasi_id:"reservation-1", penyewa_id:"renter-1", nomor_penyewaan:"RNT-001",
  jadwal_mulai:"2026-10-01T10:00:00Z", jadwal_kembali:"2026-10-03T10:00:00Z", tolerance_deadline:"2026-10-03T20:00:00Z",
  actual_pickup_at:"2026-10-01T10:15:00Z", actual_return_started_at:null, actual_return_completed_at:null, status:"active",
  total_amount:"750000", currency_code:"IDR", catatan:null, created_at:"2026-10-01T09:00:00Z", updated_at:"2026-10-01T10:15:00Z",
  penyewa_nama:"Ahmad Outdoor", detail_count:1, assignment_count:2,
  lines:[{
    detail_penyewaan_id:"detail-1", kind:"barang", label:"Tenda Dome 4P", quantity:2, component_count:0, components:[],
  }],
};

function wrapper(element: React.ReactNode, route: string) { return render(<QueryClientProvider client={new QueryClient({ defaultOptions:{queries:{retry:false}} })}><MemoryRouter initialEntries={[route]}>{element}</MemoryRouter></QueryClientProvider>); }

describe("Penyewaan read-side",()=> {
  beforeEach(()=> {
    serviceMock.getPenyewaanContext.mockReset();
    serviceMock.getRentalOverviewCounts.mockReset();
    serviceMock.getRentalOverviewCounts.mockResolvedValue({ total: 2, active: 1, completed: 1, fines: 1 });
    serviceMock.listRentals.mockReset();
    serviceMock.getRental.mockReset();
    serviceMock.getRentalCapabilities.mockReturnValue({read:true,mutation:false,reason:"Trusted rental command belum tersedia."});
  });
  test("rental list keeps draft rows and only exposes completion action for active rental",async()=> {
    serviceMock.getPenyewaanContext.mockResolvedValue(context);
    serviceMock.listRentals.mockResolvedValue({
      rentals:[
        rental,
        {...rental, penyewaan_id:"rental-2", nomor_penyewaan:"RNT-002", status:"draft", actual_pickup_at:null, assignment_count:0},
      ],
      total:2,
    });
    wrapper(<RentalList/>,"/penyewaan");

    expect((await screen.findAllByText("RNT-001")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("RNT-002")).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Penyewaan dikelompokkan berdasarkan penyewa/)).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Ringkasan penyewaan" })).toBeInTheDocument();
    expect(screen.getByText("Aktif")).toBeInTheDocument();
    expect(screen.getByText("Selesai")).toBeInTheDocument();
    expect(screen.getByText("Denda")).toBeInTheDocument();
    expect(screen.queryByText("Siap ambil")).not.toBeInTheDocument();
    expect(screen.getByText("Denda").parentElement).toHaveTextContent("1");
    const activeRentalTrigger = screen.getByRole("button", { name: /Ahmad Outdoor.*RNT-001/ });
    expect(activeRentalTrigger).toBeInTheDocument();
    expect(screen.queryByText("Tenda Dome 4P")).not.toBeInTheDocument();

    fireEvent.click(activeRentalTrigger);

    expect(screen.getByText("Tenda Dome 4P")).toBeInTheDocument();
    const completionLinks = screen.getAllByRole("link", { name: "Selesaikan Sewa" });
    expect(completionLinks).toHaveLength(1);
    expect(completionLinks[0].getAttribute("href")).toBe("/penyewaan/rental-1#rental-operational");
    expect(screen.getAllByRole("link", { name: "Lihat Detail Sewa" })).toHaveLength(1);
  });
  test("mobile rental list keeps status visible and uses a compact start-date sheet",async()=> {
    serviceMock.getPenyewaanContext.mockResolvedValue({ ...context, timezone:"Asia/Jakarta" });
    serviceMock.listRentals.mockResolvedValue({ rentals:[rental], total:1 });
    wrapper(<RentalList/>,"/penyewaan");

    expect(await screen.findByRole("heading",{level:1,name:"Penyewaan"})).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Cari nama, nomor, atau unit...")).toBeInTheDocument();
    expect(screen.getByRole("combobox",{name:"Status penyewaan"})).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:/^Penyewa$/})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Filter Tanggal Mulai"}));
    expect(await screen.findByText("Rentang Tanggal Mulai")).toBeInTheDocument();
    expect(screen.getByLabelText("Dari")).toHaveAttribute("type","date");
    expect(screen.getByLabelText("Sampai")).toHaveAttribute("type","date");
    expect(screen.getByRole("button",{name:"Selesai"})).toBeInTheDocument();
  });

  test("rental detail keeps inventory and finance ownership boundaries",async()=> {
    serviceMock.getPenyewaanContext.mockResolvedValue({
      ...context,
      timezone:"Asia/Jakarta",
      defaultToleranceHours:2,
      lateFeeEnabled:true,
      lateFeePerHour:10000,
    });
    serviceMock.getRental.mockResolvedValue({
      ...rental,
      lines:[{detail_penyewaan_id:"detail-1",usaha_id:"usaha-a",penyewaan_id:"rental-1",barang_id:"barang-1",varian_barang_id:null,paket_sewa_id:null,jumlah:"2",unit_price:"375000",currency_code:"IDR",subtotal:"750000",catatan:null,barang_nama:"Tenda Dome 4P",varian_nama:null,paket_nama:null}],
      sale_lines:[{detail_penjualan_id:"sale-line-1",nama_barang_snapshot:"Jas Hujan",nama_varian_snapshot:"Ukuran L",inventory_mode:"quantity",jumlah:1,unit_price:"25000",subtotal:"25000",currency_code:"IDR"}],
      components:[],
      assignments:[{penetapan_unit_id:"assign-1",usaha_id:"usaha-a",detail_penyewaan_id:"detail-1",komponen_penyewaan_id:null,unit_barang_id:"unit-1",asal_pilihan_unit_id:null,status:"assigned",ditetapkan_at:"2026-10-01T09:30:00Z",dibatalkan_at:null,alasan_substitusi:null,ditetapkan_by_admin_id:"admin-1",catatan:null,kode_unit:"TD4P-001"}],
      handover:{serah_terima_id:"handover-1",usaha_id:"usaha-a",penyewaan_id:"rental-1",serah_terima_at:"2026-10-01T10:15:00Z",actor_admin_id:"admin-1",status:"completed",catatan:null},
      extensions:[],
    });
    render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={["/penyewaan/rental-1"]}><Routes><Route path="/penyewaan/:id" element={<RentalShow/>}/></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByRole("heading",{level:1,name:"RNT-001"})).toBeInTheDocument();
    expect(screen.getByText("TD4P-001")).toBeInTheDocument();
    expect(screen.getByTestId("rental-header-countdown")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Detail Transaksi"));
    expect(screen.getByText("Barang Sewa")).toBeInTheDocument();
    expect(screen.getByText("Barang Jual")).toBeInTheDocument();
    expect(screen.getByText("Tenda Dome 4P")).toBeInTheDocument();
    expect(screen.getByText("Jas Hujan · Ukuran L")).toBeInTheDocument();
    expect(screen.getByText("Qty 1 · 25000 / item")).toBeInTheDocument();
    expect(screen.getAllByText("Sedang Disewa").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button",{name:"Denda"}));
    expect(screen.getByRole("heading",{name:"Perhitungan Denda"})).toBeInTheDocument();
    expect(screen.getByText("Estimasi denda berjalan")).toBeInTheDocument();
    expect(screen.getByRole("link",{name:/Buka Keuangan/})).toBeInTheDocument();
  });

  test("rental detail badge follows the completed rental state",async()=> {
    serviceMock.getPenyewaanContext.mockResolvedValue({
      ...context,
      timezone:"Asia/Jakarta",
      defaultToleranceHours:2,
      lateFeeEnabled:false,
      lateFeePerHour:0,
    });
    serviceMock.getRental.mockResolvedValue({
      ...rental,
      status:"completed",
      actual_return_completed_at:"2026-10-03T16:00:00Z",
      lines:[],
      sale_lines:[],
      components:[],
      assignments:[],
      handover:null,
      extensions:[],
    });
    render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={["/penyewaan/rental-1"]}><Routes><Route path="/penyewaan/:id" element={<RentalShow/>}/></Routes></MemoryRouter></QueryClientProvider>);

    expect(await screen.findByRole("heading",{level:1,name:"RNT-001"})).toBeInTheDocument();
    expect(screen.getAllByText("Selesai").length).toBeGreaterThan(0);
    expect(screen.queryByText("Sedang Disewa")).not.toBeInTheDocument();
  });

});
