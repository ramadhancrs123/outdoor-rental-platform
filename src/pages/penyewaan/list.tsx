import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownUp,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock3,
  HandCoins,
  Play,
  Plus,
  RefreshCw,
  Search,
  Store,
  UserRound,
} from "lucide-react";
import { Link } from "react-router";
import { useEffect, useMemo, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { RentalPolicyDialog } from "@/components/penyewaan/rental-policy-dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DEFAULT_RENTAL_LIST_FILTERS,
  getPenyewaanContext,
  getRentalOverviewCounts,
  listRentals,
  type RentalListFilters,
  type RentalListItem,
} from "@/features/penyewaan";
import { deriveRentalTiming } from "@/features/penyewaan/timing";
import { formatRentalMoney } from "@/features/penyewaan";
import { paths } from "@/routes/paths";

type RentalDisplayStatus = {
  label: string;
  tone: "active" | "warning" | "danger" | "success" | "muted" | "neutral";
  icon: typeof Play;
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Penyewaan gagal dimuat.";
}

function rentalDisplayStatus(item: RentalListItem, now: Date): RentalDisplayStatus {
  if (item.status === "completed") return { label: "Selesai", tone: "success", icon: CheckCircle2 };
  if (item.status === "cancelled") return { label: "Dibatalkan", tone: "muted", icon: CheckCircle2 };
  if (item.status === "draft") return { label: "Draf", tone: "neutral", icon: Clock3 };
  if (item.status === "confirmed") return { label: "Dikonfirmasi", tone: "neutral", icon: CheckCircle2 };
  if (item.status === "ready_for_pickup") return { label: "Siap Diambil", tone: "neutral", icon: CalendarClock };

  if (item.status === "active" || item.status === "return_in_progress") {
    const timing = deriveRentalTiming(
      item.jadwal_kembali,
      item.tolerance_deadline,
      item.actual_return_completed_at,
      now,
    );
    if (timing.state === "tolerance_expired" || (timing.state === "due" && timing.overdueMs > 0)) {
      return { label: "Lewat Batas", tone: "danger", icon: AlertTriangle };
    }
    if (timing.state === "in_tolerance" && timing.overdueMs > 0) {
      return { label: "Terlambat", tone: "warning", icon: Clock3 };
    }
    if (item.status === "return_in_progress") {
      return { label: "Pengembalian", tone: "neutral", icon: Clock3 };
    }
    return { label: "Aktif", tone: "active", icon: Play };
  }

  return { label: item.status.replace(/_/g, " "), tone: "neutral", icon: Clock3 };
}

function statusToneClasses(tone: RentalDisplayStatus["tone"]) {
  switch (tone) {
    case "active":
      return "border-emerald-200 bg-emerald-100 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/45 dark:text-emerald-200";
    case "warning":
      return "border-amber-200 bg-amber-100 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/45 dark:text-amber-200";
    case "danger":
      return "border-rose-200 bg-rose-100 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/45 dark:text-rose-200";
    case "success":
      return "border-border/70 bg-muted/70 text-muted-foreground";
    case "muted":
      return "border-border/70 bg-muted/55 text-muted-foreground";
    default:
      return "border-primary/15 bg-primary/[0.06] text-foreground";
  }
}

function rentalCardToneClasses(tone: RentalDisplayStatus["tone"]) {
  if (tone === "warning") return "border-amber-200/90 bg-amber-50/65 dark:border-amber-900/60 dark:bg-amber-950/20";
  if (tone === "danger") return "border-rose-200/90 bg-rose-50/65 dark:border-rose-900/60 dark:bg-rose-950/20";
  return "border-border/70 bg-card";
}

function rentalDateParts(value: string, timeZone: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { day: value, month: "", year: "" };
  const parts = new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  }).formatToParts(date);
  return {
    day: parts.find((part) => part.type === "day")?.value ?? "",
    month: parts.find((part) => part.type === "month")?.value ?? "",
    year: parts.find((part) => part.type === "year")?.value ?? "",
  };
}

