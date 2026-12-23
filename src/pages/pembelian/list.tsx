import { useQuery } from "@tanstack/react-query";
import { Archive, Building2, CalendarCheck, ClipboardList, PackageCheck, Plus, RefreshCw, Search, ChevronRight, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DEFAULT_PURCHASE_LIST_FILTERS,
  getPemasokContext,
  getPurchaseOverview,
  listPurchases,
  type PurchaseListFilters,
  formatProcurementDate,
  formatPurchaseMoney,
  purchaseStatusLabel,
} from "@/features/pemasok";
import { paths } from "@/routes/paths";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Data pembelian gagal dimuat.";
}

export function PurchaseList() {
  const [filters, setFilters] = useState<PurchaseListFilters>(DEFAULT_PURCHASE_LIST_FILTERS);
  const [searchInput, setSearchInput] = useState(DEFAULT_PURCHASE_LIST_FILTERS.search);
  const context = useQuery({ queryKey: ["pembelian", "context"], queryFn: getPemasokContext, staleTime: 60_000 });
  const purchases = useQuery({
    queryKey: ["pembelian", "list", context.data?.usahaId, filters],
    queryFn: () => listPurchases(context.data!.usahaId, filters),
    enabled: Boolean(context.data?.usahaId),
  });
  const overview = useQuery({
    queryKey: ["pembelian", "overview", context.data?.usahaId],
    queryFn: () => getPurchaseOverview(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId),
    staleTime: 15_000,
  });

  const totalPages = useMemo(() => Math.max(1, Math.ceil((purchases.data?.total ?? 0) / filters.pageSize)), [filters.pageSize, purchases.data?.total]);
  const setFilter = <K extends keyof PurchaseListFilters>(key: K, value: PurchaseListFilters[K]) => {
    setFilters((current) => ({ ...current, [key]: value, page: key === "page" ? Number(value) : 1 }));
  };

  if (context.isPending) {
    return <div className="space-y-3"><Skeleton className="h-12 rounded-xl" /><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[66px] rounded-xl" />)}</div><Skeleton className="h-24 rounded-2xl" /><div className="grid gap-2 md:grid-cols-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}</div></div>;
  }

  if (context.error || !context.data) {
    return <Alert variant="destructive"><AlertTitle>Pembelian belum dapat dibuka</AlertTitle><AlertDescription>{errorMessage(context.error)}</AlertDescription></Alert>;
  }

  return (
    <div className="space-y-3 pb-24 lg:space-y-4 lg:pb-8">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary"><ClipboardList className="size-5" /></span>
          <div className="min-w-0">
            <h1 className="text-[22px] font-bold leading-tight tracking-tight sm:text-[25px]">Pembelian</h1>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">Pengadaan barang · {context.data.usahaNama}</p>
          </div>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <Button asChild variant="outline" size="icon" className="size-9 rounded-xl sm:hidden" aria-label="Buka pemasok"><Link to={paths.pemasok}><Building2 className="size-4" /></Link></Button>
          <Button asChild variant="outline" className="hidden h-9 rounded-xl px-3 text-xs sm:inline-flex"><Link to={paths.pemasok}><Building2 className="size-4" />Pemasok</Link></Button>
          <Button asChild className="h-9 rounded-xl px-3 text-xs sm:h-10 sm:px-4 sm:text-sm"><Link to={paths.pembelian + "/create"}><Plus className="size-4" /><span>Buat Pembelian</span></Link></Button>
        </div>
      </header>

      <div role="group" aria-label="Ringkasan pembelian" className="grid grid-cols-2 gap-2 min-[480px]:grid-cols-4">
        {([
          { label: "Total", value: overview.data?.total, icon: Archive, tone: "primary", note: "Semua dokumen" },
          { label: "Draf", value: overview.data?.draft, icon: ClipboardList, tone: "amber", note: "Belum diselesaikan" },
          { label: "Selesai", value: overview.data?.completed, icon: CalendarCheck, tone: "emerald", note: "Sudah dicatat" },
          { label: "Unit belum masuk", value: overview.data?.pendingUnits, icon: PackageCheck, tone: "sky", note: "Perlu tindak lanjut" },
        ] as const).map(({ label, value, icon: Icon, tone, note }) => {
          const palette = tone === "amber" ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : tone === "emerald" ? "bg-emerald-500/10 text-emerald-700 dark:bg-primary/10 dark:text-primary" : tone === "sky" ? "bg-sky-500/10 text-sky-700 dark:text-sky-300" : "bg-primary/10 text-primary";
          const accent = tone === "amber" ? "bg-amber-500" : tone === "emerald" ? "bg-emerald-500 dark:bg-primary" : tone === "sky" ? "bg-sky-500" : "bg-primary";
          return (
            <Card key={label} className="relative min-w-0 gap-0 overflow-hidden rounded-2xl border-border/70 py-0 shadow-[0_1px_3px_rgba(0,0,0,.035)]">
              <span className={"absolute inset-x-0 top-0 h-[2px] " + accent} aria-hidden="true" />
              <CardContent className="flex min-h-[78px] items-center gap-2.5 px-3 py-2.5 sm:min-h-[86px]">
                <span className={"grid size-9 shrink-0 place-items-center rounded-xl " + palette}><Icon className="size-[17px]" aria-hidden="true" /></span>
                <div className="min-w-0">
                  <p className="truncate text-[10px] font-semibold text-muted-foreground sm:text-[11px]">{label}</p>
                  <p className="mt-0.5 text-[21px] font-bold leading-6 tabular-nums sm:text-[23px]">{overview.isPending || overview.isError ? "—" : value ?? 0}</p>
                  <p className="mt-0.5 truncate text-[9px] text-muted-foreground">{note}</p>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card className="gap-0 rounded-2xl border-border/70 py-0 shadow-none">
        <CardContent className="space-y-2.5 p-3">
          <form
            className="flex gap-2"
            onSubmit={(event) => { event.preventDefault(); setFilter("search", searchInput); }}
          >
            <label className="relative min-w-0 flex-1" htmlFor="purchase-search">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id="purchase-search"
                placeholder="Cari nomor pembelian atau pemasok..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="h-10 rounded-xl border-border/70 bg-background pl-9 pr-9 text-xs shadow-none sm:text-sm"
              />
              {searchInput ? <button type="button" aria-label="Hapus pencarian" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-muted" onClick={() => { setSearchInput(""); setFilter("search", ""); }}><X className="size-3.5" /></button> : null}
            </label>
            <Button type="submit" className="h-10 shrink-0 rounded-xl px-3 text-xs">Cari</Button>
          </form>
          <div className="flex gap-1.5 overflow-x-auto pb-0.5" role="tablist" aria-label="Filter status pembelian">
            {[
              ["all", "Semua"],
              ["draft", "Draf"],
              ["completed", "Selesai"],
              ["cancelled", "Dibatalkan"],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={filters.status === value}
                onClick={() => setFilter("status", value as PurchaseListFilters["status"])}
                className={[
                  "h-8 shrink-0 rounded-full border px-3 text-[10px] font-semibold transition-colors sm:text-[11px]",
                  filters.status === value ? "border-primary bg-primary text-primary-foreground" : "border-border/70 bg-background text-muted-foreground hover:text-foreground",
                ].join(" ")}
              >
                {label}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>


      {purchases.isPending ? (
        <div className="space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}</div>
      ) : purchases.error ? (
        <Alert variant="destructive">
          <AlertTitle>Data pembelian belum dapat ditampilkan</AlertTitle>
          <AlertDescription className="space-y-3"><p>{errorMessage(purchases.error)}</p><Button variant="outline" size="sm" onClick={() => void purchases.refetch()}><RefreshCw />Coba lagi</Button></AlertDescription>
        </Alert>
      ) : purchases.data.purchases.length === 0 ? (
        <Card className="rounded-2xl border-dashed shadow-none">
          <CardContent className="flex min-h-40 flex-col items-center justify-center gap-2.5 p-4 text-center sm:p-6">
            <div className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary"><ClipboardList className="size-7" /></div>
            <div><h2 className="font-semibold">{filters.status === "all" ? "Belum ada pembelian" : "Tidak ada pembelian pada status ini"}</h2><p className="mt-1 max-w-md text-xs leading-5 text-muted-foreground">Belum ada dokumen yang cocok dengan pencarian dan status ini.</p></div>
            <Button asChild size="sm" className="h-9 rounded-xl"><Link to={paths.pembelian + "/create"}><Plus />Buat Pembelian</Link></Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-2 md:grid-cols-2 2xl:hidden">
            {purchases.data.purchases.map((purchase) => (
              <Link key={purchase.pembelian_id} to={paths.pembelian + "/" + purchase.pembelian_id}>
                <Card className="gap-0 rounded-2xl border-border/70 py-0 shadow-[0_1px_3px_rgba(0,0,0,.035)] transition-colors hover:border-primary/25">
                  <CardContent className="space-y-2.5 p-3">
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <div className="min-w-0"><h2 className="truncate text-[13px] font-bold sm:text-sm">{purchase.nomor_pembelian}</h2><p className="mt-0.5 truncate text-[11px] text-muted-foreground">{purchase.pemasok_nama ?? "Pemasok tidak dicatat"}</p></div>
                      <Badge variant="outline" className={[
                    "shrink-0 rounded-full px-2 py-0.5 text-[9px]",
                    purchase.status === "completed" ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground" : purchase.status === "cancelled" ? "border-rose-200 bg-rose-50 text-rose-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground" : "border-amber-200 bg-amber-50 text-amber-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground",
                  ].join(" ")}>{purchaseStatusLabel(purchase.status)}</Badge>
                    </div>
                    <div className="flex items-center gap-2 border-t border-border/60 pt-2 text-[10px] text-muted-foreground">
                      <span>{formatProcurementDate(purchase.tanggal_pembelian)}</span><span>·</span><span>{purchase.line_count} item</span>
                    </div>
                    {(purchase.inventory_pending_units ?? 0) > 0 || (purchase.inventory_quantity_review_count ?? 0) > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {(purchase.inventory_pending_units ?? 0) > 0 ? <Badge variant="outline" className="rounded-full border-amber-300/70 bg-amber-500/10 px-2 py-0.5 text-[9px] text-amber-800 dark:text-amber-300">{purchase.inventory_pending_units} unit belum masuk</Badge> : null}
                        {(purchase.inventory_quantity_review_count ?? 0) > 0 ? <Badge variant="outline" className="rounded-full border-orange-300/70 bg-orange-500/10 px-2 py-0.5 text-[9px] text-orange-800 dark:text-orange-300">Periksa jumlah</Badge> : null}
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between"><p className="text-[15px] font-bold tabular-nums">{formatPurchaseMoney(purchase.total_amount, purchase.currency_code)}</p><ChevronRight className="size-4 text-muted-foreground" /></div>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>

          <div className="hidden overflow-hidden rounded-2xl border bg-card shadow-sm 2xl:block">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/35 text-left"><tr><th className="px-5 py-3 font-medium">Nomor</th><th className="px-5 py-3 font-medium">Pemasok</th><th className="px-5 py-3 font-medium">Tanggal</th><th className="px-5 py-3 font-medium">Item</th><th className="px-5 py-3 font-medium">Total</th><th className="px-5 py-3 font-medium">Inventaris</th><th className="px-5 py-3 font-medium">Status</th></tr></thead>
              <tbody>
                {purchases.data.purchases.map((purchase) => (
                  <tr key={purchase.pembelian_id} className="border-b last:border-0">
                    <td className="px-5 py-4 font-semibold"><Link className="hover:underline" to={paths.pembelian + "/" + purchase.pembelian_id}>{purchase.nomor_pembelian}</Link></td>
                    <td className="px-5 py-4">{purchase.pemasok_nama ?? "-"}</td>
                    <td className="px-5 py-4">{formatProcurementDate(purchase.tanggal_pembelian)}</td>
                    <td className="px-5 py-4">{purchase.line_count}</td>
                    <td className="px-5 py-4 font-semibold">{formatPurchaseMoney(purchase.total_amount, purchase.currency_code)}</td>
                    <td className="px-5 py-4">
                      {(purchase.inventory_pending_units ?? 0) > 0 ? <Badge variant="outline" className="rounded-full border-amber-300 bg-amber-50 text-amber-800">{purchase.inventory_pending_units} belum masuk</Badge> : (purchase.inventory_quantity_review_count ?? 0) > 0 ? <Badge variant="outline" className="rounded-full border-orange-300 bg-orange-50 text-orange-800">Periksa jumlah</Badge> : <span className="text-xs text-muted-foreground">Terdaftar / tidak perlu unit</span>}
                    </td>
                    <td className="px-5 py-4"><Badge variant="outline" className={purchase.status === "completed" ? "rounded-full border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground" : purchase.status === "cancelled" ? "rounded-full border-rose-200 bg-rose-50 text-rose-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground" : "rounded-full border-amber-200 bg-amber-50 text-amber-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground"}>{purchaseStatusLabel(purchase.status)}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3 pr-14 text-[10px] sm:pr-0 sm:text-xs">
            <span className="min-w-0 truncate text-muted-foreground">{purchases.data.total} pembelian · {filters.page}/{totalPages}</span>
            <div className="flex shrink-0 gap-1.5">
              <Button variant="outline" size="sm" className="h-8 rounded-lg px-2.5 text-[10px]" disabled={filters.page <= 1} onClick={() => setFilter("page", filters.page - 1)}>Sebelumnya</Button>
              <Button variant="outline" size="sm" className="h-8 rounded-lg px-2.5 text-[10px]" disabled={filters.page >= totalPages} onClick={() => setFilter("page", filters.page + 1)}>Berikutnya</Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
