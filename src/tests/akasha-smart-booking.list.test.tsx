import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const serviceMock = vi.hoisted(() => ({
  getAkashaSmartBookingCalendar: vi.fn(),
  getAkashaSmartBookingSummary: vi.fn(),
  listAkashaSmartBookings: vi.fn(),
}));

vi.mock("@/features/akasha-smart-booking/service", () => serviceMock);
vi.mock("@/app/current-usaha-context", () => ({
  useCurrentUsaha: () => ({
    status: "ready",
    current: { usahaId: "usaha-a", usahaNama: "Akasha Outdoor", timezone: "Asia/Jakarta" },
    error: null,
  }),
}));

import { AkashaSmartBookingList } from "@/pages/akasha-smart-booking/list";

const summary = {
  total: 3,
  received: 2,
  reviewing: 0,
  acknowledged: 0,
  customer_action_required: 0,
  change_requested: 0,
  cancellation_pending: 0,
  ready_for_checkout: 0,
  closed: 1,
  pending_change_requests: 0,
  pickup_today: 1,
  pickup_tomorrow: 0,
  today_business_date: "2026-11-16",
  business_timezone: "Asia/Jakarta",
  inventory_is_reserved: false as const,
};

const bookings = {
  items: [
    {
      smart_booking_id: "booking-1",
      reference_code: "AK9AQA53",
      reservation_id: null,
      reservation_number: null,
      customer_name: "Test Customer",
      customer_phone: "081234567890",
      workflow_status: "received" as const,
      requested_pickup_date: "2026-11-16",
      requested_return_date: "2026-11-17",
      quote_total: 65000,
      currency_code: "IDR",
      revision: 1,
      created_at: "2026-11-15T08:00:00Z",
      line_count: 3,
      line_summary: [
        { kind: "rental" as const, name: "Tenda", variant: "4P", quantity: 2 },
        { kind: "rental" as const, name: "Jaket", variant: "Hitam · L", quantity: 1 },
        { kind: "sale" as const, name: "Gas", variant: null, quantity: 2 },
      ],
      pending_change_count: 0,
    },
    {
      smart_booking_id: "booking-2",
      reference_code: "AKHN3KKE",
      reservation_id: null,
      reservation_number: null,
      customer_name: "Customer Expired",
      customer_phone: "081200000001",
      workflow_status: "expired" as const,
      requested_pickup_date: "2026-11-17",
      requested_return_date: "2026-11-18",
      quote_total: 132000,
      currency_code: "IDR",
      revision: 2,
      created_at: "2026-11-14T08:00:00Z",
      line_count: 4,
      line_summary: [
        { kind: "rental" as const, name: "Tenda", variant: "4P", quantity: 2 },
        { kind: "rental" as const, name: "Carrier", variant: "45 L", quantity: 2 },
        { kind: "rental" as const, name: "Jaket", variant: "Hitam · L", quantity: 2 },
        { kind: "rental" as const, name: "Matras", variant: null, quantity: 2 },
      ],
      pending_change_count: 0,
    },
    {
      smart_booking_id: "booking-3",
      reference_code: "AKKCYU7B",
      reservation_id: "reservation-3",
      reservation_number: "RSV-003",
      customer_name: "Nurdin",
      customer_phone: "081234567891",
      workflow_status: "fulfilled" as const,
      requested_pickup_date: "2026-11-16",
      requested_return_date: "2026-11-17",
      quote_total: 50000,
      currency_code: "IDR",
      revision: 3,
      created_at: "2026-11-13T08:00:00Z",
      line_count: 2,
      line_summary: [
        { kind: "rental" as const, name: "Carrier", variant: "45 L", quantity: 1 },
        { kind: "rental" as const, name: "Matras", variant: null, quantity: 1 },
      ],
      pending_change_count: 0,
    },
  ],
  total: 3,
  limit: 25,
  offset: 0,
};

const calendar = {
  business_timezone: "Asia/Jakarta",
  date_from: "2026-11-02",
  date_until: "2026-12-13",
  scheduled_count: 3,
  pickup_count: 1,
  return_count: 1,
  unscheduled_count: 0,
  agenda_total: 0,
  days: [],
  agenda: [],
};

