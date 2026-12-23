import { useQuery } from "@tanstack/react-query";
import { Building2, ChevronRight, Mail, Phone, Plus, RefreshCw, Search, X } from "lucide-react";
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
  listSuppliers,
  type SupplierListItem,
  supplierStatusLabel,
  supplierStatusVariant,
  formatProcurementDate,
} from "@/features/pemasok";
import { paths } from "@/routes/paths";

const PAGE_SIZE = DEFAULT_PURCHASE_LIST_FILTERS.pageSize;

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Data pemasok gagal dimuat.";
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "PS";
}

export function SupplierList() {
  const [search, setSearch] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");

  const context = useQuery({
    queryKey: ["pemasok", "context"],
    queryFn: getPemasokContext,
    staleTime: 60_000,
  });

  const suppliers = useQuery({
    queryKey: ["pemasok", "suppliers", context.data?.usahaId, submittedSearch, statusFilter, page],
    queryFn: () => listSuppliers(context.data!.usahaId, submittedSearch, page, PAGE_SIZE, statusFilter),
    enabled: Boolean(context.data?.usahaId),
  });

  const visibleSuppliers = suppliers.data?.suppliers ?? [];

  const totalPages = useMemo(
    () => Math.max(1, Math.ceil((suppliers.data?.total ?? 0) / PAGE_SIZE)),
    [suppliers.data?.total],
  );

  const applySearch = () => {
    setPage(1);
    setSubmittedSearch(search.trim());
  };

  if (context.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 rounded-2xl" />
        <Skeleton className="h-12 rounded-2xl" />
        <div className="grid gap-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}</div>
      </div>
    );
  }

  if (context.error || !context.data) {
    return <Alert variant="destructive"><AlertTitle>Pemasok belum dapat dibuka</AlertTitle><AlertDescription>{errorMessage(context.error)}</AlertDescription></Alert>;
  }

  return (
    <div className="space-y-3.5 pb-24 lg:space-y-4 lg:pb-8">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary"><Building2 className="size-5" /></span>
          <div className="min-w-0">
            <h1 className="text-[22px] font-bold leading-tight tracking-tight sm:text-[25px]">Pemasok</h1>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">Data penyedia barang</p>
          </div>
        </div>
        <Button asChild className="h-9 shrink-0 rounded-xl px-3 text-xs sm:h-10 sm:px-4 sm:text-sm">
          <Link to={paths.pemasok + "/create"}><Plus className="size-4" /> <span>Tambah Pemasok</span></Link>
        </Button>
      </header>

      <div className="flex flex-col gap-2">
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); applySearch(); }}>
          <label className="relative min-w-0 flex-1" htmlFor="supplier-search">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              id="supplier-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari nama, telepon, atau email..."
              className="h-10 rounded-xl border-border/70 bg-card pl-9 pr-9 text-xs shadow-none sm:text-sm"
              autoComplete="off"
            />
            {search ? <button type="button" aria-label="Hapus pencarian" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-muted" onClick={() => { setSearch(""); setSubmittedSearch(""); setPage(1); }}><X className="size-3.5" /></button> : null}
          </label>
          <Button type="submit" className="h-10 shrink-0 rounded-xl px-3 text-xs">Cari</Button>
        </form>
        <div className="flex gap-1.5 overflow-x-auto pb-0.5" role="tablist" aria-label="Filter status pemasok">
          {[
            ["all", "Semua"],
            ["active", "Aktif"],
            ["inactive", "Tidak Aktif"],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={statusFilter === value}
              onClick={() => { setStatusFilter(value as typeof statusFilter); setPage(1); }}
              className={[
                "h-8 shrink-0 rounded-full border px-3 text-[10px] font-semibold transition-colors sm:text-[11px]",
                statusFilter === value ? "border-primary bg-primary text-primary-foreground" : "border-border/70 bg-card text-muted-foreground",
              ].join(" ")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {suppliers.isPending ? (
        <div className="grid gap-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}</div>
      ) : suppliers.error ? (
        <Alert variant="destructive">
          <AlertTitle>Data pemasok belum dapat ditampilkan</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>{errorMessage(suppliers.error)}</p>
            <Button variant="outline" size="sm" onClick={() => void suppliers.refetch()}><RefreshCw />Coba lagi</Button>
          </AlertDescription>
        </Alert>
      ) : visibleSuppliers.length === 0 ? (
        <Card className="rounded-2xl border-dashed shadow-none">
          <CardContent className="flex min-h-40 flex-col items-center justify-center gap-2.5 p-5 text-center">
            <div className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary"><Building2 className="size-5" /></div>
            <div>
              <h2 className="font-semibold">{statusFilter === "all" ? "Belum ada pemasok" : "Tidak ada pemasok pada filter ini"}</h2>
              <p className="mt-1 max-w-md text-xs leading-5 text-muted-foreground">Tidak ada data yang cocok dengan pencarian atau filter ini.</p>
            </div>
            <Button asChild size="sm" className="h-9 rounded-xl"><Link to={paths.pemasok + "/create"}><Plus />Tambah Pemasok</Link></Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="mb-1 flex items-center justify-between px-0.5 text-[10px] text-muted-foreground"><span>{suppliers.data?.total ?? 0} pemasok</span><span>{page}/{totalPages}</span></div>
          <div className="grid gap-2 md:hidden">
            {visibleSuppliers.map((supplier: SupplierListItem) => (
              <Link key={supplier.pemasok_id} to={paths.pemasok + "/" + supplier.pemasok_id} className="block">
                <Card className="rounded-2xl border-border/70 shadow-[0_1px_3px_rgba(0,0,0,.035)] transition-colors hover:border-primary/25">
                  <CardContent className="space-y-2.5 p-3">
                    <div className="flex items-start gap-3">
                      <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted text-xs font-bold text-muted-foreground">{initials(supplier.nama)}</div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <h2 className="truncate text-[13px] font-semibold">{supplier.nama}</h2>
                          <Badge variant={supplierStatusVariant(supplier.status)} className="shrink-0 rounded-full px-2 py-0.5 text-[11px]">{supplierStatusLabel(supplier.status)}</Badge>
                        </div>
                        <div className="mt-1.5 flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
                          {supplier.nomor_telepon ? <p className="flex min-w-0 items-center gap-1.5"><Phone className="size-3 shrink-0" />{supplier.nomor_telepon}</p> : null}
                          {supplier.email ? <p className="flex min-w-0 items-center gap-1.5"><Mail className="size-3 shrink-0" /><span className="truncate">{supplier.email}</span></p> : null}
                          {!supplier.nomor_telepon && !supplier.email ? <span>Kontak belum dicatat</span> : null}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2 text-[10px] text-muted-foreground">
                      <span>{supplier.purchase_count} pembelian</span>
                      <span>Terakhir {formatProcurementDate(supplier.last_purchase_at)}</span>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>

          <div className="hidden overflow-hidden rounded-2xl border bg-card shadow-sm md:block">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/35 text-left">
                <tr><th className="px-5 py-3 font-medium">Pemasok</th><th className="px-5 py-3 font-medium">Kontak</th><th className="px-5 py-3 font-medium">Status</th><th className="px-5 py-3 font-medium">Pembelian</th><th className="px-5 py-3 font-medium">Terakhir</th><th className="px-5 py-3 text-right font-medium">Aksi</th></tr>
              </thead>
              <tbody>
                {visibleSuppliers.map((supplier) => (
                  <tr key={supplier.pemasok_id} className="border-b last:border-0">
                    <td className="px-5 py-4"><div className="flex items-center gap-3"><div className="grid size-9 place-items-center rounded-full bg-muted text-xs font-bold">{initials(supplier.nama)}</div><div><p className="font-semibold">{supplier.nama}</p><p className="text-xs text-muted-foreground">{supplier.email ?? "-"}</p></div></div></td>
                    <td className="px-5 py-4">{supplier.nomor_telepon ?? "-"}</td>
                    <td className="px-5 py-4"><Badge variant={supplierStatusVariant(supplier.status)} className="rounded-full">{supplierStatusLabel(supplier.status)}</Badge></td>
                    <td className="px-5 py-4">{supplier.purchase_count}</td>
                    <td className="px-5 py-4">{formatProcurementDate(supplier.last_purchase_at)}</td>
                    <td className="px-5 py-4 text-right"><Button asChild size="sm" variant="outline" className="rounded-xl"><Link to={paths.pemasok + "/" + supplier.pemasok_id}><ChevronRight />Buka</Link></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3 text-[10px] sm:text-xs">
            <span className="min-w-0 truncate text-muted-foreground">Halaman {page} dari {totalPages}</span>
            <div className="flex shrink-0 gap-1.5"><Button variant="outline" size="sm" className="h-8 rounded-lg px-2.5 text-[10px]" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>Sebelumnya</Button><Button variant="outline" size="sm" className="h-8 rounded-lg px-2.5 text-[10px]" disabled={page >= totalPages} onClick={() => setPage((current) => current + 1)}>Berikutnya</Button></div>
          </div>
        </>
      )}
    </div>
  );
}
