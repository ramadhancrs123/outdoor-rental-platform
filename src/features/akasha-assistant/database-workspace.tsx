import { Fragment, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Archive, Boxes, CalendarClock, CalendarDays, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight,
  CircleAlert, Database, Info, Package, RefreshCw, Search, ShoppingCart, Truck, Wallet, Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { assistantDatabaseApi, type BookingAvailabilityStatus, type InventoryMode, type InventoryProductOverviewRow, type InventoryUnitStatus } from "./database-service";
import { cn } from "@/lib/utils";

type DatabaseTab = "inventory" | "procurement" | "availability";

const formatNumber = (value: number | null | undefined) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format(Number(value ?? 0));
const formatMoney = (value: number | null | undefined, currency = "IDR") => {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "Belum tersedia";
  const amount = Number(value);
  const code = currency.trim().toUpperCase();
  try {
    if (!/^[A-Z]{3}$/.test(code)) throw new RangeError("Invalid currency code");
    return new Intl.NumberFormat("id-ID", { style: "currency", currency: code, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(amount)} ${code || "mata uang tidak diketahui"}`;
  }
};
const formatDate = (value: string | null | undefined) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(date);
};

const unitStatusOptions: { value: "all" | InventoryUnitStatus; label: string }[] = [
  { value: "all", label: "Semua status unit" },
  { value: "ready", label: "Siap disewakan" },
  { value: "rented", label: "Sedang disewa" },
  { value: "inspection_pending", label: "Pemeriksaan" },
  { value: "maintenance", label: "Perawatan" },
  { value: "damaged", label: "Rusak" },
  { value: "lost", label: "Hilang" },
  { value: "inactive", label: "Unit nonaktif" },
  { value: "sold", label: "Terjual" },
  { value: "other", label: "Status lainnya" },
];

const modeLabel: Record<InventoryMode, string> = {
  serialized: "Unit fisik",
  quantity: "Stok kuantitas",
  untracked: "Tanpa pelacakan stok",
  mixed: "Mode campuran",
};

function FilterSelect({ label, value, onChange, children }: {
  label: string; value: string; onChange: (value: string) => void; children: React.ReactNode;
}) {
  return (
    <label className="grid min-w-0 gap-1 text-[10px] font-medium text-muted-foreground">
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)} className="h-9 min-w-0 rounded-lg border border-border/70 bg-background px-2.5 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {children}
      </select>
    </label>
  );
}

function Metric({ label, value, hint, icon: Icon }: {
  label: string; value: string; hint?: string; icon: typeof Boxes;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-border/70 bg-card px-3 py-2.5">
      <div className="flex items-center justify-between gap-2 text-muted-foreground"><span className="truncate text-[10px] font-medium">{label}</span><Icon className="size-3.5 shrink-0" /></div>
      <p className="mt-1 text-lg font-bold leading-6 tabular-nums tracking-tight text-foreground">{value}</p>
      {hint ? <p className="mt-0.5 truncate text-[9px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function UnitBreakdown({ item }: { item: InventoryProductOverviewRow }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] tabular-nums">
      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="size-3" />{formatNumber(item.ready_unit)} siap</span>
      <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400"><CalendarClock className="size-3" />{formatNumber(item.rented_unit)} disewa</span>
      <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400"><Search className="size-3" />{formatNumber(item.inspection_pending_unit)} periksa</span>
      <span className="inline-flex items-center gap-1 text-orange-600 dark:text-orange-400"><Wrench className="size-3" />{formatNumber(item.maintenance_unit)} rawat</span>
      <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400"><CircleAlert className="size-3" />{formatNumber(item.damaged_unit)} rusak</span>
      <span className="inline-flex items-center gap-1 text-muted-foreground"><Archive className="size-3" />{formatNumber(item.lost_unit)} hilang</span>
      <span className="inline-flex items-center gap-1 text-muted-foreground"><Archive className="size-3" />{formatNumber(item.inactive_unit)} nonaktif</span>
      <span className="inline-flex items-center gap-1 text-muted-foreground"><Info className="size-3" />{formatNumber(item.other_unit)} lainnya</span>
      <span className="inline-flex items-center gap-1 text-muted-foreground">{formatNumber(item.sold_unit)} terjual</span>
    </div>
  );
}

function InventoryWorkspace({ usahaId }: { usahaId: string }) {
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  const [catalogStatus, setCatalogStatus] = useState("all");
  const [inventoryMode, setInventoryMode] = useState("all");
  const [unitStatus, setUnitStatus] = useState("all");
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const pageSize = 50;

  useEffect(() => {
    const timeout = window.setTimeout(() => setSearch(searchDraft.trim()), 300);
    return () => window.clearTimeout(timeout);
  }, [searchDraft]);
  useEffect(() => { setPage(0); }, [search, catalogStatus, inventoryMode, unitStatus]);

  const query = useQuery({
    queryKey: ["akasha-assistant", "database-inventory", usahaId, search, catalogStatus, inventoryMode, unitStatus, page],
    queryFn: () => assistantDatabaseApi.inventoryOverview(usahaId, {
      search, catalogStatus: catalogStatus as "all" | "active" | "inactive",
      inventoryMode: inventoryMode as "all" | Exclude<InventoryMode, "mixed">,
      unitStatus: unitStatus as "all" | InventoryUnitStatus,
      limit: pageSize, offset: page * pageSize,
    }),
    enabled: Boolean(usahaId),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const summary = query.data?.summary;
  const rows = query.data?.items ?? [];
  const pageCount = Math.max(1, Math.ceil((query.data?.pagination.total ?? 0) / pageSize));
  const toggleExpanded = (id: string) => setExpanded((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b px-3 py-3 sm:px-5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0"><h2 className="text-sm font-semibold">Ringkasan inventaris</h2><p className="mt-0.5 text-[10px] text-muted-foreground">Data SQL langsung · tanpa pemanggilan AI atau token model</p></div>
          <Button size="sm" variant="outline" className="h-8 shrink-0 gap-1.5 rounded-lg px-2.5 text-[10px]" onClick={() => void query.refetch()} disabled={query.isFetching}><RefreshCw className={cn("size-3.5", query.isFetching && "animate-spin")} />Segarkan</Button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Produk" value={formatNumber(summary?.total_products)} hint={`${formatNumber(summary?.active_products)} aktif · ${formatNumber(summary?.inactive_products)} nonaktif`} icon={Package} />
          <Metric label="Unit operasional" value={formatNumber(summary?.total_serialized_units)} hint={`${formatNumber(summary?.ready_units)} siap · ${formatNumber(summary?.rented_units)} disewa`} icon={Boxes} />
          <Metric label="Perlu perhatian" value={formatNumber((summary?.inspection_pending_units ?? 0) + (summary?.maintenance_units ?? 0) + (summary?.damaged_units ?? 0) + (summary?.lost_units ?? 0))} hint={`${formatNumber(summary?.inspection_pending_units)} periksa · ${formatNumber(summary?.maintenance_units)} rawat`} icon={Wrench} />
          <Metric label="Stok quantity" value={formatNumber(summary?.quantity_stock_units)} hint="Dipisahkan dari unit fisik" icon={ShoppingCart} />
        </div>
      </div>

      <div className="grid gap-2 border-b px-3 py-3 sm:grid-cols-[minmax(180px,1.5fr)_repeat(3,minmax(120px,1fr))] sm:px-5">
        <label className="relative min-w-0">
          <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)} placeholder="Cari barang, kategori, varian…" className="h-9 w-full rounded-lg border border-border/70 bg-background pl-9 pr-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </label>
        <FilterSelect label="Status katalog" value={catalogStatus} onChange={setCatalogStatus}><option value="all">Semua</option><option value="active">Aktif</option><option value="inactive">Nonaktif</option></FilterSelect>
        <FilterSelect label="Mode inventaris" value={inventoryMode} onChange={setInventoryMode}><option value="all">Semua mode</option><option value="serialized">Unit fisik</option><option value="quantity">Stok kuantitas</option><option value="untracked">Tanpa pelacakan</option></FilterSelect>
        <FilterSelect label="Status unit" value={unitStatus} onChange={setUnitStatus}>{unitStatusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</FilterSelect>
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-3 py-3 sm:px-5">
        {query.isPending ? <div className="grid gap-2 sm:grid-cols-2"><div className="h-24 animate-pulse rounded-xl bg-muted" /><div className="h-24 animate-pulse rounded-xl bg-muted" /><div className="h-24 animate-pulse rounded-xl bg-muted" /></div> : null}
        {query.error ? <div className="rounded-xl border border-destructive/25 bg-destructive/5 p-4 text-xs"><p className="font-semibold text-destructive">Data inventaris tidak dapat dimuat.</p><p className="mt-1 text-muted-foreground">{query.error instanceof Error ? query.error.message : "Terjadi kesalahan."}</p><Button variant="outline" size="sm" className="mt-3 h-8 rounded-lg" onClick={() => void query.refetch()}>Coba lagi</Button></div> : null}
        {!query.isPending && !query.error && rows.length === 0 ? <div className="flex min-h-48 flex-col items-center justify-center text-center"><Database className="size-7 text-muted-foreground" /><p className="mt-2 text-xs font-semibold">Barang tidak ditemukan</p><p className="mt-1 text-[10px] text-muted-foreground">Ubah kata kunci atau filter untuk melihat data lainnya.</p></div> : null}

        {!query.isPending && !query.error && rows.length > 0 ? <>
          <div className="mb-2 flex items-center justify-between text-[10px] text-muted-foreground"><span>{formatNumber(query.data?.pagination.total)} produk ditemukan</span><span>Data diperbarui {formatDate(query.data?.as_of)}</span></div>
          <div className="space-y-2 sm:hidden">
            {rows.map((item) => <div key={item.barang_id} className="overflow-hidden rounded-xl border border-border/70 bg-card">
              <div className="flex items-start gap-2.5 p-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><Package className="size-4" /></div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5"><p className="truncate text-xs font-semibold">{item.nama}</p><span className={cn("rounded-full px-2 py-0.5 text-[9px] font-semibold", item.status === "active" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>{item.status === "active" ? "Aktif" : "Nonaktif"}</span></div>
                  <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{item.kategori_nama ?? "Tanpa kategori"} · {modeLabel[item.inventory_mode]}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px]">{item.inventory_mode !== "quantity" && item.inventory_mode !== "untracked" ? <><span className="font-semibold">{formatNumber(item.total_unit)} unit operasional</span><span className="text-emerald-600 dark:text-emerald-400">{formatNumber(item.ready_unit)} siap</span><span className="text-amber-600 dark:text-amber-400">{formatNumber(item.rented_unit)} disewa</span></> : null}{item.inventory_mode === "quantity" || item.inventory_mode === "mixed" ? <span className="font-semibold text-foreground">Stok {formatNumber(item.quantity_stock)}</span> : null}{item.inventory_mode === "untracked" ? <span className="text-muted-foreground">Tidak ada saldo stok terukur</span> : null}</div>
                </div>
                {item.variant_count > 0 ? <Button size="icon" variant="ghost" className="size-8 shrink-0" onClick={() => toggleExpanded(item.barang_id)} aria-label={`${expanded.has(item.barang_id) ? "Tutup" : "Lihat"} varian ${item.nama}`}><ChevronDown className={cn("size-4 transition-transform", expanded.has(item.barang_id) && "rotate-180")} /></Button> : null}
              </div>
              {item.inventory_mode !== "quantity" && item.inventory_mode !== "untracked" ? <div className="border-t border-border/60 px-3 py-2"><UnitBreakdown item={item} /></div> : null}
              {expanded.has(item.barang_id) && item.variants.length > 0 ? <div className="space-y-2 border-t bg-muted/20 p-3">{item.variants.map((variant) => <div key={variant.varian_barang_id} className="rounded-lg border border-border/60 bg-background p-2.5"><div className="flex items-center justify-between gap-2"><p className="truncate text-[11px] font-semibold">{variant.nama}</p><span className="text-[9px] text-muted-foreground">{variant.status === "active" ? "Aktif" : "Nonaktif"}</span></div><p className="mt-0.5 text-[9px] text-muted-foreground">{variant.kode_internal ?? "Tanpa kode"} · {modeLabel[variant.inventory_mode]}</p><div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px]">{variant.inventory_mode !== "quantity" && variant.inventory_mode !== "untracked" ? <><span>{formatNumber(variant.total_unit)} unit</span><span className="text-emerald-600">{formatNumber(variant.ready_unit)} siap</span><span className="text-amber-600">{formatNumber(variant.rented_unit)} disewa</span><span>{formatNumber(variant.inspection_pending_unit)} periksa</span><span>{formatNumber(variant.maintenance_unit)} rawat</span><span>{formatNumber(variant.damaged_unit)} rusak</span><span>{formatNumber(variant.lost_unit)} hilang</span><span>{formatNumber(variant.inactive_unit)} nonaktif</span><span>{formatNumber(variant.other_unit)} lainnya</span><span>{formatNumber(variant.sold_unit)} terjual</span></> : null}{variant.inventory_mode === "quantity" || variant.inventory_mode === "mixed" ? <span className="font-semibold">Stok {formatNumber(variant.quantity_stock)}</span> : null}</div></div>)}</div> : null}
            </div>)}
          </div>

          <div className="hidden overflow-x-auto rounded-xl border border-border/70 sm:block">
            <table className="w-full min-w-[1120px] border-collapse text-left text-[10px]">
              <thead className="sticky top-0 z-10 bg-muted/80 text-muted-foreground backdrop-blur"><tr>{["Barang", "Mode", "Unit", "Siap", "Disewa", "Pemeriksaan", "Perawatan", "Rusak", "Hilang", "Nonaktif", "Lainnya", "Terjual", "Stok qty"].map((heading) => <th key={heading} className="whitespace-nowrap px-2.5 py-2.5 font-semibold">{heading}</th>)}</tr></thead>
              <tbody>{rows.map((item) => <Fragment key={item.barang_id}>
                <tr className="border-t border-border/60 hover:bg-muted/20">
                  <td className="max-w-[245px] px-2.5 py-2.5"><div className="flex items-center gap-2"><div className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><Package className="size-3.5" /></div><div className="min-w-0"><p className="truncate text-[11px] font-semibold text-foreground">{item.nama}</p><p className="truncate text-[9px] text-muted-foreground">{item.kategori_nama ?? "Tanpa kategori"} · <span className={item.status === "active" ? "text-emerald-600" : "text-muted-foreground"}>{item.status === "active" ? "Aktif" : "Nonaktif"}</span>{item.variant_count > 0 ? ` · ${item.variant_count} varian` : ""}</p></div>{item.variant_count > 0 ? <button onClick={() => toggleExpanded(item.barang_id)} className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted" aria-label={`${expanded.has(item.barang_id) ? "Tutup" : "Buka"} varian ${item.nama}`}><ChevronDown className={cn("size-3.5 transition-transform", expanded.has(item.barang_id) && "rotate-180")} /></button> : null}</div></td>
                  <td className="whitespace-nowrap px-2.5 py-2.5 text-muted-foreground">{modeLabel[item.inventory_mode]}</td>
                  <td className="px-2.5 py-2.5 font-semibold tabular-nums">{item.inventory_mode === "quantity" || item.inventory_mode === "untracked" ? "—" : formatNumber(item.total_unit)}</td>
                  <td className="px-2.5 py-2.5 font-semibold tabular-nums text-emerald-600">{item.inventory_mode === "quantity" || item.inventory_mode === "untracked" ? "—" : formatNumber(item.ready_unit)}</td>
                  <td className="px-2.5 py-2.5 tabular-nums text-amber-600">{item.inventory_mode === "quantity" || item.inventory_mode === "untracked" ? "—" : formatNumber(item.rented_unit)}</td>
                  <td className="px-2.5 py-2.5 tabular-nums">{item.inventory_mode === "quantity" || item.inventory_mode === "untracked" ? "—" : formatNumber(item.inspection_pending_unit)}</td>
                  <td className="px-2.5 py-2.5 tabular-nums text-orange-600">{item.inventory_mode === "quantity" || item.inventory_mode === "untracked" ? "—" : formatNumber(item.maintenance_unit)}</td>
                  <td className="px-2.5 py-2.5 tabular-nums text-rose-600">{item.inventory_mode === "quantity" || item.inventory_mode === "untracked" ? "—" : formatNumber(item.damaged_unit)}</td>
                  <td className="px-2.5 py-2.5 tabular-nums">{item.inventory_mode === "quantity" || item.inventory_mode === "untracked" ? "—" : formatNumber(item.lost_unit)}</td>
                  <td className="px-2.5 py-2.5 tabular-nums">{item.inventory_mode === "quantity" || item.inventory_mode === "untracked" ? "—" : formatNumber(item.inactive_unit)}</td>
                  <td className="px-2.5 py-2.5 tabular-nums">{item.inventory_mode === "quantity" || item.inventory_mode === "untracked" ? "—" : formatNumber(item.other_unit)}</td>
                  <td className="px-2.5 py-2.5 tabular-nums">{item.inventory_mode === "quantity" || item.inventory_mode === "untracked" ? "—" : formatNumber(item.sold_unit)}</td>
                  <td className="px-2.5 py-2.5 tabular-nums">{item.inventory_mode === "serialized" ? "—" : item.inventory_mode === "quantity" || item.inventory_mode === "mixed" ? formatNumber(item.quantity_stock) : "—"}</td>
                </tr>
                {expanded.has(item.barang_id) ? item.variants.map((variant) => <tr key={variant.varian_barang_id} className="border-t border-border/40 bg-muted/20"><td className="px-2.5 py-2 pl-12"><p className="text-[10px] font-medium">↳ {variant.nama}</p><p className="text-[9px] text-muted-foreground">{variant.kode_internal ?? "Tanpa kode"} · {variant.status === "active" ? "Aktif" : "Nonaktif"}</p></td><td className="px-2.5 py-2 text-muted-foreground">{modeLabel[variant.inventory_mode]}</td><td className="px-2.5 py-2 tabular-nums">{variant.inventory_mode === "quantity" || variant.inventory_mode === "untracked" ? "—" : formatNumber(variant.total_unit)}</td><td className="px-2.5 py-2 tabular-nums text-emerald-600">{variant.inventory_mode === "quantity" || variant.inventory_mode === "untracked" ? "—" : formatNumber(variant.ready_unit)}</td><td className="px-2.5 py-2 tabular-nums text-amber-600">{variant.inventory_mode === "quantity" || variant.inventory_mode === "untracked" ? "—" : formatNumber(variant.rented_unit)}</td><td className="px-2.5 py-2 tabular-nums">{variant.inventory_mode === "quantity" || variant.inventory_mode === "untracked" ? "—" : formatNumber(variant.inspection_pending_unit)}</td><td className="px-2.5 py-2 tabular-nums">{variant.inventory_mode === "quantity" || variant.inventory_mode === "untracked" ? "—" : formatNumber(variant.maintenance_unit)}</td><td className="px-2.5 py-2 tabular-nums">{variant.inventory_mode === "quantity" || variant.inventory_mode === "untracked" ? "—" : formatNumber(variant.damaged_unit)}</td><td className="px-2.5 py-2 tabular-nums">{variant.inventory_mode === "quantity" || variant.inventory_mode === "untracked" ? "—" : formatNumber(variant.lost_unit)}</td><td className="px-2.5 py-2 tabular-nums">{variant.inventory_mode === "quantity" || variant.inventory_mode === "untracked" ? "—" : formatNumber(variant.inactive_unit)}</td><td className="px-2.5 py-2 tabular-nums">{variant.inventory_mode === "quantity" || variant.inventory_mode === "untracked" ? "—" : formatNumber(variant.other_unit)}</td><td className="px-2.5 py-2 tabular-nums">{variant.inventory_mode === "quantity" || variant.inventory_mode === "untracked" ? "—" : formatNumber(variant.sold_unit)}</td><td className="px-2.5 py-2 tabular-nums">{variant.inventory_mode === "serialized" ? "—" : variant.inventory_mode === "quantity" ? formatNumber(variant.quantity_stock) : "—"}</td></tr>) : null}
              </Fragment>)}</tbody>
            </table>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/60 pt-3 text-[10px] text-muted-foreground">
            <span>Halaman {page + 1} dari {pageCount}</span>
            <div className="flex gap-1.5"><Button size="sm" variant="outline" className="h-8 rounded-lg px-2" disabled={page === 0 || query.isFetching} onClick={() => setPage((value) => Math.max(0, value - 1))}><ChevronLeft className="size-3.5" /> Sebelumnya</Button><Button size="sm" variant="outline" className="h-8 rounded-lg px-2" disabled={!query.data?.pagination.has_more || query.isFetching} onClick={() => setPage((value) => value + 1)}>Berikutnya <ChevronRight className="size-3.5" /></Button></div>
          </div>
        </> : null}
      </div>
    </div>
  );
}

function ProcurementWorkspace({ usahaId }: { usahaId: string }) {
  const [barangId, setBarangId] = useState("");
  const [productSearchDraft, setProductSearchDraft] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [varianId, setVarianId] = useState("");
  const [lookbackDays, setLookbackDays] = useState<90 | 180 | 365>(180);
  const [orderQuantity, setOrderQuantity] = useState("");
  const [unitCostInput, setUnitCostInput] = useState("");

  useEffect(() => {
    const timeout = window.setTimeout(() => setProductSearch(productSearchDraft.trim()), 300);
    return () => window.clearTimeout(timeout);
  }, [productSearchDraft]);

  const productsQuery = useQuery({
    queryKey: ["akasha-assistant", "procurement-product-options", usahaId, productSearch],
    queryFn: () => assistantDatabaseApi.inventoryOverview(usahaId, { search: productSearch, catalogStatus: "all", limit: 100, offset: 0 }),
    enabled: Boolean(usahaId), staleTime: 60_000, refetchOnWindowFocus: false,
  });
  const productOptions = useMemo(() => productsQuery.data?.items ?? [], [productsQuery.data?.items]);
  const selectedProduct = productOptions.find((item) => item.barang_id === barangId) ?? null;
  const availableVariants = selectedProduct?.variants ?? [];

  useEffect(() => {
    if (!productsQuery.isSuccess) return;
    const currentProductIsListed = productOptions.some((item) => item.barang_id === barangId);
    if (barangId && !currentProductIsListed) {
      setBarangId("");
      setVarianId("");
      return;
    }
    if (!barangId && productOptions.length) {
      const firstActive = productOptions.find((item) => item.status === "active") ?? productOptions[0];
      setBarangId(firstActive.barang_id);
    }
  }, [barangId, productOptions, productsQuery.isSuccess]);

  useEffect(() => { setVarianId(""); setUnitCostInput(""); }, [barangId]);
  const evidenceQuery = useQuery({
    queryKey: ["akasha-assistant", "procurement-evidence", usahaId, barangId, varianId, lookbackDays],
    queryFn: () => assistantDatabaseApi.procurementEvidence(usahaId, barangId, varianId || null, lookbackDays),
    enabled: Boolean(usahaId && barangId), staleTime: 30_000, refetchOnWindowFocus: false,
  });
  const evidence = evidenceQuery.data;
  const latestReceipt = evidence?.recent_receipts?.[0];
  const effectiveMode = evidence?.item.effective_inventory_mode;
  const modeCanBeSimulated = effectiveMode === "serialized" || effectiveMode === "quantity";
  const selectedPrice = latestReceipt?.unit_cost ?? evidence?.item.harga_beli_katalog ?? null;
  const scenarioCurrency = latestReceipt?.currency_code ?? "IDR";

  useEffect(() => {
    if (selectedPrice !== null && selectedPrice !== undefined) setUnitCostInput(String(selectedPrice));
    else setUnitCostInput("");
  }, [barangId, varianId, selectedPrice]);

  const quantity = Math.max(0, Math.min(10000, Math.floor(Number(orderQuantity) || 0)));
  const parsedUnitCost = Number(unitCostInput);
  const unitCost = unitCostInput.trim() === "" || !Number.isFinite(parsedUnitCost)
    ? null
    : Math.max(0, parsedUnitCost);
  const baseCapacity = evidence
    ? effectiveMode === "quantity" ? evidence.inventory.quantity_stock : evidence.inventory.serviceable_capacity_snapshot
    : 0;
  const scenarioRows = [
    { id: "none", label: "Tanpa pembelian", quantity: 0 },
    ...(quantity > 0 ? [
      { id: "planned", label: "Rencana admin", quantity },
      { id: "expansion", label: "Ekspansi 2×", quantity: Math.min(20000, quantity * 2) },
    ] : []),
  ].map((scenario) => ({
    ...scenario,
    cost: scenario.quantity === 0 ? 0 : unitCost === null ? null : scenario.quantity * unitCost,
    resultingCapacity: baseCapacity + scenario.quantity,
  }));
  const productInactive = evidence?.item.status !== "active" || evidence?.item.varian_status === "inactive";

  return (
    <div className="min-h-0 flex-1 overflow-auto px-3 py-3 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="text-sm font-semibold">Analisis pengadaan</h2><p className="mt-0.5 text-[10px] text-muted-foreground">Bukti operasional dan simulasi deterministik · tanpa LLM</p></div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/5 px-2.5 py-1 text-[9px] font-semibold text-primary"><Database className="size-3" /> SQL / RPC</span>
      </div>

      <label className="mt-3 grid gap-1 text-[10px] font-medium text-muted-foreground">
        Cari barang untuk dianalisis
        <div className="relative"><Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" /><input value={productSearchDraft} onChange={(event) => setProductSearchDraft(event.target.value)} placeholder="Ketik nama barang, kategori, atau varian…" className="h-9 w-full rounded-lg border border-border/70 bg-background pl-9 pr-3 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" /></div>
      </label>
      <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px_150px]">
        <FilterSelect label="Barang" value={barangId} onChange={setBarangId}>
          <option value="">Pilih barang</option>
          {productOptions.map((item) => <option key={item.barang_id} value={item.barang_id}>{item.nama}{item.status === "inactive" ? " · Nonaktif" : ""}</option>)}
        </FilterSelect>
        <FilterSelect label="Varian" value={varianId} onChange={setVarianId}>
          <option value="">Semua varian</option>
          {availableVariants.map((variant) => <option key={variant.varian_barang_id} value={variant.varian_barang_id}>{variant.nama}</option>)}
        </FilterSelect>
        <FilterSelect label="Periode permintaan & penjualan" value={String(lookbackDays)} onChange={(value) => setLookbackDays(Number(value) as 90 | 180 | 365)}><option value="90">90 hari</option><option value="180">180 hari</option><option value="365">365 hari</option></FilterSelect>
      </div>

      {productsQuery.error ? <div className="mt-3 rounded-xl border border-destructive/25 bg-destructive/5 p-3 text-xs text-destructive">Daftar barang gagal dimuat: {productsQuery.error instanceof Error ? productsQuery.error.message : "Terjadi kesalahan."}</div> : null}
      {productsQuery.isSuccess && productSearch && productOptions.length === 0 ? <p className="mt-2 text-[10px] text-muted-foreground">Tidak ada barang yang cocok dengan pencarian.</p> : null}
      {evidenceQuery.isPending && barangId ? <div className="mt-4 grid gap-2 sm:grid-cols-3"><div className="h-24 animate-pulse rounded-xl bg-muted" /><div className="h-24 animate-pulse rounded-xl bg-muted" /><div className="h-24 animate-pulse rounded-xl bg-muted" /></div> : null}
      {evidenceQuery.error ? <div className="mt-3 rounded-xl border border-destructive/25 bg-destructive/5 p-3 text-xs"><p className="font-semibold text-destructive">Analisis data pengadaan gagal.</p><p className="mt-1 text-muted-foreground">{evidenceQuery.error instanceof Error ? evidenceQuery.error.message : "Terjadi kesalahan."}</p><Button variant="outline" size="sm" className="mt-2 h-8 rounded-lg" onClick={() => void evidenceQuery.refetch()}>Coba lagi</Button></div> : null}

      {evidence ? <>
        <div className="mt-3 flex flex-wrap items-center gap-2"><h3 className="text-xs font-semibold">{evidence.item.nama}{evidence.item.varian_nama ? ` · ${evidence.item.varian_nama}` : ""}</h3><span className={cn("rounded-full px-2 py-0.5 text-[9px] font-semibold", evidence.item.status === "active" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>{evidence.item.status === "active" ? "Katalog aktif" : "Katalog nonaktif"}</span><span className="rounded-full bg-muted px-2 py-0.5 text-[9px] text-muted-foreground">{effectiveMode ? modeLabel[effectiveMode] : "Mode tidak diketahui"}</span></div>
        {productInactive ? <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[10px] text-amber-800 dark:text-amber-200">{evidence.item.varian_status === "inactive" ? "Varian katalog nonaktif." : "Barang katalog nonaktif."} Data tetap tersedia untuk referensi historis; simulasi pembelian dinonaktifkan.</div> : null}

        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Rental selesai" value={formatNumber(evidence.rental_demand.completed_rentals)} hint={`${formatNumber(evidence.rental_demand.completed_rental_quantity)} unit diminta`} icon={CalendarClock} />
          <Metric label="Puncak teramati" value={evidence.rental_demand.observed_peak_concurrent_assigned_units === null ? "—" : formatNumber(evidence.rental_demand.observed_peak_concurrent_assigned_units)} hint={evidence.rental_demand.assignment_coverage_ratio === null ? "Assignment belum cukup" : `${Math.round(evidence.rental_demand.assignment_coverage_ratio * 100)}% cakupan assignment`} icon={Boxes} />
          <Metric
            label={effectiveMode === "quantity" ? "Stok saat ini" : effectiveMode === "mixed" ? "Unit fisik siap" : "Unit siap"}
            value={formatNumber(effectiveMode === "quantity" ? evidence.inventory.quantity_stock : evidence.inventory.ready_units)}
            hint={effectiveMode === "quantity"
              ? "Saldo stok tercatat"
              : effectiveMode === "mixed"
                ? `${formatNumber(evidence.inventory.serviceable_capacity_snapshot)} unit serviceable · ${formatNumber(evidence.inventory.quantity_stock)} stok quantity`
                : `${formatNumber(evidence.inventory.serviceable_capacity_snapshot)} unit serviceable`}
            icon={Package}
          />
          <Metric label="Penjualan selesai" value={formatNumber(evidence.retail_sales.quantity_sold)} hint={`${formatNumber(evidence.retail_sales.completed_sales)} transaksi`} icon={ShoppingCart} />
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-[1.1fr_.9fr]">
          <section className="rounded-xl border border-border/70 bg-card p-3">
            <div className="flex items-center justify-between gap-2"><h4 className="text-xs font-semibold">Bukti permintaan & kapasitas</h4><span className="text-[9px] text-muted-foreground">{evidence.rental_demand.lookback_days} hari</span></div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-[10px]"><div className="rounded-lg bg-muted/50 p-2"><p className="text-muted-foreground">Rental selesai</p><p className="mt-1 text-sm font-bold tabular-nums">{formatNumber(evidence.rental_demand.completed_rentals)}</p></div><div className="rounded-lg bg-muted/50 p-2"><p className="text-muted-foreground">Kuantitas rental langsung</p><p className="mt-1 text-sm font-bold tabular-nums">{formatNumber(evidence.rental_demand.completed_rental_quantity)}</p></div><div className="rounded-lg bg-muted/50 p-2"><p className="text-muted-foreground">Unit perawatan</p><p className="mt-1 text-sm font-bold tabular-nums">{formatNumber(evidence.inventory.maintenance_units)}</p></div><div className="rounded-lg bg-muted/50 p-2"><p className="text-muted-foreground">Menunggu pemeriksaan</p><p className="mt-1 text-sm font-bold tabular-nums">{formatNumber(evidence.inventory.inspection_pending_units)}</p></div></div>
            <p className="mt-2 text-[9px] leading-relaxed text-muted-foreground">Permintaan rental hanya menghitung transaksi selesai dengan waktu pickup dan pengembalian aktual lengkap. Paket tidak dicampur ke permintaan produk langsung.</p>
          </section>
          <section className="rounded-xl border border-border/70 bg-card p-3">
            <div className="flex items-center justify-between gap-2"><h4 className="text-xs font-semibold">Harga penerimaan terakhir</h4><Truck className="size-3.5 text-muted-foreground" /></div>
            {latestReceipt ? <><p className="mt-2 text-lg font-bold tabular-nums">{formatMoney(latestReceipt.unit_cost, latestReceipt.currency_code)}</p><p className="mt-0.5 text-[10px] text-muted-foreground">{latestReceipt.supplier_name} · diterima {formatDate(latestReceipt.received_at)}</p><p className="mt-1 text-[9px] text-muted-foreground">{formatNumber(latestReceipt.quantity_received)} unit diterima · Lead time {latestReceipt.lead_days === null ? "tidak tercatat" : `${formatNumber(latestReceipt.lead_days)} hari`}</p></> : <p className="mt-3 text-[10px] text-muted-foreground">Belum ada penerimaan pembelian selesai yang cocok untuk barang/varian ini.</p>}
          </section>
        </div>

        <section className="mt-3 rounded-xl border border-border/70 bg-card p-3">
          <div className="flex items-center justify-between gap-2"><h4 className="text-xs font-semibold">Perbandingan pemasok</h4><span className="text-[9px] text-muted-foreground">Seluruh riwayat penerimaan selesai</span></div>
          {evidence.supplier_comparison.length ? <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[520px] text-left text-[10px]"><thead className="text-muted-foreground"><tr>{["Pemasok", "Rata-rata biaya/unit", "Penerimaan", "Median lead time", "Terakhir diterima"].map((label) => <th key={label} className="whitespace-nowrap px-2 py-2 font-medium">{label}</th>)}</tr></thead><tbody>{evidence.supplier_comparison.map((supplier) => <tr key={`${supplier.supplier_id ?? supplier.supplier_name}-${supplier.currency_code}`} className="border-t border-border/60"><td className="px-2 py-2 font-medium">{supplier.supplier_name}</td><td className="px-2 py-2 tabular-nums">{formatMoney(supplier.weighted_average_unit_cost, supplier.currency_code)}</td><td className="px-2 py-2 tabular-nums">{formatNumber(supplier.receipt_count)} dok.</td><td className="px-2 py-2 tabular-nums">{supplier.median_lead_days === null ? "—" : `${formatNumber(supplier.median_lead_days)} hari`}</td><td className="px-2 py-2 whitespace-nowrap">{formatDate(supplier.latest_received_at)}</td></tr>)}</tbody></table></div> : <p className="mt-2 text-[10px] text-muted-foreground">Belum tersedia data penerimaan untuk membandingkan pemasok.</p>}
        </section>

        <section className="mt-3 rounded-xl border border-primary/20 bg-primary/[0.025] p-3">
          <div className="flex items-center gap-2"><ShoppingCart className="size-4 text-primary" /><h4 className="text-xs font-semibold">Simulasi rencana pembelian</h4></div>
          <p className="mt-1 text-[9px] leading-relaxed text-muted-foreground">Masukkan skenario yang ingin dibandingkan. Angka tidak mengubah stok, membuat draft, atau mengirim pembayaran.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-[10px] font-medium text-muted-foreground">Jumlah rencana pembelian<input type="number" min="0" max="10000" step="1" value={orderQuantity} onChange={(event) => setOrderQuantity(event.target.value)} disabled={productInactive || !modeCanBeSimulated} placeholder="Masukkan jumlah unit" className="h-9 rounded-lg border border-border/70 bg-background px-3 text-xs text-foreground" /></label>
            <label className="grid gap-1 text-[10px] font-medium text-muted-foreground">Estimasi harga beli per unit<input type="number" min="0" step="1000" value={unitCostInput} onChange={(event) => setUnitCostInput(event.target.value)} disabled={productInactive || !modeCanBeSimulated} placeholder="Masukkan harga perolehan" className="h-9 rounded-lg border border-border/70 bg-background px-3 text-xs text-foreground" /></label>
          </div>
          {!modeCanBeSimulated ? <p className="mt-2 text-[10px] text-amber-700 dark:text-amber-300">{effectiveMode === "mixed" ? "Produk ini memiliki varian dengan mode inventaris berbeda. Pilih satu varian agar perhitungan tidak mencampur unit fisik dan stok kuantitas." : "Produk tanpa pelacakan stok tidak dapat dihitung sebagai unit atau kuantitas pembelian dalam simulasi ini."}</p> : <div className="mt-3 grid gap-2 sm:grid-cols-3">{scenarioRows.map((scenario) => {
            const cashAfter = scenarioCurrency === "IDR" && evidence.operational_cash.status === "VERIFIED" && evidence.operational_cash.balance !== null && scenario.cost !== null
              ? evidence.operational_cash.balance - scenario.cost
              : null;
            return <div key={scenario.id} className={cn("rounded-lg border p-2.5", scenario.id === "planned" ? "border-primary/30 bg-primary/[0.035]" : "border-border/70 bg-background")}>
              <p className="text-[10px] font-semibold">{scenario.label}</p>
              <p className="mt-1 text-[9px] text-muted-foreground">{formatNumber(scenario.quantity)} {effectiveMode === "quantity" ? "unit stok" : "unit fisik"}</p>
              <p className="mt-2 text-[9px] text-muted-foreground">Estimasi biaya</p>
              <p className="text-sm font-bold tabular-nums">{scenario.cost === null ? "Isi harga/unit" : formatMoney(scenario.cost, scenarioCurrency)}</p>
              <p className="mt-2 text-[9px] text-muted-foreground">{effectiveMode === "quantity" ? "Stok setelah pembelian" : "Kapasitas serviceable*"}</p>
              <p className="text-xs font-semibold tabular-nums">{formatNumber(scenario.resultingCapacity)}</p>
              <p className="mt-2 text-[9px] text-muted-foreground">Sisa Kas Operasional*</p>
              <p className="text-xs font-semibold tabular-nums">{cashAfter === null ? "Tidak dapat dibandingkan" : formatMoney(cashAfter, "IDR")}</p>
            </div>;
          })}</div>}
          {quantity === 0 && modeCanBeSimulated && !productInactive ? <p className="mt-2 text-[10px] text-muted-foreground">Masukkan jumlah pembelian untuk membandingkan rencana admin dengan ekspansi 2×.</p> : null}
          {evidence.operational_cash.status === "VERIFIED" && scenarioCurrency === "IDR" ? <p className="mt-2 text-[9px] leading-relaxed text-muted-foreground"><Wallet className="mr-1 inline size-3" />Saldo awal {formatMoney(evidence.operational_cash.balance)}. *Asumsi unit diterima lengkap dan langsung siap/menambah stok; belum menghitung kewajiban mengikat, cadangan minimum, biaya tambahan, atau keterlambatan pemasok.</p> : <p className="mt-2 text-[9px] leading-relaxed text-amber-700 dark:text-amber-300"><Wallet className="mr-1 inline size-3" />Saldo kas skenario tidak dibandingkan: {scenarioCurrency !== "IDR" ? "Harga pembelian dan Kas Operasional menggunakan mata uang berbeda." : evidence.operational_cash.note}</p>}
        </section>

        <details className="mt-3 rounded-xl border border-border/70 bg-card p-3">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-[10px] font-semibold"><Info className="size-3.5 text-muted-foreground" />Batasan dan kelengkapan data<ChevronDown className="ml-auto size-3.5 text-muted-foreground" /></summary>
          <div className="mt-2 space-y-2 text-[9px] leading-relaxed text-muted-foreground">
            <p>{evidence.data_quality.historical_utilization_note}</p><p>{evidence.data_quality.package_component_note}</p><p>{evidence.data_quality.booking_pipeline_note}</p><p>{evidence.data_quality.confirmed_inbound_note}</p><p>{evidence.data_quality.operating_cash_note}</p>
          </div>
        </details>
        <p className="mt-2 text-right text-[9px] text-muted-foreground">Analisis dibuat {formatDate(evidence.generated_at)} · zona waktu {evidence.timezone}</p>
      </> : null}
    </div>
  );
}

const availabilityStatusLabel: Record<BookingAvailabilityStatus, string> = {
  ready_now: "Siap sekarang",
  potential_return_may_help: "Potensi kembali membantu",
  other_variants_available: "Varian lain tersedia",
  potential_returns_may_help: "Potensi kembali · varian lain",
  shortage: "Belum mencukupi",
  catalog_unavailable: "Katalog tidak tersedia",
};

function availabilityStatusClass(status: BookingAvailabilityStatus) {
  if (status === "ready_now") return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (status === "potential_return_may_help" || status === "potential_returns_may_help") return "bg-amber-500/10 text-amber-700 dark:text-amber-300";
  if (status === "other_variants_available") return "bg-sky-500/10 text-sky-700 dark:text-sky-300";
  return "bg-rose-500/10 text-rose-700 dark:text-rose-300";
}

function BookingAvailabilityWorkspace({ usahaId }: { usahaId: string }) {
  const [searchDraft, setSearchDraft] = useState("");
  const [pickupDate, setPickupDate] = useState("");
  const [returnDate, setReturnDate] = useState("");
  const [quantityInput, setQuantityInput] = useState("1");
  const [page, setPage] = useState(0);
  const [applied, setApplied] = useState<{ search: string; pickupDate: string; returnDate: string; quantity: number } | null>(null);
  const pageSize = 25;
  const quantity = Number(quantityInput);
  const validQuantity = Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 1_000;
  const validDates = Boolean(pickupDate && returnDate && returnDate >= pickupDate);

  const query = useQuery({
    queryKey: ["akasha-assistant", "booking-availability", usahaId, applied, page],
    queryFn: () => assistantDatabaseApi.predictBookingAvailability(usahaId, {
      search: applied?.search,
      pickupDate: applied!.pickupDate,
      returnDate: applied!.returnDate,
      quantity: applied!.quantity,
      limit: pageSize,
      offset: page * pageSize,
    }),
    enabled: Boolean(usahaId && applied),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  const result = query.data;
  const rows = result?.items ?? [];
  const pageCount = Math.max(1, Math.ceil((result?.pagination.total ?? 0) / pageSize));
  const readyUnitCount = rows.reduce((total, item) => total + item.siap_sekarang, 0);
  const potentialReturnUnitCount = rows.reduce((total, item) => total + item.potensi_kembali_sebelum_pickup, 0);
  const shortageVariantCount = rows.filter((item) => item.status_proyeksi === "shortage").length;

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!validDates || !validQuantity) return;
    setPage(0);
    setApplied({ search: searchDraft.trim(), pickupDate, returnDate, quantity });
  };

  const changePage = (nextPage: number) => setPage(Math.max(0, Math.min(pageCount - 1, nextPage)));

  return (
    <div className="min-h-0 flex-1 overflow-auto px-3 py-3 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="text-sm font-semibold">Prediksi ketersediaan Smart Booking</h2><p className="mt-0.5 text-[10px] text-muted-foreground">Katalog aktif · unit siap · potensi kembali · toleransi Usaha</p></div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/5 px-2.5 py-1 text-[9px] font-semibold text-primary"><Database className="size-3" />SQL / RPC</span>
      </div>

      <form onSubmit={submit} className="mt-3 rounded-xl border border-border/70 bg-card p-3">
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_150px_150px_110px]">
          <label className="grid min-w-0 gap-1 text-[10px] font-medium text-muted-foreground">Barang / varian<input value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)} placeholder="Kosongkan untuk semua barang rental aktif" className="h-9 rounded-lg border border-border/70 bg-background px-3 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" /></label>
          <label className="grid min-w-0 gap-1 text-[10px] font-medium text-muted-foreground">Tanggal pickup<input type="date" required value={pickupDate} onChange={(event) => setPickupDate(event.target.value)} className="h-9 min-w-0 rounded-lg border border-border/70 bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" /></label>
          <label className="grid min-w-0 gap-1 text-[10px] font-medium text-muted-foreground">Tanggal kembali<input type="date" required min={pickupDate || undefined} value={returnDate} onChange={(event) => setReturnDate(event.target.value)} className="h-9 min-w-0 rounded-lg border border-border/70 bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" /></label>
          <label className="grid min-w-0 gap-1 text-[10px] font-medium text-muted-foreground">Jumlah unit<input type="number" required min="1" max="1000" step="1" value={quantityInput} onChange={(event) => setQuantityInput(event.target.value)} className="h-9 min-w-0 rounded-lg border border-border/70 bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" /></label>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[9px] text-muted-foreground">Tanggal diproses pada awal hari dalam zona waktu Usaha. Rentang kembali bersifat inklusif.</p>
          <Button type="submit" size="sm" disabled={!validDates || !validQuantity || query.isFetching} className="h-8 gap-1.5 rounded-lg px-3 text-[10px]"><CalendarDays className="size-3.5" />Prediksi ketersediaan</Button>
        </div>
        {!validDates && (pickupDate || returnDate) ? <p className="mt-2 text-[10px] text-rose-600">Tanggal kembali harus sama dengan atau setelah tanggal pickup.</p> : null}
        {!validQuantity ? <p className="mt-2 text-[10px] text-rose-600">Jumlah unit harus berupa bilangan bulat 1–1.000.</p> : null}
      </form>

      {!applied ? <div className="mt-3 rounded-xl border border-dashed border-border/80 p-5 text-center"><CalendarDays className="mx-auto size-6 text-muted-foreground" /><p className="mt-2 text-xs font-semibold">Tentukan rentang tanggal booking</p><p className="mt-1 text-[10px] text-muted-foreground">Hasil akan membandingkan unit siap sekarang, potensi pengembalian yang sudah melewati toleransi, dan permintaan booking lain yang belum dikonversi.</p></div> : null}
      {query.isPending && applied ? <div className="mt-3 grid gap-2 sm:grid-cols-3"><div className="h-20 animate-pulse rounded-xl bg-muted" /><div className="h-20 animate-pulse rounded-xl bg-muted" /><div className="h-20 animate-pulse rounded-xl bg-muted" /></div> : null}
      {query.error ? <div className="mt-3 rounded-xl border border-destructive/25 bg-destructive/5 p-3 text-xs"><p className="font-semibold text-destructive">Prediksi ketersediaan gagal dimuat.</p><p className="mt-1 text-muted-foreground">{query.error instanceof Error ? query.error.message : "Terjadi kesalahan."}</p><Button variant="outline" size="sm" className="mt-2 h-8 rounded-lg" onClick={() => void query.refetch()}>Coba lagi</Button></div> : null}

      {result ? <>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Produk / varian" value={formatNumber(result.pagination.total)} hint="Katalog aktif & dapat disewa" icon={Package} />
          <Metric label="Unit siap · halaman ini" value={formatNumber(readyUnitCount)} hint="Saldo siap setelah kunci reservasi" icon={CheckCircle2} />
          <Metric label="Potensi kembali · halaman ini" value={formatNumber(potentialReturnUnitCount)} hint="Belum dijamin siap" icon={CalendarClock} />
          <Metric label="Varian kurang · halaman ini" value={formatNumber(shortageVariantCount)} hint="Belum memenuhi jumlah diminta" icon={CircleAlert} />
        </div>

        <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
          <p className="text-[10px] font-semibold text-amber-900 dark:text-amber-200">Potensi pengembalian bukan ketersediaan yang dijamin</p>
          <p className="mt-1 text-[9px] leading-relaxed text-amber-900/80 dark:text-amber-100/80">Sistem hanya menghitung unit yang batas pengembalian + toleransinya tidak melewati awal tanggal pickup. Unit tersebut masih dapat terlambat, belum diserahterimakan, atau belum lolos pemeriksaan. Hanya angka “Siap sekarang” yang dihitung sebagai unit siap; prediksi ini tidak mengunci stok.</p>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[9px] text-muted-foreground">
          <span>{formatNumber(result.pagination.total)} barang/varian · {result.requested.pickup_date} s.d. {result.requested.return_date}</span>
          <span>Toleransi {result.requested.default_tolerance_hours ?? "—"} jam · {result.requested.timezone}</span>
        </div>

        {rows.length ? <>
          <div className="mt-2 space-y-2 sm:hidden">
            {rows.map((item) => <div key={`${item.barang_id}:${item.varian_barang_id ?? "product"}`} className="rounded-xl border border-border/70 bg-card p-3">
              <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="truncate text-xs font-semibold">{item.nama}</p><p className="mt-0.5 truncate text-[9px] text-muted-foreground">{item.varian_nama ? `Varian ${item.varian_nama}` : "Tanpa varian"}</p></div><span className={cn("shrink-0 rounded-full px-2 py-1 text-[9px] font-semibold", availabilityStatusClass(item.status_proyeksi))}>{availabilityStatusLabel[item.status_proyeksi]}</span></div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
                <div><p className="text-muted-foreground">Siap sekarang</p><p className="font-semibold tabular-nums text-emerald-600">{formatNumber(item.siap_sekarang)}</p></div>
                <div><p className="text-muted-foreground">Potensi kembali</p><p className="font-semibold tabular-nums text-amber-700 dark:text-amber-300">{formatNumber(item.potensi_kembali_sebelum_pickup)}</p></div>
                <div><p className="text-muted-foreground">Unit varian</p><p className="font-semibold tabular-nums">{formatNumber(item.total_unit_varian)}</p></div>
                <div><p className="text-muted-foreground">Terkunci reservasi</p><p className="font-semibold tabular-nums">{formatNumber(item.reservasi_terkunci)}</p></div>
                <div><p className="text-muted-foreground">Varian lain siap</p><p className="font-semibold tabular-nums">{formatNumber(item.siap_varian_lain)}</p></div>
                <div><p className="text-muted-foreground">Booking belum dikonversi</p><p className="font-semibold tabular-nums">{formatNumber(item.unconverted_booking_request_count)} · {formatNumber(item.unconverted_booking_requested_quantity)} unit</p></div>
              </div>
              <p className="mt-2 text-[9px] text-muted-foreground">Batas atas bila semua potensi kembali selesai dan lolos pemeriksaan: <span className="font-semibold">{formatNumber(item.batas_atas_setelah_potensi_kembali)}</span>. Bukan jaminan.</p>
            </div>)}
          </div>
          <div className="mt-2 hidden overflow-x-auto rounded-xl border border-border/70 sm:block">
            <table className="w-full min-w-[1000px] text-left text-[10px]">
              <thead className="bg-muted/50 text-muted-foreground"><tr>{["Barang / varian", "Unit", "Siap sekarang", "Potensi kembali", "Reservasi terkunci", "Varian lain siap", "Booking belum dikonversi", "Proyeksi"].map((label) => <th key={label} className="whitespace-nowrap px-2.5 py-2.5 font-medium">{label}</th>)}</tr></thead>
              <tbody>{rows.map((item) => <tr key={`${item.barang_id}:${item.varian_barang_id ?? "product"}`} className="border-t border-border/60 align-middle"><td className="px-2.5 py-2.5"><div><p className="font-semibold">{item.nama}</p><p className="mt-0.5 text-[9px] text-muted-foreground">{item.varian_nama ? `Varian ${item.varian_nama}` : "Tanpa varian"}</p></div></td><td className="px-2.5 py-2.5 tabular-nums">{formatNumber(item.total_unit_varian)}</td><td className="px-2.5 py-2.5 font-semibold tabular-nums text-emerald-600">{formatNumber(item.siap_sekarang)}</td><td className="px-2.5 py-2.5 font-semibold tabular-nums text-amber-700 dark:text-amber-300">{formatNumber(item.potensi_kembali_sebelum_pickup)}</td><td className="px-2.5 py-2.5 tabular-nums">{formatNumber(item.reservasi_terkunci)}</td><td className="px-2.5 py-2.5 tabular-nums">{formatNumber(item.siap_varian_lain)}</td><td className="px-2.5 py-2.5 tabular-nums">{formatNumber(item.unconverted_booking_request_count)} booking · {formatNumber(item.unconverted_booking_requested_quantity)} unit</td><td className="px-2.5 py-2.5"><span className={cn("whitespace-nowrap rounded-full px-2 py-1 text-[9px] font-semibold", availabilityStatusClass(item.status_proyeksi))}>{availabilityStatusLabel[item.status_proyeksi]}</span></td></tr>)}</tbody>
            </table>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 text-[10px] text-muted-foreground">
            <span>Halaman {page + 1} / {pageCount}</span>
            <div className="flex items-center gap-1"><Button variant="outline" size="icon" className="size-8 rounded-lg" disabled={page === 0 || query.isFetching} onClick={() => changePage(page - 1)} aria-label="Halaman sebelumnya"><ChevronLeft className="size-4" /></Button><Button variant="outline" size="icon" className="size-8 rounded-lg" disabled={page + 1 >= pageCount || query.isFetching} onClick={() => changePage(page + 1)} aria-label="Halaman berikutnya"><ChevronRight className="size-4" /></Button></div>
          </div>
        </> : <div className="mt-3 rounded-xl border border-dashed border-border/80 p-5 text-center"><Package className="mx-auto size-6 text-muted-foreground" /><p className="mt-2 text-xs font-semibold">Tidak ada barang rental aktif yang cocok</p><p className="mt-1 text-[10px] text-muted-foreground">Periksa kata kunci, status katalog, mode inventaris, atau kelengkapan data barang.</p></div>}

        <details className="mt-3 rounded-xl border border-border/70 bg-card p-3">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-[10px] font-semibold"><Info className="size-3.5 text-muted-foreground" />Sumber dan batasan prediksi<ChevronDown className="ml-auto size-3.5 text-muted-foreground" /></summary>
          <div className="mt-2 space-y-2 text-[9px] leading-relaxed text-muted-foreground">{result.limitations.map((limitation) => <p key={limitation}>{limitation}</p>)}</div>
        </details>
        <p className="mt-2 text-right text-[9px] text-muted-foreground">Diperbarui {formatDate(result.forecast.as_of)} · tidak ada unit yang dialokasikan</p>
      </> : null}
    </div>
  );
}

export function DatabaseWorkspace({ usahaId }: { usahaId: string }) {
  const [activeTab, setActiveTab] = useState<DatabaseTab>("inventory");
  const tabs = useMemo(() => [
    { id: "inventory" as const, label: "Inventaris", icon: Boxes },
    { id: "procurement" as const, label: "Analisis Pengadaan", icon: ShoppingCart },
    { id: "availability" as const, label: "Prediksi Booking", icon: CalendarDays },
  ], []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b px-3 py-2 sm:px-5" role="tablist" aria-label="Workspace database Akasha">
        {tabs.map((tab) => <button key={tab.id} role="tab" aria-selected={activeTab === tab.id} onClick={() => setActiveTab(tab.id)} className={cn("inline-flex h-9 items-center gap-2 rounded-lg px-3 text-[11px] font-semibold transition-colors", activeTab === tab.id ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted")}><tab.icon className="size-3.5" />{tab.label}</button>)}
      </div>
      {activeTab === "inventory" ? <InventoryWorkspace usahaId={usahaId} /> : activeTab === "procurement" ? <ProcurementWorkspace usahaId={usahaId} /> : <BookingAvailabilityWorkspace usahaId={usahaId} />}
    </div>
  );
}