function renderList() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/reservasi"]}>
        <AkashaSmartBookingList />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Akasha Smart Booking reservation list", () => {
  beforeEach(() => {
    serviceMock.getAkashaSmartBookingCalendar.mockReset().mockResolvedValue(calendar);
    serviceMock.getAkashaSmartBookingSummary.mockReset().mockResolvedValue(summary);
    serviceMock.listAkashaSmartBookings.mockReset().mockResolvedValue(bookings);
  });

  it("opens on the compact reservation list and renders readable operational cards", async () => {
    renderList();

    expect(await screen.findByRole("heading", { level: 1, name: "Reservasi" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /Buka reservasi Test Customer AK9AQA53/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Daftar Reservasi/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Kalender" })).toHaveAttribute("aria-selected", "false");

    const firstCard = screen.getByRole("link", { name: /Buka reservasi Test Customer AK9AQA53/ });
    expect(firstCard).toHaveAttribute("href", "/reservasi/booking-1");
    expect(within(firstCard).getByText("3 jenis · 5 unit")).toBeInTheDocument();
    expect(within(firstCard).getByText("16 Nov → 17 Nov")).toBeInTheDocument();
    expect(within(firstCard).getByText("2H 1M")).toBeInTheDocument();
    expect(within(firstCard).getByText("Menunggu Konfirmasi")).toBeInTheDocument();

    const expiredCard = screen.getByRole("link", { name: /Buka reservasi Customer Expired AKHN3KKE/ });
    expect(within(expiredCard).getByText("Lewat Batas")).toBeInTheDocument();
    expect(expiredCard.className).toContain("border-l-rose-500");

    const completedCard = screen.getByRole("link", { name: /Buka reservasi Nurdin AKKCYU7B/ });
    expect(within(completedCard).getByText("Selesai")).toBeInTheDocument();
    expect(completedCard.className).toContain("border-l-muted-foreground");

    expect(screen.getByRole("region", { name: "Ringkasan reservasi" })).toBeInTheDocument();
    expect(screen.queryByText("Kalender reservasi")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Tindak lanjut/ })).not.toBeInTheDocument();
  });

  it("uses distinct labels and colors for received, reviewing, and acknowledged workflow states", async () => {
    const workflowItems = [
      { ...bookings.items[0], smart_booking_id: "received", reference_code: "AKREC001", workflow_status: "received" as const },
      { ...bookings.items[0], smart_booking_id: "reviewing", reference_code: "AKREV001", workflow_status: "reviewing" as const },
      { ...bookings.items[0], smart_booking_id: "acknowledged", reference_code: "AKACK001", workflow_status: "acknowledged" as const },
    ];
    serviceMock.listAkashaSmartBookings.mockResolvedValue({ ...bookings, items: workflowItems, total: 3 });
    renderList();

    const received = await screen.findByRole("link", { name: /Test Customer AKREC001/ });
    const reviewing = screen.getByRole("link", { name: /Test Customer AKREV001/ });
    const acknowledged = screen.getByRole("link", { name: /Test Customer AKACK001/ });

    expect(within(received).getByText("Menunggu Konfirmasi")).toBeInTheDocument();
    expect(within(received).getByText("Menunggu Konfirmasi").closest("[data-status-tone]")).toHaveAttribute("data-status-tone", "waiting");
    expect(within(reviewing).getByText("Sedang Ditinjau")).toBeInTheDocument();
    expect(within(reviewing).getByText("Sedang Ditinjau").closest("[data-status-tone]")).toHaveAttribute("data-status-tone", "review");
    expect(within(acknowledged).getByText("Sudah Ditinjau")).toBeInTheDocument();
    expect(within(acknowledged).getByText("Sudah Ditinjau").closest("[data-status-tone]")).toHaveAttribute("data-status-tone", "review");
  });

  it("keeps status and pickup-date filtering connected to server read model", async () => {
    renderList();
    await screen.findByRole("link", { name: /Buka reservasi Test Customer AK9AQA53/ });

    fireEvent.click(screen.getByRole("combobox", { name: "Filter status reservasi" }));
    fireEvent.click(await screen.findByRole("option", { name: "Lewat Batas" }));
    await waitFor(() => expect(serviceMock.listAkashaSmartBookings).toHaveBeenLastCalledWith(expect.objectContaining({
      usahaId: "usaha-a",
      status: "expired",
      limit: 10,
      offset: 0,
    })));

    fireEvent.click(screen.getByRole("button", { name: "Filter tanggal pengambilan" }));
    expect(await screen.findByText("Filter tanggal pengambilan")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Dari tanggal"), { target: { value: "2026-11-16" } });
    fireEvent.change(screen.getByLabelText("Sampai tanggal"), { target: { value: "2026-11-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Terapkan" }));

    await waitFor(() => expect(serviceMock.listAkashaSmartBookings).toHaveBeenLastCalledWith(expect.objectContaining({
      status: "expired",
      pickupFrom: "2026-11-16",
      pickupUntil: "2026-11-20",
    })));
  });

  it("paginates the reservation list and supports a larger page size", async () => {
    serviceMock.listAkashaSmartBookings.mockResolvedValue({ ...bookings, total: 26, limit: 10, offset: 0 });
    renderList();
    await screen.findByRole("link", { name: /Buka reservasi Test Customer AK9AQA53/ });
    await waitFor(() => expect(serviceMock.listAkashaSmartBookings).toHaveBeenCalledWith(expect.objectContaining({ limit: 10, offset: 0 })));

    fireEvent.click(screen.getByRole("button", { name: "Berikutnya" }));
    await waitFor(() => expect(serviceMock.listAkashaSmartBookings).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 10, offset: 10 })));
    expect(await screen.findByText("Menampilkan 11–20 dari 26")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("combobox", { name: "Jumlah reservasi per halaman" }));
    fireEvent.click(await screen.findByRole("option", { name: "20 / halaman" }));
    await waitFor(() => expect(serviceMock.listAkashaSmartBookings).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 20, offset: 0 })));
  });

  it("opens the calendar confirmation queue and separates pending from confirmed bookings", async () => {
    const pendingItem = { ...bookings.items[0], workflow_status: "received" as const, reference_code: "AKWAIT001" };
    const confirmedItem = { ...bookings.items[0], workflow_status: "ready_for_checkout" as const, reference_code: "AKREADY01" };
    serviceMock.getAkashaSmartBookingSummary.mockResolvedValue({ ...summary, received: 1, reviewing: 0, acknowledged: 0, change_requested: 0, ready_for_checkout: 1 });
    serviceMock.listAkashaSmartBookings.mockImplementation(async (input: { status?: string; limit?: number; offset?: number }) => {
      const item = input.status === "ready_for_checkout" ? confirmedItem
        : input.status === "received" ? pendingItem
          : null;
      const items = input.status === "all" || input.status == null ? bookings.items : item ? [item] : [];
      return { ...bookings, items, total: input.status === "all" || input.status == null ? bookings.total : item ? 1 : 0, limit: input.limit ?? 10, offset: input.offset ?? 0 };
    });
    renderList();
    await screen.findByRole("link", { name: /Buka reservasi Test Customer AK9AQA53/ });
    fireEvent.click(screen.getByRole("tab", { name: "Kalender" }));
    expect(await screen.findByText("Kalender reservasi")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Antrean/ }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Antrean Konfirmasi Reservasi" })).toBeInTheDocument();
    expect(await within(dialog).findByRole("link", { name: /AKWAIT001/ })).toBeInTheDocument();
    expect(serviceMock.listAkashaSmartBookings).toHaveBeenCalledWith(expect.objectContaining({
      status: "received", usahaId: "usaha-a", limit: 10, offset: 0,
    }));

    fireEvent.click(within(dialog).getByRole("tab", { name: /Sudah Dikonfirmasi/ }));
    expect(await within(dialog).findByRole("link", { name: /AKREADY01/ })).toBeInTheDocument();
    expect(serviceMock.listAkashaSmartBookings).toHaveBeenCalledWith(expect.objectContaining({
      status: "ready_for_checkout", usahaId: "usaha-a", limit: 10, offset: 0,
    }));
  });

  it("keeps calendar available as a secondary view", async () => {
    renderList();
    await screen.findByRole("link", { name: /Buka reservasi Test Customer AK9AQA53/ });

    fireEvent.click(screen.getByRole("tab", { name: "Kalender" }));
    expect(await screen.findByText("Kalender reservasi")).toBeInTheDocument();
    await waitFor(() => expect(serviceMock.getAkashaSmartBookingCalendar).toHaveBeenCalledWith(expect.objectContaining({
      usahaId: "usaha-a",
      selectedDate: "2026-11-16",
    })));
    expect(screen.queryByRole("link", { name: /Buka reservasi Test Customer AK9AQA53/ })).not.toBeInTheDocument();
  });
});
