import { useQuery } from "@tanstack/react-query";
import {
  CalendarClock,
  CalendarDays,
  ChevronDown,
  Package,
  Plus,
  RefreshCw,
  Search,
  Store,
  UserRound,
  WalletCards,
} from "lucide-react";
import { Link } from "react-router";
import { useEffect, useMemo, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { RentalPolicyDialog } from "@/components/penyewaan/rental-policy-dialog";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { RentalTimingSummary } from "@/components/penyewaan/rental-timing";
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
  type RentalListLineSummary,
} from "@/features/penyewaan";
import { formatRentalDateTime, formatRentalMoney, semanticRentalLabel, rentalStatusVariant } from "@/features/penyewaan";
import { paths } from "@/routes/paths";

const RENTAL_STATUS_OPTIONS = [
  ["all", "Semua status"],
  ["draft", "Draf"],
  ["confirmed", "Dikonfirmasi"],
  ["ready_for_pickup", "Siap Diambil"],
  ["active", "Aktif"],
  ["return_in_progress", "Pengembalian Sedang Diproses"],
  ["completed", "Selesai"],
  ["cancelled", "Dibatalkan"],
] as const;

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Penyewaan gagal dimuat.";
}

function lineKindLabel(kind: "barang" | "varian" | "paket") {
  if (kind === "paket") return "Paket";
  if (kind === "varian") return "Varian";
  return "Barang";
}

