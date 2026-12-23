import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  CalendarCheck2,
  CalendarClock,
  CalendarDays,
  ChevronRight,
  Clock3,
  Filter,
  Info,
  Inbox,
  Package,
  RefreshCw,
  Search,
  ShieldAlert,
  UserRound,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCurrentUsaha } from "@/app/current-usaha-context";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { SmartBookingStatusBadge } from "@/components/reservasi/reservation-ui";
import { smartBookingStatusCardClasses, smartBookingStatusPresentation } from "@/components/reservasi/smart-booking-status";
import { paths } from "@/routes/paths";
import {
  getAkashaSmartBookingCalendar,
  getAkashaSmartBookingSummary,
  listAkashaSmartBookings,
} from "@/features/akasha-smart-booking/service";
import type {
  AkashaSmartBookingListItem,
  AkashaSmartBookingStatus,
} from "@/features/akasha-smart-booking/types";
import { formatSmartBookingStayLabel } from "@/features/akasha-smart-booking/estimate";
import { ReservationCalendar } from "./reservation-calendar";
import { getReservationCalendarRange } from "./reservation-calendar-utils";

const DEFAULT_PAGE_SIZE = 10;
const STATUS_FILTERS: Array<{ value: "all" | AkashaSmartBookingStatus; label: string }> = [
  { value: "all", label: "Semua Status" },
  { value: "received", label: "Reservasi Baru" },
  { value: "reviewing", label: "Sedang Ditinjau" },
  { value: "acknowledged", label: "Sudah Ditinjau" },
  { value: "customer_action_required", label: "Menunggu Pelanggan" },
  { value: "change_requested", label: "Perubahan Diminta" },
  { value: "cancellation_pending", label: "Pembatalan Diminta" },
  { value: "ready_for_checkout", label: "Siap Diproses" },
  { value: "expired", label: "Lewat Batas" },
  { value: "cancelled", label: "Dibatalkan" },
  { value: "fulfilled", label: "Selesai" },
];

function currency(value: number, code = "IDR") {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: code,
    maximumFractionDigits: 0,
  }).format(value);
}

function compactDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return value;
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function compactDateRange(pickupDate: string | null, returnDate: string | null) {
  if (!pickupDate) return "Jadwal belum ditentukan";
  if (!returnDate) return compactDate(pickupDate);
  return compactDate(pickupDate) + " → " + compactDate(returnDate);
}

function compactStayLabel(pickupDate: string | null, returnDate: string | null) {
  const label = formatSmartBookingStayLabel(pickupDate, returnDate);
  if (!label) return null;
  const match = /^(\d+) hari(?: (\d+) malam)?$/.exec(label);
  if (!match) return label;
  return match[2] ? match[1] + "H " + match[2] + "M" : match[1] + "H";
}

