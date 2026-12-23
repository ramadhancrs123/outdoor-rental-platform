import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  CalendarClock,
  CircleCheck,
  Package,
  Plus,
  RefreshCw,
  Search,
  SearchCheck,
  Wrench,
  X,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { listInspectionQueue } from "@/features/pemeriksaan";
import { semanticInspectionLabel } from "@/features/pemeriksaan/utils";
import { getMaintenanceOverview, getPerawatanContext, listMaintenanceQueue } from "@/features/perawatan";
import { formatMaintenanceDateTime, semanticMaintenanceLabel } from "@/features/perawatan/utils";
import { paths } from "@/routes/paths";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Data perawatan tidak tersedia.";
}

function sourceLabel(pemeriksaanId: string | null) {
  return pemeriksaanId ? "Pemeriksaan" : "Manual";
}

function queueStatusLabel(item: { status: string; unit_status: string; verification_result: "passed" | "failed" | null }) {
  if (item.status === "completed" && item.verification_result === "failed") return "Tidak Lulus Verifikasi";
  if (item.status === "completed" && item.unit_status === "maintenance" && item.verification_result === null) return "Menunggu Verifikasi";
  return semanticMaintenanceLabel(item.status);
}

function MaintenanceCard({ item }: { item: Awaited<ReturnType<typeof listMaintenanceQueue>>[number] }) {
  const status = queueStatusLabel(item);
  const statusTone = status === "Tidak Lulus Verifikasi"
    ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-300"
    : status === "Menunggu Verifikasi"
      ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-300"
      : item.status === "in_progress"
        ? "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-300"
        : item.status === "completed"
          ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300"
          : "border-primary/20 bg-primary/5 text-primary";

  return (
    <Link
      to={paths.perawatan + "/" + item.perawatan_id}
      data-testid="maintenance-card"
      className="group block min-w-0 rounded-2xl outline-none transition-[transform,box-shadow] duration-150 hover:-translate-y-px hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:translate-y-0"
    >
      <Card className="gap-0 overflow-hidden rounded-2xl border-border/70 bg-card py-0 shadow-[0_1px_3px_rgba(0,0,0,.035)] transition-colors group-hover:border-primary/30">
        <CardContent className="p-3 sm:px-3.5 sm:py-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-300">
              <Wrench className="size-[17px]" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <p className="min-w-0 flex-1 truncate text-[13px] font-bold leading-5 sm:text-sm">
                  {item.barang_nama ?? "Barang tidak ditemukan"}
                </p>
                <Badge className={"h-5 shrink-0 rounded-full border px-2 text-[9px] font-semibold " + statusTone}>
                  {status}
                </Badge>
              </div>
              <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                {item.kode_unit} · {semanticMaintenanceLabel(item.jenis_perawatan)}
              </p>
              <p className="mt-1 truncate text-[11px] leading-4 text-foreground/85">
                {item.deskripsi_pekerjaan || "Pekerjaan belum memiliki deskripsi."}
              </p>
            </div>
            <ArrowRight className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden="true" />
          </div>
          <div className="mt-2.5 flex min-w-0 items-center justify-between gap-2 border-t border-border/60 pt-2 text-[10px]">
            <span className="min-w-0 truncate text-muted-foreground">
              {sourceLabel(item.pemeriksaan_id)} · {formatMaintenanceDateTime(item.created_at)}
            </span>
            <span className="shrink-0 font-semibold tabular-nums text-foreground/85">
              {item.biaya == null ? "Belum ada biaya" : `Rp ${new Intl.NumberFormat("id-ID").format(Number(item.biaya))}`}
            </span>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

function InspectionCard({ item }: { item: Awaited<ReturnType<typeof listInspectionQueue>>[number] }) {
  const inProgress = item.inspection_state === "in_progress";
  const completed = item.inspection_state === "completed";
  const stateLabel = inProgress ? "Sedang diperiksa" : completed ? "Selesai" : "Menunggu";
  const stateTone = inProgress
    ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
    : completed
      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      : "bg-amber-500/10 text-amber-800 dark:text-amber-300";

  return (
    <Card className="gap-0 overflow-hidden rounded-2xl border-border/70 bg-card py-0 shadow-none">
      <CardContent className="p-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-sky-500/10 text-sky-700 dark:text-sky-300">
            <SearchCheck className="size-[17px]" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <p className="min-w-0 flex-1 truncate text-[13px] font-bold">{item.barang_nama ?? "Barang tidak ditemukan"}</p>
              <Badge className={"h-5 shrink-0 rounded-full border-0 px-2 text-[9px] " + stateTone}>{stateLabel}</Badge>
            </div>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
              {item.kode_unit} · {item.varian_nama ?? "Tanpa varian"}
            </p>
            <p className="mt-1 truncate text-[10px] text-muted-foreground">
              {item.nomor_pengembalian} · {item.penyewa_nama ?? "Penyewa tidak ditemukan"}
            </p>
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/60 pt-2">
          <span className="min-w-0 truncate text-[10px] text-muted-foreground">
            {item.latest_hasil ? semanticInspectionLabel(item.latest_hasil) : "Belum diperiksa"}
            {item.latest_keputusan_operasional ? " · " + semanticInspectionLabel(item.latest_keputusan_operasional) : ""}
          </span>
          <Button asChild size="sm" className="h-8 shrink-0 rounded-lg px-2.5 text-[10px]">
            <Link to={paths.pemeriksaan + "/" + item.detail_pengembalian_id}>
              {inProgress ? "Lanjutkan" : completed ? "Lihat" : "Mulai"}
              <ArrowRight className="ml-1 size-3" />
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function PerawatanList() {
  const [search, setSearch] = useState("");
  const [inspectionSearch, setInspectionSearch] = useState("");
  const [status, setStatus] = useState("active");
  const [activeTab, setActiveTab] = useState<"maintenance" | "inspection">("maintenance");

  const context = useQuery({
    queryKey: ["perawatan", "context"],
    queryFn: getPerawatanContext,
    staleTime: 60_000,
  });

  const overview = useQuery({
    queryKey: ["perawatan", "overview", context.data?.usahaId],
    queryFn: () => getMaintenanceOverview(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId),
    staleTime: 15_000,
  });

  const queue = useQuery({
    queryKey: ["perawatan", "queue", context.data?.usahaId, status, search],
    queryFn: () => listMaintenanceQueue(context.data!.usahaId, { status, search }),
    enabled: Boolean(context.data?.usahaId && activeTab === "maintenance"),
    staleTime: 10_000,
  });

  const inspectionQueue = useQuery({
    queryKey: ["perawatan", "inspection-queue", context.data?.usahaId, inspectionSearch],
    queryFn: () => listInspectionQueue(context.data!.usahaId, inspectionSearch),
    enabled: Boolean(context.data?.usahaId && activeTab === "inspection"),
    staleTime: 5_000,
  });

  if (context.isPending) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-12 rounded-xl" />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[66px] rounded-xl" />)}</div>
        <Skeleton className="h-10 rounded-xl" />
        <div className="grid gap-2 md:grid-cols-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}</div>
      </div>
    );
  }

  if (context.error || !context.data) {
    return <Alert variant="destructive"><AlertTitle>Perawatan/Pemeriksaan belum dapat dibuka</AlertTitle><AlertDescription>{errorMessage(context.error)}</AlertDescription></Alert>;
  }

  const inspectionItems = inspectionQueue.data ?? [];
  const maintenanceFilterActive = search.length > 0 || status !== "active";
  const inspectionFilterActive = inspectionSearch.length > 0;

  return (
    <div className="space-y-3.5 pb-24 sm:space-y-4 lg:pb-10">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary"><Wrench className="size-5" /></span>
          <div className="min-w-0">
            <h1 className="text-[22px] font-bold leading-tight tracking-tight sm:text-[25px]">Perawatan</h1>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">Antrean pekerjaan unit</p>
          </div>
        </div>
        {activeTab === "maintenance" ? (
          <Button asChild className="h-9 shrink-0 rounded-xl px-3 text-xs sm:h-10 sm:px-4 sm:text-sm">
            <Link to={paths.perawatan + "/create"}><Plus className="size-4" />Buat Perawatan</Link>
          </Button>
        ) : null}
      </header>

      <div role="group" aria-label="Ringkasan perawatan" className="grid grid-cols-2 gap-2 min-[480px]:grid-cols-4">
        {([
          { label: "Total", value: overview.data?.total, icon: Package, tone: "primary", detail: "Semua catatan" },
          { label: "Terjadwal", value: overview.data?.planned, icon: CalendarClock, tone: "amber", detail: "Menunggu mulai" },
          { label: "Berjalan", value: overview.data?.inProgress, icon: Wrench, tone: "sky", detail: "Sedang dikerjakan" },
          { label: "Selesai kerja", value: overview.data?.completed, icon: CircleCheck, tone: "emerald", detail: "Butuh verifikasi bila perlu" },
        ] as const).map(({ label, value, icon: Icon, tone, detail }) => {
          const toneClass = tone === "amber" ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : tone === "sky" ? "bg-sky-500/10 text-sky-700 dark:text-sky-300" : tone === "emerald" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-primary/10 text-primary";
          const accentClass = tone === "amber" ? "bg-amber-500" : tone === "sky" ? "bg-sky-500" : tone === "emerald" ? "bg-emerald-500" : "bg-primary";
          return (
            <Card key={label} className="relative min-w-0 gap-0 overflow-hidden rounded-2xl border-border/70 bg-card py-0 shadow-[0_1px_3px_rgba(0,0,0,.035)]">
              <span className={"absolute inset-x-0 top-0 h-[2px] " + accentClass} aria-hidden="true" />
              <CardContent className="flex min-h-[83px] items-center gap-2.5 px-3 py-2.5 sm:min-h-[91px] sm:px-3.5">
                <span className={"grid size-9 shrink-0 place-items-center rounded-xl " + toneClass}><Icon className="size-[17px]" aria-hidden="true" /></span>
                <div className="min-w-0">
                  <p className="truncate text-[10px] font-semibold text-muted-foreground sm:text-[11px]">{label}</p>
                  <p className="mt-0.5 text-[21px] font-bold leading-6 tracking-tight tabular-nums sm:text-[23px]">
                    {overview.isPending || overview.isError ? "—" : value ?? 0}
                  </p>
                  <p className="mt-0.5 truncate text-[9px] text-muted-foreground">{detail}</p>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div role="tablist" aria-label="Alur kondisi unit" className="grid w-full grid-cols-2 rounded-2xl border border-border/70 bg-muted/40 p-1 sm:flex sm:w-fit">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "maintenance"}
          onClick={() => setActiveTab("maintenance")}
          className={[
            "flex h-9 items-center justify-center gap-2 rounded-xl px-3 text-[11px] font-semibold transition-colors sm:px-5 sm:text-xs",
            activeTab === "maintenance" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          ].join(" ")}
        >
          <Wrench className="size-4" />Perawatan
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "inspection"}
          onClick={() => setActiveTab("inspection")}
          className={[
            "flex h-9 items-center justify-center gap-2 rounded-xl px-3 text-[11px] font-semibold transition-colors sm:px-5 sm:text-xs",
            activeTab === "inspection" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          ].join(" ")}
        >
          <SearchCheck className="size-4" />Pemeriksaan
        </button>
      </div>

      {activeTab === "maintenance" ? (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id="maintenance-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari barang, kode unit, atau pekerjaan..."
                className="h-10 rounded-xl border-border/70 bg-card pl-10 pr-10 text-xs shadow-none sm:h-11 sm:text-sm"
                autoComplete="off"
              />
              {search ? (
                <Button type="button" variant="ghost" size="icon" className="absolute right-1 top-1/2 size-8 -translate-y-1/2 rounded-full text-muted-foreground" aria-label="Hapus pencarian perawatan" onClick={() => setSearch("")}>
                  <X className="size-4" />
                </Button>
              ) : null}
            </div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger aria-label="Status perawatan" className="h-10 w-full rounded-xl border-border/70 bg-card text-xs shadow-none sm:h-11 sm:w-[190px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Perlu Tindakan</SelectItem>
                <SelectItem value="planned">Direncanakan</SelectItem>
                <SelectItem value="in_progress">Berjalan</SelectItem>
                <SelectItem value="completed">Selesai</SelectItem>
                <SelectItem value="all">Semua Status</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {maintenanceFilterActive ? (
            <div className="flex justify-end">
              <Button type="button" variant="ghost" className="h-7 rounded-full px-2 text-[10px] text-primary" onClick={() => { setSearch(""); setStatus("active"); }}>Reset filter</Button>
            </div>
          ) : null}


          {queue.isPending ? (
            <div className="grid gap-2 md:grid-cols-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[104px] rounded-2xl" />)}</div>
          ) : queue.error ? (
            <Alert variant="destructive">
              <AlertTitle>Daftar perawatan gagal dimuat</AlertTitle>
              <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <span>{errorMessage(queue.error)}</span>
                <Button variant="outline" size="sm" onClick={() => void queue.refetch()}><RefreshCw />Coba lagi</Button>
              </AlertDescription>
            </Alert>
          ) : queue.data.length === 0 ? (
            <Card className="rounded-2xl border-dashed shadow-none">
              <CardContent className="flex min-h-36 flex-col items-center justify-center gap-2 p-5 text-center">
                <div className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary"><Wrench className="size-5" /></div>
                <div>
                  <p className="font-semibold">{status === "all" ? "Tidak ada perawatan yang sesuai" : "Tidak ada perawatan pada status ini"}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Coba ubah pencarian atau filter status.</p>
                </div>
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="flex items-center justify-between px-0.5 text-[10px] text-muted-foreground">
                <span>{queue.data.length} pekerjaan</span>
                <span>Terbaru ditampilkan lebih dahulu</span>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                {queue.data.map((item) => <MaintenanceCard key={item.perawatan_id} item={item} />)}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id="inspection-search-workspace"
                value={inspectionSearch}
                onChange={(e) => setInspectionSearch(e.target.value)}
                placeholder="Cari barang, unit, penyewa, atau pengembalian..."
                className="h-10 rounded-xl border-border/70 bg-card pl-10 pr-10 text-xs shadow-none sm:h-11 sm:text-sm"
                autoComplete="off"
              />
              {inspectionSearch ? (
                <Button type="button" variant="ghost" size="icon" className="absolute right-1 top-1/2 size-8 -translate-y-1/2 rounded-full text-muted-foreground" aria-label="Hapus pencarian pemeriksaan" onClick={() => setInspectionSearch("")}>
                  <X className="size-4" />
                </Button>
              ) : null}
            </div>
          </div>


          {inspectionFilterActive ? (
            <div className="flex items-center justify-between gap-2 px-1 text-xs">
              <span className="text-muted-foreground">Pencarian aktif diterapkan pada antrean pemeriksaan.</span>
              <Button type="button" variant="ghost" className="h-7 rounded-full px-2.5 text-xs text-primary" onClick={() => setInspectionSearch("")}>Reset</Button>
            </div>
          ) : null}

          {inspectionQueue.isPending ? (
            <div className="grid gap-2.5 md:grid-cols-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-44 rounded-[20px]" />)}</div>
          ) : inspectionQueue.error ? (
            <Alert variant="destructive">
              <AlertTitle>Antrean pemeriksaan gagal dimuat</AlertTitle>
              <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <span>{errorMessage(inspectionQueue.error)}</span>
                <Button variant="outline" size="sm" onClick={() => void inspectionQueue.refetch()}><RefreshCw />Coba lagi</Button>
              </AlertDescription>
            </Alert>
          ) : inspectionItems.length === 0 ? (
            <Card className="rounded-2xl border-dashed">
              <CardContent className="flex min-h-56 flex-col items-center justify-center gap-3 p-6 text-center">
                <div className="grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary"><SearchCheck className="size-6" /></div>
                <div>
                  <p className="font-semibold">Tidak ada unit yang menunggu pemeriksaan</p>
                  <p className="mt-1 text-xs text-muted-foreground">Unit masuk ke antrean setelah proses pengembalian.</p>
                </div>
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="px-0.5 text-[10px] text-muted-foreground">{inspectionItems.length} unit dalam antrean pemeriksaan</div>
              <div className="grid gap-2 md:grid-cols-2">
                {inspectionItems.map((item) => <InspectionCard key={item.detail_pengembalian_id} item={item} />)}
              </div>
            </>
          )}
        </div>
      )}

    </div>
  );
}