function RentalLineSummary({ line }: { line: RentalListLineSummary }) {
  const isPackage = line.kind === "paket";

  return (
    <div className="rounded-xl border border-border/70 bg-background/80 px-3 py-3">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-muted/70 text-primary">
          {isPackage ? <Package className="size-4" /> : <WalletCards className="size-4 text-muted-foreground" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="rounded-full px-2 py-0.5 text-[11px]">
              {lineKindLabel(line.kind)}
            </Badge>
            <p className="min-w-0 truncate text-sm font-semibold leading-5">{line.label}</p>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Jumlah {line.quantity}</p>

          {isPackage && line.component_count > 0 ? (
            <div className="mt-2.5 border-t pt-2.5">
              <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                Komponen paket · {line.component_count}
              </p>
              <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                {line.components.map((component) => (
                  <div
                    key={`${line.detail_penyewaan_id}-${component.label}`}
                    className="flex items-center justify-between gap-3 rounded-lg bg-muted/35 px-2.5 py-2 text-xs"
                  >
                    <span className="min-w-0 truncate">{component.label}</span>
                    <span className="shrink-0 text-muted-foreground">× {component.quantity}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function RentalList() {
  const [filters, setFilters] = useState<RentalListFilters>(DEFAULT_RENTAL_LIST_FILTERS);
  const [searchInput, setSearchInput] = useState(DEFAULT_RENTAL_LIST_FILTERS.search);
  const [dateFilterOpen, setDateFilterOpen] = useState(false);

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

  const totalPages = useMemo(
    () => Math.max(1, Math.ceil((query.data?.total ?? 0) / filters.pageSize)),
    [filters.pageSize, query.data?.total],
  );

  const hasActiveFilters = Boolean(
    searchInput.trim() || filters.status !== "all" || filters.dateFrom || filters.dateTo || filters.renterSearch,
  );

  const resetFilters = () => {
    setSearchInput("");
    setFilters((current) => ({
      ...current,
      search: "",
      status: "all",
      dateFrom: "",
      dateTo: "",
      renterSearch: "",
      page: 1,
    }));
    setDateFilterOpen(false);
  };

  if (context.isPending) {
    return (
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-40 rounded-2xl" />
        ))}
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

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 pb-24 sm:space-y-5 lg:pb-10">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h1 className="text-[23px] font-bold leading-tight tracking-tight sm:text-[26px]">Penyewaan</h1>
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="inline-flex h-8 max-w-[190px] items-center gap-1.5 rounded-full border bg-background px-2.5 text-xs font-medium">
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

      <div className="flex items-center gap-2">
        <Button asChild className="h-10 min-w-0 flex-1 rounded-xl sm:flex-none">
          <Link to={paths.penyewaanWalkIn}>
            <Plus className="size-4" />
            Penyewaan Langsung
          </Link>
        </Button>
        <Button asChild variant="outline" className="h-10 shrink-0 rounded-xl px-3 sm:px-3.5">
          <Link to={paths.laporan + "?modul=penyewaan"}>
            <CalendarClock className="size-4" />
            <span className="sm:hidden">Laporan</span>
            <span className="hidden sm:inline">Laporan Penyewaan</span>
          </Link>
        </Button>
      </div>

      <div role="group" aria-label="Ringkasan penyewaan" className="grid grid-cols-4 gap-2">
        {([
          ["Total", overview.data?.total],
          ["Aktif", overview.data?.active],
          ["Selesai", overview.data?.completed],
          ["Denda", overview.data?.fines],
        ] as const).map(([label, value]) => (
          <div key={label} className="min-w-0 rounded-xl border border-border/70 bg-card px-2.5 py-2 sm:px-3">
            <p className="truncate text-[10px] font-medium text-muted-foreground sm:text-xs">{label}</p>
            <p className="mt-0.5 truncate text-lg font-semibold leading-5 tabular-nums sm:text-xl">
              {overview.isPending || overview.isError ? "—" : value ?? "—"}
            </p>
          </div>
        ))}
      </div>

      <Card className="overflow-hidden rounded-2xl border-border/70 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
        <CardContent className="space-y-2.5 p-3 sm:p-3.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <label className="sr-only" htmlFor="rental-search">
              Cari nomor penyewaan, penyewa, atau unit
            </label>
            <Input
              id="rental-search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Cari nama, nomor, atau unit..."
              className="h-10 rounded-xl bg-background pl-10 pr-3"
              autoComplete="off"
            />
          </div>

          <div role="group" aria-label="Filter penyewaan" className="flex items-center gap-2">
            <Select
              value={filters.status}
              onValueChange={(value) => setFilters((current) => ({ ...current, status: value, page: 1 }))}
            >
              <SelectTrigger
                aria-label="Status penyewaan"
                className="h-9 min-w-0 flex-1 rounded-full bg-background px-3 text-xs [&>span]:truncate"
              >
                <WalletCards className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue placeholder="Semua status" />
              </SelectTrigger>
              <SelectContent>
                {RENTAL_STATUS_OPTIONS.map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Button
              type="button"
              variant="outline"
              className={[
                "h-9 shrink-0 rounded-full px-3 text-xs",
                filters.dateFrom || filters.dateTo ? "border-primary/50 bg-primary/[0.04] text-primary" : "",
              ].join(" ")}
              aria-label="Filter Tanggal Mulai"
              onClick={() => setDateFilterOpen(true)}
            >
              <CalendarDays className="size-3.5" />
              <span className="sm:hidden">Tgl. Mulai</span>
              <span className="hidden sm:inline">Tanggal Mulai</span>
            </Button>

            {hasActiveFilters ? (
              <Button type="button" variant="ghost" className="h-9 shrink-0 rounded-full px-2.5 text-xs text-primary" onClick={resetFilters}>
                Reset
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Sheet open={dateFilterOpen} onOpenChange={setDateFilterOpen}>
        <SheetContent side="bottom" className="max-h-[86vh] rounded-t-3xl p-0">
          <SheetHeader className="border-b px-4 py-4 text-left">
            <SheetTitle>Rentang Tanggal Mulai</SheetTitle>
            <SheetDescription>Penyewaan disaring berdasarkan jadwal mulai.</SheetDescription>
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
        <div className="grid gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-44 rounded-2xl" />
          ))}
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
        <Card className="rounded-2xl">
          <CardContent className="flex min-h-44 flex-col items-center justify-center gap-2 px-4 text-center">
            <CalendarClock className="size-7 text-muted-foreground" />
            <p className="font-semibold">{hasActiveFilters ? "Tidak ada hasil penyewaan" : "Belum ada penyewaan"}</p>
            <p className="text-sm text-muted-foreground">
              {hasActiveFilters ? "Coba ubah pencarian atau filter." : "Mulai catat penyewaan pertama."}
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
        <Accordion
          type="single"
          collapsible
          className="grid gap-3"
          onValueChange={(value) => {
            if (!value || window.innerWidth >= 768) return;
            requestAnimationFrame(() => {
              const element = document.getElementById(`rental-${value}`);
              if (element) element.scrollIntoView({ block: "start" });
            });
          }}
        >
          {query.data.rentals.map((item) => {
            const canComplete = item.status === "active" || item.status === "return_in_progress";
            return (
              <AccordionItem
                id={`rental-${item.penyewaan_id}`}
                key={item.penyewaan_id}
                value={item.penyewaan_id}
                className="overflow-hidden rounded-2xl border border-border/75 bg-card shadow-[0_1px_3px_rgba(0,0,0,0.04)]"
              >
                <AccordionTrigger className="[&>svg:last-child]:hidden px-3 py-3 no-underline hover:no-underline sm:px-4 sm:py-3">
                  <div className="min-w-0 flex-1">
                    <div className="grid grid-cols-[36px_minmax(0,1fr)_32px] items-center gap-2.5">
                      <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/[0.07] text-primary">
                        <UserRound className="size-4" />
                      </div>
                      <div className="min-w-0 text-left">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                          <h2 className="truncate text-[14px] font-semibold leading-5 sm:text-[15px]">
                            {item.penyewa_nama ?? "Penyewa tidak ditemukan"}
                          </h2>
                          <Badge
                            variant={rentalStatusVariant()}
                            className="shrink-0 rounded-full bg-primary/[0.08] px-2 py-0.5 text-[10px] font-medium text-primary"
                          >
                            {semanticRentalLabel(item.status)}
                          </Badge>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{item.nomor_penyewaan}</p>
                      </div>
                      <span className="grid size-8 place-items-center rounded-full bg-muted/70 text-foreground/80">
                        <ChevronDown className="size-4" />
                      </span>
                    </div>

                    <div className="mt-2.5 grid grid-cols-2 gap-2 lg:grid-cols-3">
                      <div className="col-span-2 min-w-0 rounded-xl border border-border/60 bg-background/65 px-3 py-2 lg:col-span-1">
                        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <CalendarDays className="size-3.5 shrink-0" />
                          <span>Jadwal</span>
                        </div>
                        <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1 text-[12px] font-semibold leading-4 sm:text-[13px]">
                          <span>{formatRentalDateTime(item.jadwal_mulai)}</span>
                          <span className="text-muted-foreground">→</span>
                          <span>{formatRentalDateTime(item.jadwal_kembali)}</span>
                        </p>
                      </div>

                      <div className="min-w-0 rounded-xl border border-border/60 bg-background/65 px-3 py-2">
                        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <WalletCards className="size-3.5 shrink-0" />
                          <span>Total</span>
                        </div>
                        <p className="mt-1 truncate text-[13px] font-semibold leading-4 tabular-nums">
                          {formatRentalMoney(item.total_amount, item.currency_code)}
                        </p>
                      </div>

                      <div className="min-w-0 rounded-xl border border-border/60 bg-background/65 px-3 py-2">
                        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <Package className="size-3.5 shrink-0" />
                          <span>Isi sewa</span>
                        </div>
                        <p className="mt-1 truncate text-[13px] font-semibold leading-4">
                          {item.lines.length} jenis
                          <span className="ml-1 font-normal text-[11px] text-muted-foreground">· {item.assignment_count} unit</span>
                        </p>
                      </div>
                    </div>
                  </div>
                </AccordionTrigger>

                <AccordionContent className="px-4 pb-4 sm:px-5 sm:pb-5">
                  <div className="space-y-4 border-t border-border/60 pt-4">
                    {canComplete ? (
                      <RentalTimingSummary
                        scheduleAt={item.jadwal_kembali}
                        toleranceDeadline={item.tolerance_deadline}
                        actualReturnAt={item.actual_return_completed_at}
                        lateFeeEnabled={context.data.lateFeeEnabled}
                        lateFeePerHour={context.data.lateFeePerHour}
                        compact
                        refreshMs={30_000}
                      />
                    ) : null}

                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="font-semibold">Barang & paket yang disewa</p>
                        </div>
                        <Badge variant="outline" className="shrink-0 rounded-full">
                          {item.lines.length} jenis
                        </Badge>
                      </div>

                      {item.lines.length ? (
                        <div className="grid gap-2">
                          {item.lines.map((line) => (
                            <RentalLineSummary key={line.detail_penyewaan_id} line={line} />
                          ))}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
                          Belum ada detail barang pada penyewaan ini.
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col gap-2 border-t border-border/60 pt-4 sm:flex-row sm:justify-end">
                      <Button asChild variant="outline" className="min-h-10 rounded-xl">
                        <Link to={paths.penyewaan + "/" + item.penyewaan_id}>Lihat Detail Sewa</Link>
                      </Button>
                      {canComplete ? (
                        <Button asChild className="min-h-10 rounded-xl">
                          <Link to={paths.penyewaan + "/" + item.penyewaan_id + "#rental-operational"}>Selesaikan Sewa</Link>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </AccordionContent>
              </AccordionItem>
            );
          })}
        </Accordion>
      )}

      {totalPages > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm">
          <span className="whitespace-nowrap text-muted-foreground">
            {query.data?.total ?? 0} penyewaan · Halaman {filters.page} dari {totalPages}
          </span>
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