function SummaryCard({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number;
  icon: LucideIcon;
  tone: "primary" | "warning" | "success" | "info";
}) {
  const iconClasses = {
    primary: "bg-primary/10 text-primary",
    warning: "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
    success: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
    info: "bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300",
  }[tone];

  return (
    <Card className="min-w-0 gap-0 rounded-[18px] border-border/70 bg-card py-0 shadow-none">
      <CardContent className="flex min-h-[62px] items-center gap-2 px-2.5 py-2 sm:min-h-[88px] sm:gap-2.5 sm:px-4 sm:py-3">
        <span className={"grid size-8 shrink-0 place-items-center rounded-full sm:size-11 " + iconClasses}>
          <Icon className="size-4 sm:size-[22px]" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="line-clamp-2 min-h-6 text-[9px] font-medium leading-3 text-muted-foreground sm:min-h-0 sm:text-xs sm:leading-4">{label}</p>
          <p className="mt-0.5 text-[18px] font-bold leading-5 tracking-tight tabular-nums sm:text-[23px] sm:leading-6">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function ReservationCard({
  item,
}: {
  item: AkashaSmartBookingListItem;
}) {
  const presentation = smartBookingStatusPresentation(item.workflow_status);
  const unitCount = item.line_summary.reduce((sum, line) => sum + Math.max(0, Number(line.quantity) || 0), 0);
  const kindCount = item.line_count ?? item.line_summary.length;
  const stayLabel = compactStayLabel(item.requested_pickup_date, item.requested_return_date);

  return (
    <Link
      to={paths.reservasi + "/" + item.smart_booking_id}
      data-testid="reservation-list-item"
      data-status={item.workflow_status}
      aria-label={"Buka reservasi " + item.customer_name + " " + item.reference_code}
      className={[
        "block rounded-[20px] border shadow-[0_1px_3px_rgba(0,0,0,0.025)] outline-none transition-[transform,box-shadow,border-color] duration-150",
        "hover:-translate-y-px hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:translate-y-0",
        smartBookingStatusCardClasses(presentation.tone),
      ].join(" ")}
    >
      <div className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-2 px-2.5 py-2 sm:grid-cols-[48px_minmax(0,1fr)_auto] sm:gap-3 sm:px-3.5 sm:py-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/[0.08] text-primary sm:size-12">
          <UserRound className="size-[18px] sm:size-[22px]" aria-hidden="true" />
        </span>

        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <p className="max-w-full truncate text-[13px] font-bold leading-4 text-foreground sm:text-[15px] sm:leading-5">
              {item.customer_name}
            </p>
            <SmartBookingStatusBadge status={item.workflow_status} />
          </div>
          <p className="truncate text-[10px] font-medium leading-4 tracking-[0.02em] text-muted-foreground sm:mt-0.5 sm:text-xs">
            {item.reference_code}
          </p>

          <div className="mt-1 flex min-w-0 items-center gap-1 text-[10px] leading-3.5 text-muted-foreground sm:mt-1.5 sm:gap-1.5 sm:text-[11px] sm:leading-4">
            <CalendarDays className="size-3 shrink-0 text-foreground/80 sm:size-3.5" aria-hidden="true" />
            <span className="truncate">{compactDateRange(item.requested_pickup_date, item.requested_return_date)}</span>
            {stayLabel ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="shrink-0 tabular-nums">{stayLabel}</span>
              </>
            ) : null}
          </div>

          <div className="mt-0.5 flex min-w-0 items-center gap-1 text-[10px] leading-3.5 text-muted-foreground sm:gap-1.5 sm:text-[11px] sm:leading-4">
            <Package className="size-3 shrink-0 text-foreground/80 sm:size-3.5" aria-hidden="true" />
            <span className="truncate">{kindCount} jenis · {unitCount} unit</span>
            {item.pending_change_count > 0 ? (
              <span className="shrink-0 rounded-full bg-rose-100 px-1.5 py-0.5 text-[9px] font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-200">
                {item.pending_change_count} perubahan
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex min-w-0 max-w-[96px] flex-col items-end justify-center gap-1.5 self-stretch text-right sm:max-w-[118px]">
          <p className="max-w-full whitespace-nowrap text-[12px] font-bold leading-5 tracking-tight text-primary sm:text-[14px]">
            {currency(item.quote_total, item.currency_code)}
          </p>
          <span className="grid size-7 place-items-center rounded-full bg-background/70 text-muted-foreground transition-colors group-hover:text-primary sm:size-8">
            <ChevronRight className="size-4" aria-hidden="true" />
          </span>
        </div>
      </div>
    </Link>
  );
}

export function AkashaSmartBookingList() {
  const { status: tenantStatus, current, error: tenantError } = useCurrentUsaha();
  const [activeView, setActiveView] = useState<"calendar" | "list">("list");
  const [calendarMonth, setCalendarMonth] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [filter, setFilter] = useState<"all" | AkashaSmartBookingStatus>("all");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [pickupFrom, setPickupFrom] = useState("");
  const [pickupUntil, setPickupUntil] = useState("");
  const [dateFilterOpen, setDateFilterOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedSearch(search.trim());
      setPage(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const summary = useQuery({
    queryKey: ["akasha-smart-booking", "summary", current?.usahaId],
    enabled: tenantStatus === "ready" && Boolean(current?.usahaId),
    queryFn: () => getAkashaSmartBookingSummary(current!.usahaId),
    staleTime: 20_000,
    refetchInterval: 60_000,
  });

  const bookings = useQuery({
    queryKey: [
      "akasha-smart-booking", "list", current?.usahaId, filter,
      appliedSearch, pickupFrom, pickupUntil, page, pageSize,
    ],
    enabled: tenantStatus === "ready" && Boolean(current?.usahaId) && activeView === "list",
    queryFn: () => listAkashaSmartBookings({
      usahaId: current!.usahaId,
      status: filter,
      pickupFrom: pickupFrom || null,
      pickupUntil: pickupUntil || null,
      search: appliedSearch,
      limit: pageSize,
      offset: page * pageSize,
    }),
    staleTime: 10_000,
    refetchInterval: 60_000,
  });

  const data = summary.data;
  useEffect(() => {
    if (data?.today_business_date && !selectedDate) {
      setSelectedDate(data.today_business_date);
      setCalendarMonth(data.today_business_date.slice(0, 7));
    }
  }, [data?.today_business_date, selectedDate]);

  const browserToday = new Date();
  const browserDate = [
    browserToday.getFullYear(),
    String(browserToday.getMonth() + 1).padStart(2, "0"),
    String(browserToday.getDate()).padStart(2, "0"),
  ].join("-");
  const effectiveMonth = calendarMonth || data?.today_business_date.slice(0, 7) || browserDate.slice(0, 7);
  const calendarRange = useMemo(
    () => getReservationCalendarRange(effectiveMonth),
    [effectiveMonth],
  );
  const calendar = useQuery({
    queryKey: [
      "akasha-smart-booking", "calendar", current?.usahaId,
      calendarRange.from, calendarRange.until, selectedDate,
    ],
    enabled: tenantStatus === "ready" && Boolean(current?.usahaId && selectedDate) && activeView === "calendar",
    queryFn: () => getAkashaSmartBookingCalendar({
      usahaId: current!.usahaId,
      dateFrom: calendarRange.from,
      dateUntil: calendarRange.until,
      selectedDate,
    }),
    staleTime: 10_000,
    refetchInterval: 60_000,
  });

  const totalPages = Math.max(1, Math.ceil((bookings.data?.total ?? 0) / pageSize));
  const hasActiveFilters = Boolean(appliedSearch || filter !== "all" || pickupFrom || pickupUntil);
  const cards: Array<{ label: string; value: number; icon: LucideIcon; tone: "primary" | "warning" | "success" | "info" }> = data ? [
    { label: "Reservasi baru", value: data.received, icon: Inbox, tone: "primary" },
    {
      label: "Perlu ditindaklanjuti",
      value: data.customer_action_required + data.change_requested + data.cancellation_pending,
      icon: ShieldAlert,
      tone: "warning",
    },
    { label: "Pengambilan hari ini", value: data.pickup_today, icon: CalendarCheck2, tone: "success" },
    { label: "Pengambilan besok", value: data.pickup_tomorrow, icon: CalendarClock, tone: "info" },
  ] : [];

  const resetFilters = () => {
    setSearch("");
    setAppliedSearch("");
    setFilter("all");
    setPickupFrom("");
    setPickupUntil("");
    setPage(0);
  };

  if (tenantStatus === "loading") {
    return (
      <div className="mx-auto w-full max-w-7xl space-y-4 pb-24">
        <Skeleton className="h-24 rounded-2xl" />
        <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-[86px] rounded-2xl" />)}
        </div>
        <Skeleton className="h-11 rounded-full" />
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    );
  }

  if (tenantStatus === "error" || !current) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Reservasi belum dapat dibuka</AlertTitle>
        <AlertDescription>{tenantError?.message ?? "Usaha aktif belum tersedia."}</AlertDescription>
      </Alert>
    );
  }

  return (
    <main className="mx-auto w-full max-w-7xl space-y-3 pb-24 sm:space-y-4" data-testid="akasha-smart-booking-list">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-primary/85 sm:text-xs">
            <CalendarDays className="size-4" aria-hidden="true" />
            Operasional
          </p>
          <h1 className="mt-0.5 text-[27px] font-bold leading-8 tracking-tight sm:text-[30px]">Reservasi</h1>
          <p className="mt-1 max-w-full truncate text-[11px] leading-4 text-muted-foreground sm:text-sm">
            Jadwal ambil, kembali, dan konfirmasi reservasi.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Perbarui reservasi"
          className="mt-0.5 size-10 shrink-0 rounded-full bg-card sm:size-11"
          onClick={() => { void summary.refetch(); void bookings.refetch(); void calendar.refetch(); }}
          disabled={summary.isFetching || bookings.isFetching || calendar.isFetching}
        >
          <RefreshCw className={"size-4.5 " + (summary.isFetching || bookings.isFetching || calendar.isFetching ? "animate-spin" : "")} />
        </Button>
      </header>

      {summary.error ? (
        <Alert variant="destructive" className="py-2.5">
          <AlertCircle className="size-4" />
          <AlertTitle className="text-xs">Ringkasan belum dapat dimuat</AlertTitle>
          <AlertDescription className="text-xs">Periksa koneksi lalu perbarui halaman.</AlertDescription>
        </Alert>
      ) : null}

      <section className="grid grid-cols-2 gap-2 sm:gap-2.5 xl:grid-cols-4" aria-label="Ringkasan reservasi">
        {cards.length > 0
          ? cards.map((item) => <SummaryCard key={item.label} {...item} />)
          : Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-[86px] rounded-[20px]" />)}
      </section>

      <div className="flex items-center gap-1 rounded-full border border-border/70 bg-muted/30 p-1" role="tablist" aria-label="Tampilan reservasi">
        <button
          type="button"
          role="tab"
          aria-selected={activeView === "list"}
          className={[
            "flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition-colors sm:h-11 sm:text-xs",
            activeView === "list" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-background/80 hover:text-foreground",
          ].join(" ")}
          onClick={() => setActiveView("list")}
        >
          <Inbox className="size-4 shrink-0" />
          <span className="truncate">Daftar Reservasi</span>
          <span className={activeView === "list" ? "text-primary-foreground/80" : "text-muted-foreground"}>
            ({data?.total ?? "—"})
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeView === "calendar"}
          className={[
            "flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition-colors sm:h-11 sm:text-xs",
            activeView === "calendar" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-background/80 hover:text-foreground",
          ].join(" ")}
          onClick={() => setActiveView("calendar")}
        >
          <CalendarDays className="size-4 shrink-0" />
          <span>Kalender</span>
        </button>
      </div>

      {activeView === "calendar" ? (
        <ReservationCalendar
          usahaId={current.usahaId}
          pendingConfirmationCount={(data?.received ?? 0) + (data?.reviewing ?? 0) + (data?.acknowledged ?? 0) + (data?.change_requested ?? 0)}
          confirmedCount={data?.ready_for_checkout ?? 0}
          month={effectiveMonth}
          selectedDate={selectedDate || data?.today_business_date || browserDate}
          data={calendar.data}
          isLoading={calendar.isLoading}
          error={calendar.error}
          todayBusinessDate={data?.today_business_date ?? ""}
          onMonthChange={(nextMonth) => {
            setCalendarMonth(nextMonth);
            setSelectedDate(nextMonth + "-01");
          }}
          onDateSelect={(date) => {
            setCalendarMonth(date.slice(0, 7));
            setSelectedDate(date);
          }}
          onRetry={() => void calendar.refetch()}
          onShowList={() => setActiveView("list")}
        />
      ) : (
        <>
          <section className="space-y-2.5" aria-label="Cari dan filter reservasi">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={search}
                onChange={(event) => { setSearch(event.target.value); setPage(0); }}
                placeholder="Cari nama, nomor WA, atau barang..."
                className="h-11 rounded-full border-border/80 bg-card pl-10 pr-3 text-sm shadow-none"
                aria-label="Cari reservasi"
                autoComplete="off"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Select
                value={filter}
                onValueChange={(value) => { setFilter(value as typeof filter); setPage(0); }}
              >
                <SelectTrigger
                  aria-label="Filter status reservasi"
                  className="h-10 min-w-0 w-full rounded-full border-border/80 bg-card px-3 text-xs shadow-none sm:h-11 sm:text-sm"
                >
                  <Filter className="size-4 shrink-0" />
                  <SelectValue placeholder="Semua Status" />
                </SelectTrigger>
                <SelectContent align="start">
                  {STATUS_FILTERS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Button
                type="button"
                variant="outline"
                aria-label="Filter tanggal pengambilan"
                className={[
                  "h-10 min-w-0 justify-center rounded-full border-border/80 bg-card px-3 text-xs shadow-none sm:h-11 sm:text-sm",
                  pickupFrom || pickupUntil ? "border-primary/45 bg-primary/[0.04] text-primary" : "",
                ].join(" ")}
                onClick={() => setDateFilterOpen(true)}
              >
                <CalendarDays className="size-4 shrink-0" />
                <span className="truncate">{pickupFrom || pickupUntil ? "Tanggal dipilih" : "Tanggal"}</span>
                <span className="text-muted-foreground" aria-hidden="true">⌄</span>
              </Button>
            </div>

            {hasActiveFilters ? (
              <div className="flex justify-end">
                <Button type="button" variant="ghost" size="sm" className="h-7 rounded-full px-2.5 text-[11px] text-primary" onClick={resetFilters}>
                  Reset filter
                </Button>
              </div>
            ) : null}
          </section>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="min-w-0">
              <h2 className="text-sm font-bold">Daftar Reservasi</h2>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {bookings.data ? bookings.data.total + " reservasi ditemukan" : "Memuat daftar reservasi"}
              </p>
            </div>
            {bookings.isFetching && bookings.data ? <Clock3 className="size-4 animate-pulse text-muted-foreground" aria-label="Memperbarui daftar" /> : null}
          </div>

          <div className="space-y-2.5" data-testid="reservation-list-panel">
            {bookings.error ? (
              <Alert variant="destructive">
                <AlertTitle>Daftar reservasi belum dapat dimuat</AlertTitle>
                <AlertDescription className="flex flex-col gap-2 text-xs">
                  <p>Periksa koneksi lalu coba kembali.</p>
                  <Button variant="outline" size="sm" className="h-8 w-fit rounded-lg text-xs" onClick={() => void bookings.refetch()}>
                    <RefreshCw className="size-3.5" /> Coba lagi
                  </Button>
                </AlertDescription>
              </Alert>
            ) : bookings.isLoading ? (
              <div className="grid gap-2.5" data-testid="reservation-list-loading">
                {Array.from({ length: 5 }).map((_, index) => <Skeleton key={index} className="h-[102px] rounded-[20px]" />)}
              </div>
            ) : !bookings.data?.items.length ? (
              <Card className="rounded-[20px] border-dashed shadow-none">
                <CardContent className="flex min-h-48 flex-col items-center justify-center gap-2 px-4 py-8 text-center">
                  <span className="grid size-11 place-items-center rounded-full bg-primary/[0.07] text-primary">
                    <Inbox className="size-5" />
                  </span>
                  <h3 className="text-sm font-semibold">Belum ada reservasi pada filter ini</h3>
                  <p className="max-w-sm text-xs leading-5 text-muted-foreground">
                    Reservasi baru muncul setelah pelanggan mengirim permintaan atau admin mencatatnya dari halaman Permintaan.
                  </p>
                  {hasActiveFilters ? (
                    <Button type="button" variant="outline" size="sm" className="mt-1 h-8 rounded-lg text-xs" onClick={resetFilters}>
                      Reset filter
                    </Button>
                  ) : null}
                </CardContent>
              </Card>
            ) : (
              <section className="grid gap-2.5" aria-label="Daftar reservasi">
                {bookings.data.items.map((item) => <ReservationCard key={item.smart_booking_id} item={item} />)}
              </section>
            )}
          </div>

          {bookings.data && bookings.data.total > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-muted-foreground sm:text-xs">
                <span>Menampilkan {page * pageSize + 1}–{Math.min((page + 1) * pageSize, bookings.data.total)} dari {bookings.data.total}</span>
                <Select
                  value={String(pageSize)}
                  onValueChange={(value) => { setPageSize(Number(value)); setPage(0); }}
                >
                  <SelectTrigger aria-label="Jumlah reservasi per halaman" className="h-8 w-[86px] rounded-lg bg-card px-2 text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="start">
                    <SelectItem value="10">10 / halaman</SelectItem>
                    <SelectItem value="20">20 / halaman</SelectItem>
                    <SelectItem value="50">50 / halaman</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex shrink-0 gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-xl px-3 text-[11px] sm:text-xs"
                  disabled={page === 0 || bookings.isFetching}
                  onClick={() => setPage((value) => Math.max(0, value - 1))}
                >
                  Sebelumnya
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-xl px-3 text-[11px] sm:text-xs"
                  disabled={page + 1 >= totalPages || bookings.isFetching}
                  onClick={() => setPage((value) => Math.min(totalPages - 1, value + 1))}
                >
                  Berikutnya
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex items-start gap-2 rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5 text-[10px] leading-4 text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <p>Stok belum dikunci saat reservasi. Ketersediaan diperiksa kembali ketika transaksi diproses.</p>
          </div>
        </>
      )}

      <Sheet open={dateFilterOpen} onOpenChange={setDateFilterOpen}>
        <SheetContent side="bottom" className="max-h-[86vh] rounded-t-3xl p-0">
          <SheetHeader className="border-b px-4 py-4 text-left">
            <SheetTitle>Filter tanggal pengambilan</SheetTitle>
            <SheetDescription>Batasi daftar berdasarkan tanggal pelanggan mengambil barang.</SheetDescription>
          </SheetHeader>
          <div className="grid grid-cols-2 gap-3 p-4">
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              <span>Dari</span>
              <Input
                type="date"
                aria-label="Dari tanggal"
                value={pickupFrom}
                onChange={(event) => { setPickupFrom(event.target.value); setPage(0); }}
                className="h-10 min-w-0 rounded-xl px-2"
              />
            </label>
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              <span>Sampai</span>
              <Input
                type="date"
                aria-label="Sampai tanggal"
                value={pickupUntil}
                onChange={(event) => { setPickupUntil(event.target.value); setPage(0); }}
                className="h-10 min-w-0 rounded-xl px-2"
              />
            </label>
          </div>
          <div className="flex gap-2 px-4 pb-4">
            <Button
              type="button"
              variant="outline"
              className="h-10 flex-1 rounded-xl"
              onClick={() => { setPickupFrom(""); setPickupUntil(""); setPage(0); }}
            >
              Reset tanggal
            </Button>
            <Button type="button" className="h-10 flex-1 rounded-xl" onClick={() => setDateFilterOpen(false)}>
              Terapkan
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </main>
  );
}