function formatRentalDateRange(startAt: string, endAt: string, timeZone: string) {
  const start = rentalDateParts(startAt, timeZone);
  const end = rentalDateParts(endAt, timeZone);
  const currentYear = new Date().getFullYear().toString();
  const yearSuffix = end.year !== currentYear ? " " + end.year : "";

  if (start.month === end.month && start.year === end.year) {
    return `${start.day}–${end.day} ${end.month}${yearSuffix}`;
  }
  const startYear = start.year !== currentYear ? " " + start.year : "";
  return `${start.day} ${start.month}${startYear} – ${end.day} ${end.month}${yearSuffix}`;
}

function RentalStatus({ status }: { status: RentalDisplayStatus }) {
  const Icon = status.icon;
  return (
    <span className={"inline-flex max-w-full shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-semibold leading-none " + statusToneClasses(status.tone)}>
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{status.label}</span>
    </span>
  );
}

function RentalListCard({
  item,
  timeZone,
  now,
}: {
  item: RentalListItem;
  timeZone: string;
  now: Date;
}) {
  const status = rentalDisplayStatus(item, now);
  const renterName = item.penyewa_nama ?? "Penyewa tidak ditemukan";

  return (
    <Link
      to={paths.penyewaan + "/" + item.penyewaan_id}
      aria-label={`Buka detail penyewaan ${item.nomor_penyewaan}, ${renterName}`}
      className="block rounded-[20px] outline-none transition-[transform,border-color,box-shadow] duration-150 hover:-translate-y-px hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:translate-y-0"
    >
      <Card className={"gap-0 overflow-hidden rounded-[20px] border py-1.5 shadow-none " + rentalCardToneClasses(status.tone)}>
        <CardContent className="p-2.5 sm:px-4 sm:py-2.5">
          <div className="grid grid-cols-[42px_minmax(0,1fr)_1px_104px] items-center gap-2.5 sm:grid-cols-[46px_minmax(0,1fr)_1px_150px] sm:gap-3">
            <div className="grid size-[42px] shrink-0 place-items-center rounded-full bg-primary/[0.08] text-primary sm:size-[46px]">
              <UserRound className="size-5 sm:size-[22px]" aria-hidden="true" />
            </div>

            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <p className="min-w-0 max-w-full truncate text-[14px] font-bold leading-5 text-foreground sm:text-[15px]">
                  {renterName}
                </p>
                <RentalStatus status={status} />
              </div>
              <p className="mt-0.5 truncate text-[11px] font-medium tracking-[0.01em] text-muted-foreground sm:text-xs">
                {item.nomor_penyewaan}
              </p>
            </div>

            <div className="h-12 w-px bg-border/80" aria-hidden="true" />

            <div className="min-w-0">
              <p className="flex min-w-0 items-center gap-1.5 text-[11px] leading-4 text-muted-foreground sm:text-xs">
                <CalendarDays className="size-3.5 shrink-0 text-foreground" aria-hidden="true" />
                <span className="truncate">{formatRentalDateRange(item.jadwal_mulai, item.jadwal_kembali, timeZone)}</span>
              </p>
              <p className="mt-1 truncate text-[14px] font-bold leading-5 tracking-tight text-primary sm:text-[15px]">
                {formatRentalMoney(item.total_amount, item.currency_code)}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

export function RentalList() {
  const [filters, setFilters] = useState<RentalListFilters>(DEFAULT_RENTAL_LIST_FILTERS);
  const [searchInput, setSearchInput] = useState(DEFAULT_RENTAL_LIST_FILTERS.search);
  const [dateFilterOpen, setDateFilterOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const context = useQuery({
    queryKey: ["penyewaan", "context"],
    queryFn: getPenyewaanContext,
    staleTime: 60_000,
  });

  const query = useQuery({
    queryKey: ["penyewaan", "list", context.data?.usahaId, context.data?.timezone, filters],
    queryFn: () => listRentals(context.data!.usahaId, filters, context.data!.timezone),
    enabled: Boolean(context.data?.usahaId),
  });

  const overview = useQuery({
    queryKey: ["penyewaan", "overview", context.data?.usahaId],
    queryFn: () => getRentalOverviewCounts(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId),
    staleTime: 30_000,
  });

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setFilters((current) => current.search === searchInput
        ? current
        : { ...current, search: searchInput, page: 1 });
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [searchInput]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const totalPages = useMemo(
    () => Math.max(1, Math.ceil((query.data?.total ?? 0) / filters.pageSize)),
    [filters.pageSize, query.data?.total],
  );

  const hasActiveFilters = Boolean(
    searchInput.trim() || filters.dateFrom || filters.dateTo || filters.status !== "all",
  );

  const resetFilters = () => {
    setSearchInput("");
    setFilters((current) => ({
      ...current,
      search: "",
      status: "all",
      dateFrom: "",
      dateTo: "",
      page: 1,
      sort: "latest",
    }));
    setDateFilterOpen(false);
  };

  const setStatusTab = (status: "all" | "active_group" | "completed") => {
    setFilters((current) => ({ ...current, status, page: 1 }));
  };

  if (context.isPending) {
    return (
      <div className="mx-auto grid w-full max-w-7xl gap-3 pb-10">
        {Array.from({ length: 6 }).map((_, index) => <Skeleton key={index} className="h-24 rounded-2xl" />)}
      </div>
    );
  }

  if (context.error) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Penyewaan belum dapat dibuka</AlertTitle>
        <AlertDescription>{errorMessage(context.error)}</AlertDescription>
      </Alert>
    );
  }

  const timezone = context.data.timezone || "Asia/Jakarta";
  const tabItems = [
    { value: "all", label: "Semua", count: overview.data?.total },
    { value: "active_group", label: "Aktif", count: overview.data?.active },
    { value: "completed", label: "Selesai", count: overview.data?.completed },
  ] as const;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-3.5 pb-24 sm:space-y-4 lg:pb-10">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h1 className="text-[23px] font-bold leading-tight tracking-tight sm:text-[26px]">Penyewaan</h1>
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="inline-flex h-9 max-w-[190px] items-center gap-1.5 rounded-full border border-border/70 bg-card px-3 text-xs font-medium">
            <Store className="size-3.5 shrink-0 text-primary" />
            <span className="truncate">{context.data.usahaNama}</span>
          </span>
          <RentalPolicyDialog
            usahaId={context.data.usahaId}
            currentToleranceHours={context.data.defaultToleranceHours}
            currentLateFeeEnabled={context.data.lateFeeEnabled}
            currentLateFeePerHour={context.data.lateFeePerHour}
            onSaved={() => void context.refetch()}
            compact
          />
        </div>
      </header>

      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <Button asChild className="h-10 min-w-0 rounded-xl px-3.5 text-xs font-semibold sm:h-11 sm:text-sm">
          <Link to={paths.penyewaanWalkIn}>
            <Plus className="size-4" />
            Penyewaan Langsung
          </Link>
        </Button>
        <Button asChild variant="outline" className="h-10 shrink-0 rounded-xl px-3 text-xs sm:h-11 sm:px-3.5 sm:text-sm">
          <Link to={paths.laporan + "?modul=penyewaan"}>
            <CalendarClock className="size-4" />
            Laporan
          </Link>
        </Button>
      </div>

      <section role="group" aria-label="Ringkasan penyewaan" className="grid grid-cols-2 gap-2 min-[380px]:grid-cols-4">
        {([
          { label: "Total", value: overview.data?.total, icon: CalendarDays, tone: "text-primary" },
          { label: "Aktif", value: overview.data?.active, icon: Play, tone: "text-emerald-600 dark:text-emerald-400" },
          { label: "Selesai", value: overview.data?.completed, icon: CheckCircle2, tone: "text-emerald-700 dark:text-emerald-400" },
          { label: "Denda", value: overview.data?.fines, icon: HandCoins, tone: "text-amber-600 dark:text-amber-400" },
        ] as const).map(({ label, value, icon: Icon, tone }) => (
          <div key={label} className="min-w-0 rounded-[18px] border border-border/70 bg-card px-2.5 py-2.5 shadow-[0_1px_3px_rgba(0,0,0,0.025)] sm:px-3.5 sm:py-3">
            <div className="flex min-w-0 items-center gap-1.5">
              <Icon className={"size-4 shrink-0 " + tone} aria-hidden="true" />
              <p className="truncate text-[10px] font-medium text-muted-foreground sm:text-xs">{label}</p>
            </div>
            <p className="mt-1.5 truncate text-[19px] font-bold leading-5 tracking-tight tabular-nums sm:text-[22px]">
              {overview.isPending || overview.isError ? "—" : value ?? "—"}
            </p>
          </div>
        ))}
      </section>

      <section className="space-y-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <label className="sr-only" htmlFor="rental-search">Cari nama penyewa, nomor, atau unit</label>
          <Input
            id="rental-search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Cari nama, nomor, atau unit..."
            className="h-11 rounded-full border-border/80 bg-card pl-10 pr-3 text-sm shadow-none"
            autoComplete="off"
          />
        </div>

        <div role="tablist" aria-label="Filter status penyewaan" className="grid grid-cols-3 gap-1 rounded-full bg-muted/55 p-1">
          {tabItems.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={filters.status === tab.value}
              onClick={() => setStatusTab(tab.value)}
              className={[
                "flex h-9 min-w-0 items-center justify-center gap-1 rounded-full px-2 text-[11px] font-semibold transition-colors sm:h-10 sm:text-xs",
                filters.status === tab.value
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-background/75 hover:text-foreground",
              ].join(" ")}
            >
              <span className="truncate">{tab.label}</span>
              <span className={filters.status === tab.value ? "text-primary-foreground/80" : "text-muted-foreground"}>
                {tab.count == null ? "" : `(${tab.count})`}
              </span>
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            className={[
              "h-9 rounded-full px-3 text-xs",
              filters.dateFrom || filters.dateTo ? "border-primary/50 bg-primary/[0.04] text-primary" : "bg-card",
            ].join(" ")}
            aria-label="Filter Tanggal"
            onClick={() => setDateFilterOpen(true)}
          >
            <CalendarDays className="size-3.5" />
            Tanggal
            <span className="text-muted-foreground">⌄</span>
          </Button>

          <Select
            value={filters.sort}
            onValueChange={(value) => setFilters((current) => ({ ...current, sort: value as RentalListFilters["sort"], page: 1 }))}
          >
            <SelectTrigger aria-label="Urutan penyewaan" className="h-9 w-auto min-w-[132px] rounded-full border-border/70 bg-card px-3 text-xs">
              <ArrowDownUp className="size-3.5 shrink-0" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="latest">Terbaru</SelectItem>
              <SelectItem value="schedule_asc">Jadwal Terdekat</SelectItem>
              <SelectItem value="schedule_desc">Jadwal Terjauh</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {hasActiveFilters ? (
          <div className="flex justify-end">
            <Button type="button" variant="ghost" className="h-7 rounded-full px-2.5 text-[11px] text-primary" onClick={resetFilters}>
              Reset filter
            </Button>
          </div>
        ) : null}
      </section>

      <Sheet open={dateFilterOpen} onOpenChange={setDateFilterOpen}>
        <SheetContent side="bottom" className="max-h-[86vh] rounded-t-3xl p-0">
          <SheetHeader className="border-b px-4 py-4 text-left">
            <SheetTitle>Rentang Tanggal Mulai</SheetTitle>
            <SheetDescription>Temukan penyewaan berdasarkan tanggal mulai sewa.</SheetDescription>
          </SheetHeader>
          <div className="grid grid-cols-2 gap-3 p-4">
            <label className="grid min-w-0 gap-1.5 text-sm">
              <span className="font-medium">Dari</span>
              <Input
                type="date"
                value={filters.dateFrom}
                onChange={(event) => setFilters((current) => ({ ...current, dateFrom: event.target.value, page: 1 }))}
                className="h-10 min-w-0 rounded-xl px-2"
              />
            </label>
            <label className="grid min-w-0 gap-1.5 text-sm">
              <span className="font-medium">Sampai</span>
              <Input
                type="date"
                value={filters.dateTo}
                onChange={(event) => setFilters((current) => ({ ...current, dateTo: event.target.value, page: 1 }))}
                className="h-10 min-w-0 rounded-xl px-2"
              />
            </label>
          </div>
          <div className="flex gap-2 px-4 pb-4">
            <Button
              type="button"
              variant="outline"
              className="h-10 flex-1 rounded-xl"
              onClick={() => setFilters((current) => ({ ...current, dateFrom: "", dateTo: "", page: 1 }))}
            >
              Reset Tanggal
            </Button>
            <Button type="button" className="h-10 flex-1 rounded-xl" onClick={() => setDateFilterOpen(false)}>
              Selesai
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {query.isPending ? (
        <div className="grid gap-2.5">
          {Array.from({ length: 6 }).map((_, index) => <Skeleton key={index} className="h-[82px] rounded-[20px]" />)}
        </div>
      ) : query.error ? (
        <Alert variant="destructive">
          <AlertTitle>Data penyewaan gagal dimuat</AlertTitle>
          <AlertDescription className="gap-3">
            <p>{errorMessage(query.error)}</p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              <RefreshCw />
              Coba lagi
            </Button>
          </AlertDescription>
        </Alert>
      ) : query.data.rentals.length === 0 ? (
        <Card className="rounded-[20px] border-dashed shadow-none">
          <CardContent className="flex min-h-44 flex-col items-center justify-center gap-2 px-4 text-center">
            <CalendarClock className="size-7 text-muted-foreground" />
            <p className="font-semibold">{hasActiveFilters ? "Tidak ada hasil penyewaan" : "Belum ada penyewaan"}</p>
            <p className="text-sm text-muted-foreground">
              {hasActiveFilters ? "Coba ubah pencarian atau filter tanggal." : "Mulai catat penyewaan pertama."}
            </p>
            {hasActiveFilters ? (
              <Button type="button" variant="outline" size="sm" className="mt-1 rounded-lg" onClick={resetFilters}>
                Reset Pencarian
              </Button>
            ) : (
              <Button asChild size="sm" className="mt-1 rounded-lg">
                <Link to={paths.penyewaanWalkIn}>Penyewaan Langsung</Link>
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <section aria-label="Daftar penyewaan" className="grid gap-2.5">
          {query.data.rentals.map((item) => (
            <RentalListCard key={item.penyewaan_id} item={item} timeZone={timezone} now={now} />
          ))}
        </section>
      )}

      {totalPages > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="whitespace-nowrap">
              Menampilkan {query.data?.rentals.length ? (filters.page - 1) * filters.pageSize + 1 : 0}–{Math.min(filters.page * filters.pageSize, query.data?.total ?? 0)} dari {query.data?.total ?? 0}
            </span>
            <Select
              value={String(filters.pageSize)}
              onValueChange={(value) => setFilters((current) => ({ ...current, pageSize: Number(value), page: 1 }))}
            >
              <SelectTrigger aria-label="Jumlah penyewaan per halaman" className="h-8 w-[86px] rounded-lg bg-card px-2 text-[11px]">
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
              className="h-9 rounded-xl px-3 text-xs"
              disabled={filters.page <= 1}
              onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}
            >
              Sebelumnya
            </Button>
            <Button
              variant="outline"
              className="h-9 rounded-xl px-3 text-xs"
              disabled={filters.page >= totalPages}
              onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}
            >
              Berikutnya
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
