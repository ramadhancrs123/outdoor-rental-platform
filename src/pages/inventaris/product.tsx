import type { LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  FileText,
  History,
  ImagePlus,
  MapPin,
  PackageCheck,
  PackageOpen,
  Plus,
  Search,
  Settings2,
  Tag,
} from "lucide-react";
import { Link, useParams } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InventoryPriceCorrectionDialog } from "@/components/inventaris/inventory-price-correction-dialog";
import {
  formatInventoryDateTime,
  inventoryEventLabel,
  inventoryStatusLabel,
  inventoryUnitDisplayLabel,
  getInventoryProductDetail,
  listInventoryUnitMediaForUnits,
  listInventoryUnits,
  type InventoryListFilters,
  type InventoryProductDetail as InventoryProductDetailType,
  type InventoryUnit,
  type InventoryUnitMedia,
} from "@/features/inventaris";
import { paths } from "@/routes/paths";

type DetailTab = "info" | "units" | "history";

function ProductDetailSkeleton() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4" aria-busy="true">
      <div className="h-10 w-52 animate-pulse rounded-xl bg-muted" />
      <div className="h-64 animate-pulse rounded-[28px] bg-muted" />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="h-60 animate-pulse rounded-[24px] bg-muted lg:col-span-2" />
        <div className="h-60 animate-pulse rounded-[24px] bg-muted" />
      </div>
    </div>
  );
}

function statusTone(status: string) {
  if (status === "ready") return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/20 dark:text-emerald-300";
  if (status === "rented") return "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/50 dark:bg-sky-950/20 dark:text-sky-300";
  if (status === "damaged" || status === "lost" || status === "inspection_pending" || status === "maintenance") {
    return "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-300";
  }
  return "border-border bg-muted text-muted-foreground";
}

type InventoryVariantUnitGroup = {
  key: string;
  label: string;
  units: InventoryUnit[];
};

function groupInventoryUnitsByVariant(
  units: InventoryUnit[],
  variants: InventoryProductDetailType["variants"],
): InventoryVariantUnitGroup[] {
  const variantNames = new Map(variants.map((variant) => [variant.varian_barang_id, variant.nama]));
  const groups = new Map<string, InventoryVariantUnitGroup>();

  for (const unit of units) {
    const key = unit.varian_barang_id ?? "without-variant";
    const label = unit.varian_barang_id
      ? unit.varian?.nama ?? variantNames.get(unit.varian_barang_id) ?? "Varian tidak tersedia"
      : "Tanpa varian";
    const existing = groups.get(key);

    if (existing) {
      existing.units.push(unit);
    } else {
      groups.set(key, { key, label, units: [unit] });
    }
  }

  const variantOrder = new Map(variants.map((variant, index) => [variant.varian_barang_id, index]));

  return Array.from(groups.values()).sort((a, b) => {
    if (a.key === "without-variant") return 1;
    if (b.key === "without-variant") return -1;
    return (variantOrder.get(a.key) ?? Number.MAX_SAFE_INTEGER)
      - (variantOrder.get(b.key) ?? Number.MAX_SAFE_INTEGER);
  });
}

function UnitCompactRow({
  unit,
  productName,
  physicalPhoto,
  variantPhoto,
  productPhoto,
}: {
  unit: InventoryUnit;
  productName: string;
  physicalPhoto?: InventoryUnitMedia;
  variantPhoto?: string;
  productPhoto?: string;
}) {
  const displayName = [unit.barang?.nama || productName, unit.varian?.nama].filter(Boolean).join(" · ");
  const [photoIndex, setPhotoIndex] = useState(0);
  const photoCandidates = [physicalPhoto?.signed_url, variantPhoto, productPhoto].filter((url): url is string => Boolean(url));
  const photoUrl = photoCandidates[photoIndex] ?? null;
  const photoCandidateKey = photoCandidates.join("|");
  useEffect(() => setPhotoIndex(0), [unit.unit_barang_id, photoCandidateKey]);
  const photoSourceLabel = !photoUrl
    ? null
    : photoUrl === physicalPhoto?.signed_url
      ? "Foto unit"
      : photoUrl === variantPhoto
        ? "Foto varian"
        : "Foto barang";

  return (
    <Link
      to={paths.inventaris + "/" + unit.unit_barang_id}
      className="group box-border flex w-full max-w-full min-w-0 items-center gap-2.5 overflow-hidden rounded-xl border border-border/70 bg-card px-3 py-2.5 outline-none transition hover:bg-accent/25 focus-visible:ring-2 focus-visible:ring-ring sm:gap-3 sm:rounded-2xl sm:px-3.5 sm:py-3"
    >
      <div className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-primary/[0.055] text-primary sm:size-12 sm:rounded-xl">
        {photoUrl ? <img src={photoUrl} alt={photoSourceLabel + " " + displayName} className="size-full object-cover" onError={() => setPhotoIndex((index) => index + 1)} /> : <Boxes className="size-5" aria-hidden="true" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-semibold leading-5">{displayName}</p>
        <p className="mt-0.5 break-all text-[10px] leading-4 text-muted-foreground">{inventoryUnitDisplayLabel(unit.kode_unit)} · <span className="font-mono">Kode: {unit.kode_unit}</span></p>
        {photoSourceLabel ? <p className="mt-0.5 hidden text-[10px] text-muted-foreground sm:block">{photoSourceLabel}</p> : null}
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground sm:mt-1.5 sm:gap-y-1.5 sm:text-xs">
          <Badge className={"shrink-0 rounded-full border px-2.5 py-1 text-[11px] " + statusTone(unit.status)}>
            {inventoryStatusLabel(unit.status)}
          </Badge>
          <span className="inline-flex min-w-0 items-center gap-1.5 break-words [overflow-wrap:anywhere]">
            <MapPin className="size-3.5 shrink-0" />
            {unit.lokasi?.nama ?? "Lokasi belum ditentukan"}
          </span>
          <span className="inline-flex min-w-0 items-center gap-1.5 break-words [overflow-wrap:anywhere]">
            <CircleAlert className="size-3.5 shrink-0" />
            {unit.kondisi_ringkas ?? "Kondisi belum dicatat"}
          </span>
        </div>
      </div>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}

function VariantUnitGroups({
  units,
  variants,
  productName,
  productId,
  unitMediaById,
  productPhoto,
  showUnitCounts = true,
  allowAddUnit = true,
}: {
  units: InventoryUnit[];
  variants: InventoryProductDetailType["variants"];
  productName: string;
  productId: string;
  unitMediaById: Map<string, InventoryUnitMedia>;
  productPhoto?: string;
  showUnitCounts?: boolean;
  allowAddUnit?: boolean;
}) {
  const groups = groupInventoryUnitsByVariant(units, variants);
  const variantById = new Map(variants.map((variant) => [variant.varian_barang_id, variant]));

  return (
    <div className="w-full min-w-0 space-y-4">
      {groups.map((group) => (
        <section key={group.key} aria-label={"Varian " + group.label} className="w-full min-w-0 space-y-2">
          <div className="flex min-w-0 flex-col gap-2 border-b border-border/60 pb-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold">{group.label}</h3>
              <p className="text-xs text-muted-foreground">{productName}</p>
            </div>
            <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:shrink-0 sm:justify-end">
              {showUnitCounts ? (
                <Badge variant="outline" className="rounded-full tabular-nums">{group.units.length} ditampilkan</Badge>
              ) : null}
              {allowAddUnit ? (
                <Button asChild size="sm" variant="outline" className="h-8 rounded-lg px-2.5 text-[11px]">
                  <Link to={paths.inventarisCreate + "?barangId=" + productId + (group.key === "without-variant" ? "" : "&varianBarangId=" + group.key)}>
                    <Plus className="size-3.5" />Tambah
                  </Link>
                </Button>
              ) : null}
            </div>
          </div>
          <div className="grid gap-2.5">
            {group.units.map((unit) => {
              const unitPhoto = unitMediaById.get(unit.unit_barang_id);
              const variant = unit.varian_barang_id ? variantById.get(unit.varian_barang_id) : undefined;
              const variantPhoto = variant?.media?.find((media) => media.is_cover)?.url ?? variant?.media?.[0]?.url;
              return (
                <UnitCompactRow
                  key={unit.unit_barang_id}
                  unit={unit}
                  productName={productName}
                  physicalPhoto={unitPhoto}
                  variantPhoto={variantPhoto}
                  productPhoto={productPhoto}
                />
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

function ProductActivityTimeline({ detail }: { detail: InventoryProductDetailType }) {
  if (!detail.recentHistory.length) {
    return (
      <Card className="shadow-none">
        <CardContent className="flex min-h-32 items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
          <History className="size-5" />
          Belum ada aktivitas unit untuk barang ini.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="relative space-y-1">
      {detail.recentHistory.map((item, index) => (
        <div key={item.riwayat_unit_id} className="relative flex gap-3">
          <div className="relative flex w-7 shrink-0 justify-center">
            <span className="z-10 mt-3 size-2.5 rounded-full border-2 border-background bg-primary" />
            {index < detail.recentHistory.length - 1 ? <span className="absolute top-5 h-full w-px bg-border" /> : null}
          </div>
          <Card className="mb-3 min-w-0 flex-1 shadow-none">
            <CardContent className="space-y-1.5 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="rounded-full">{inventoryEventLabel(item.jenis_kejadian)}</Badge>
                <span className="text-xs text-muted-foreground">{formatInventoryDateTime(item.terjadi_at)}</span>
              </div>
              <p className="text-sm font-semibold">{inventoryUnitDisplayLabel(item.unit_kode)}</p>
              <p className="font-mono text-[10px] text-muted-foreground">Kode unit: {item.unit_kode}</p>
              <p className="text-sm text-muted-foreground">
                {item.status_sebelum || "—"} → {item.status_sesudah || "—"}
              </p>
              {item.catatan ? <p className="text-xs leading-5 text-muted-foreground">{item.catatan}</p> : null}
            </CardContent>
          </Card>
        </div>
      ))}
    </div>
  );
}

export function InventoryProductShow() {
  const { id } = useParams<{ id: string }>();
  const [tab, setTab] = useState<DetailTab>("info");
  const [unitSearch, setUnitSearch] = useState("");
  const [unitFilter, setUnitFilter] = useState<"all" | "ready" | "rented" | "attention">("all");
  const [unitVariantFilter, setUnitVariantFilter] = useState("all");
  const [unitPage, setUnitPage] = useState(1);
  const [unitPageSize, setUnitPageSize] = useState(10);

  const context = useQuery({
    queryKey: ["inventaris", "context"],
    queryFn: async () => {
      const mod = await import("@/features/inventaris");
      return mod.getInventarisContext();
    },
    staleTime: 60_000,
  });

  const detail = useQuery({
    queryKey: ["inventaris", "product", context.data?.usahaId, id],
    queryFn: () => getInventoryProductDetail(context.data!.usahaId, id!),
    enabled: Boolean(context.data?.usahaId && id),
    staleTime: 30_000,
  });

  const productIsActive = detail.data?.product.status === "active";

  const unitQueryFilters = useMemo<InventoryListFilters>(() => ({
    search: unitSearch,
    status: unitFilter === "ready" ? "ready" : unitFilter === "rented" ? "rented" : "all",
    barangId: id ?? "all",
    varianBarangId: unitVariantFilter,
    locationId: "all",
    availabilityContext: unitFilter === "attention" ? "attention" : "all",
    sort: "updated_desc",
    page: unitPage,
    pageSize: unitPageSize,
  }), [id, unitFilter, unitPage, unitPageSize, unitSearch, unitVariantFilter]);

  const units = useQuery({
    queryKey: ["inventaris", "product-units", context.data?.usahaId, productIsActive, unitQueryFilters],
    queryFn: () => listInventoryUnits(
      context.data!.usahaId,
      unitQueryFilters,
      productIsActive ? { excludeUnitStatuses: ["inactive", "sold"] } : {},
    ),
    enabled: Boolean(context.data?.usahaId && id && detail.data && tab === "units"),
    placeholderData: (previous) => previous,
    staleTime: 15_000,
  });

  const unitTotalPages = Math.max(1, Math.ceil((units.data?.total ?? 0) / unitPageSize));
  const safeUnitPage = Math.min(unitPage, unitTotalPages);
  const visibleUnits = useMemo(() => units.data?.units ?? [], [units.data?.units]);
  const photoUnits = useMemo(
    () => tab === "units" ? visibleUnits : detail.data?.units.units ?? [],
    [tab, visibleUnits, detail.data?.units.units],
  );
  const photoUnitIds = useMemo(() => photoUnits.map((unit) => unit.unit_barang_id), [photoUnits]);
  const unitPhotos = useQuery({
    queryKey: ["inventaris", "unit-media-batch", context.data?.usahaId, photoUnitIds],
    queryFn: () => listInventoryUnitMediaForUnits(context.data!.usahaId, photoUnitIds),
    enabled: Boolean(context.data?.usahaId && photoUnitIds.length),
    staleTime: 30_000,
  });
  const unitMediaById = useMemo(() => {
    const map = new Map<string, InventoryUnitMedia>();
    for (const media of unitPhotos.data ?? []) {
      if (!map.has(media.unit_barang_id)) map.set(media.unit_barang_id, media);
    }
    return map;
  }, [unitPhotos.data]);

  if (context.isPending || detail.isPending) return <ProductDetailSkeleton />;

  if (context.error || detail.error || !detail.data || !context.data) {
    return (
      <div className="space-y-4">
        <Button asChild variant="ghost" className="-ml-3 rounded-xl">
          <Link to={paths.inventaris}><ArrowLeft />Kembali ke Inventaris</Link>
        </Button>
        <Alert variant="destructive">
          <AlertTitle>Detail barang Inventaris belum tersedia</AlertTitle>
          <AlertDescription>{context.error?.message ?? detail.error?.message ?? "Barang tidak ditemukan."}</AlertDescription>
        </Alert>
      </div>
    );
  }

  const data = detail.data;
  const { product, summary } = data;
  const activeMedia = data.media.filter((media) => media.status === "valid" || media.status === "active");
  const cover = activeMedia.find((media) => media.is_cover) ?? activeMedia[0] ?? null;
  const attentionSummary = [
    ["Pemeriksaan", summary.inspection_pending_unit],
    ["Perawatan", summary.maintenance_unit],
    ["Rusak", summary.damaged_unit],
    ["Hilang", summary.lost_unit],
  ] as const;

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl space-y-4 overflow-x-clip pb-20 sm:space-y-5 lg:pb-10">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Button asChild variant="ghost" size="icon" className="-ml-2 size-9 rounded-xl" aria-label="Kembali ke Inventaris">
            <Link to={paths.inventaris}><ArrowLeft /></Link>
          </Button>
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">Detail Inventaris</p>
            <h1 className="truncate text-[20px] font-bold tracking-tight">{product.nama}</h1>
            <p className="truncate text-sm text-muted-foreground">{product.kategori?.nama ?? "Tanpa kategori"}</p>
          </div>
        </div>
        <Button asChild variant="outline" className="h-9 shrink-0 rounded-xl px-3 text-xs">
          <Link to={paths.katalog + "/show/" + product.barang_id}>
            <Tag />
            Katalog
          </Link>
        </Button>
      </header>

      <Card className="overflow-hidden rounded-[26px] border-border/70 shadow-[0_2px_8px_rgba(0,0,0,0.04)]">
        <CardContent className="p-3.5 sm:p-5">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-stretch">
            <div className="flex min-w-0 gap-4">
              <div className="relative size-28 shrink-0 overflow-hidden rounded-2xl bg-muted sm:size-36">
                {cover?.url || summary.cover_url ? (
                  <img
                    src={cover?.url ?? summary.cover_url ?? ""}
                    alt={product.nama}
                    className="size-full object-cover"
                  />
                ) : (
                  <div className="grid size-full place-items-center text-primary/70">
                    <ImagePlus className="size-9" />
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start gap-2">
                  <h2 className="min-w-0 flex-1 text-xl font-bold tracking-tight sm:text-2xl">{product.nama}</h2>
                  <Badge variant={product.status === "active" ? "default" : "secondary"} className="rounded-full px-3 py-1">
                    {product.status === "active" ? "Aktif" : "Nonaktif"}
                  </Badge>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Badge variant="secondary" className="rounded-full px-2.5 py-1 text-[11px]">
                    {product.kategori?.nama ?? "Tanpa kategori"}
                  </Badge>
                  {productIsActive ? (
                    <Badge variant="outline" className="rounded-full px-2.5 py-1 text-[11px]">
                      {summary.variant_count} varian
                    </Badge>
                  ) : null}
                  {productIsActive && summary.attention_unit > 0 ? (
                    <Badge variant="outline" className="rounded-full border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-300">
                      {summary.attention_unit} perlu perhatian
                    </Badge>
                  ) : null}
                </div>
              </div>
            </div>

            {productIsActive ? (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-2">
                {[
                  { label: "Total Unit Aktif", value: summary.total_unit, Icon: PackageOpen, bg: "bg-muted/30" },
                  { label: "Siap disewakan", value: summary.ready_unit, Icon: CheckCircle2, bg: "bg-emerald-50/55 dark:bg-emerald-950/15" },
                  { label: "Disewa", value: summary.rented_unit, Icon: CalendarClock, bg: "bg-sky-50/55 dark:bg-sky-950/15" },
                  { label: "Booking", value: summary.booking_unit, Icon: CalendarClock, bg: "bg-orange-50/65 dark:bg-orange-950/20" },
                  { label: "Perhatian", value: summary.attention_unit, Icon: CircleAlert, bg: "bg-amber-50/55 dark:bg-amber-950/15" },
                ].map(({ label, value, Icon, bg }) => {
                  const IconComponent = Icon as LucideIcon;
                  return (
                    <div key={String(label)} className={"rounded-2xl px-3.5 py-3 " + bg}>
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <IconComponent className="size-3.5" />
                        {label}
                      </div>
                      <p className="mt-1 text-lg font-bold">{value as number}</p>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed bg-muted/20 px-3.5 py-3 text-xs leading-5 text-muted-foreground">
                Barang nonaktif. Unit dan riwayat tetap tersimpan, tetapi tidak masuk ke KPI atau total inventaris aktif.
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <nav className="sticky top-2 z-20 grid grid-cols-3 rounded-2xl border border-border/80 bg-background/95 p-1 shadow-sm backdrop-blur" aria-label="Bagian detail barang Inventaris">
        {([
          ["info", "Informasi", FileText],
          ["units", "Unit", Boxes],
          ["history", "Riwayat", History],
        ] as const).map(([value, label, Icon]) => (
          <button
            key={value}
            type="button"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={[
              "flex h-10 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition",
              tab === value ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            ].join(" ")}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
      </nav>

      {tab === "info" ? (
        <div className="grid w-full min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-4">
            <Card className="rounded-[22px] border-border/70 shadow-none">
              <CardHeader className="p-4 pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Tag className="size-5 text-primary" />
                  Informasi Utama
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5 p-4 pt-0">
                {[
                  ["Nama Barang", product.nama],
                  ["Kategori", product.kategori?.nama ?? "Tanpa kategori"],
                  ["Status Katalog", product.status === "active" ? "Aktif" : "Nonaktif"],
                  ["Visibilitas", product.is_public ? "Publik" : "Internal"],
                  ["Jumlah Unit", productIsActive ? summary.total_unit + " unit fisik" : "Tidak masuk total inventaris aktif"],
                  ["Terakhir Diperbarui", formatInventoryDateTime(product.updated_at)],
                ].map(([label, value], index) => (
                  <div
                    key={label}
                    className={[
                      "grid min-w-0 grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] items-start gap-2 rounded-xl px-2.5 py-2.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:items-center sm:gap-3 sm:px-3",
                      index % 2 === 0 ? "bg-muted/20" : "bg-background",
                    ].join(" ")}
                  >
                    <span className="min-w-0 text-[11px] leading-5 text-muted-foreground sm:text-xs">{label}</span>
                    <span className="min-w-0 break-words text-xs font-medium leading-5 [overflow-wrap:anywhere] sm:text-sm">{value}</span>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="rounded-[22px] border-border/70 shadow-none">
              <CardHeader className="p-4 pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <ImagePlus className="size-5 text-primary" />
                  Media Produk
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0">
                {activeMedia.length ? (
                  <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-5">
                    {activeMedia.map((media) => (
                      <img
                        key={media.barang_media_id}
                        src={media.url}
                        alt={product.nama}
                        className={"aspect-square w-full rounded-2xl object-cover " + (media.is_cover ? "ring-2 ring-primary ring-offset-2" : "")}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                    Belum ada media produk di Katalog.
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="min-w-0 space-y-4">
            {productIsActive ? (
            <Card className="min-w-0 overflow-hidden rounded-[22px] border-border/70 shadow-none">
              <CardHeader className="p-4 pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <PackageCheck className="size-5 text-primary" />
                  Kesiapan Inventaris
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5 p-4 pt-0">
                <div className="rounded-2xl bg-emerald-50/55 p-3.5 dark:bg-emerald-950/15">
                  <p className="text-xs text-muted-foreground">Siap disewakan</p>
                  <p className="mt-1 text-2xl font-bold">{summary.ready_unit}</p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    Kondisi fisik unit siap. Ketersediaan pada tanggal sewa tetap perlu diperiksa melalui Reservasi atau Penyewaan.
                  </p>
                </div>
                <div className="rounded-2xl bg-amber-50/55 p-3.5 dark:bg-amber-950/15">
                  <p className="text-xs text-muted-foreground">Perlu perhatian</p>
                  <p className="mt-1 text-2xl font-bold">{summary.attention_unit}</p>
                  <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                    {attentionSummary.map(([label, value]) => (
                      <div key={label} className="flex items-center justify-between gap-3">
                        <span>{label}</span>
                        <span className="font-semibold text-foreground">{value}</span>
                      </div>
                    ))}
                  </div>
                </div>
                {summary.inactive_unit > 0 ? (
                  <div className="rounded-2xl border bg-muted/25 p-3.5 text-xs leading-5 text-muted-foreground">
                    {summary.inactive_unit} unit nonaktif tidak dihitung ke stok aktif. Identitas dan riwayat tetap tersimpan.
                  </div>
                ) : null}
              </CardContent>
            </Card>
            ) : (
              <Card className="rounded-[22px] border-dashed shadow-none">
                <CardContent className="flex items-start gap-3 p-4 text-xs leading-5 text-muted-foreground">
                  <PackageCheck className="mt-0.5 size-5 shrink-0" />
                  <p>Status barang nonaktif. Ringkasan kesiapan unit tidak dimasukkan ke total inventaris aktif.</p>
                </CardContent>
              </Card>
            )}

            <Card className="rounded-[22px] border-primary/15 bg-primary/[0.025] shadow-none">
              <CardContent className="space-y-3 p-4">
                <div className="flex items-start gap-3">
                  <Settings2 className="mt-0.5 size-5 shrink-0 text-primary" />
                  <div>
                    <p className="font-semibold">Pengelolaan Unit</p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      Status, lokasi, kondisi, kesiapan, dan foto dicatat pada masing-masing unit. Nama dan varian barang dikelola melalui Katalog.
                    </p>
                  </div>
                </div>
                {productIsActive ? (
                  <Button asChild className="w-full rounded-xl">
                    <Link to={paths.inventaris + "?mode=units&barangId=" + product.barang_id}>
                      Lihat Semua Unit
                      <ArrowRight />
                    </Link>
                  </Button>
                ) : (
                  <Button type="button" className="w-full rounded-xl" onClick={() => setTab("units")}>
                    Lihat Unit Tersimpan
                    <ArrowRight />
                  </Button>
                )}
              </CardContent>
            </Card>

            <Card className="rounded-[22px] border-border/70 shadow-none">
              <CardHeader className="flex flex-col gap-2 p-3 pb-3 sm:flex-row sm:items-center sm:justify-between sm:p-4 sm:pb-3">
                <div className="min-w-0">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Boxes className="size-5 text-primary" />
                    Daftar Unit Fisik
                  </CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">
                  {productIsActive ? "Unit terbaru ditampilkan di sini." : "Daftar unit tetap tersedia untuk pemeriksaan dan riwayat."}
                </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-8 self-start rounded-full px-3 text-xs text-primary sm:h-9 sm:self-auto"
                  onClick={() => setTab("units")}
                >
                  Lihat semua
                  <ChevronRight />
                </Button>
              </CardHeader>
              <CardContent className="grid min-w-0 gap-2.5 overflow-hidden p-3 pt-0 sm:p-4 sm:pt-0">
                <VariantUnitGroups
                  units={(data.units.units ?? []).slice(0, 6)}
                  variants={data.variants}
                  productName={product.nama}
                  productId={product.barang_id}
                  unitMediaById={unitMediaById}
                  productPhoto={cover?.url}
                  showUnitCounts={productIsActive}
                  allowAddUnit={productIsActive}
                />
                {!data.units.units.length ? (
                  <div className="rounded-2xl border border-dashed p-5 text-center text-sm text-muted-foreground">
                    Belum ada unit fisik untuk barang ini.
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}

      {tab === "units" ? (
        <div className="space-y-3">
          <Card className="rounded-[22px] border-border/70 shadow-none">
            <CardContent className="p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold">
                    {productIsActive ? "Daftar Unit (" + summary.total_unit + ")" : "Daftar Unit Tersimpan"}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {productIsActive
                      ? "Kesiapan dan penggunaan setiap unit mengikuti catatan unit fisik."
                      : "Unit barang nonaktif tetap dapat dilihat, tetapi tidak masuk total inventaris aktif."}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {productIsActive ? (
                    <Button asChild variant="outline" className="h-9 rounded-xl px-3 text-xs">
                      <Link to={paths.inventaris + "?mode=units&barangId=" + product.barang_id}>
                        Kelola Unit
                        <Settings2 />
                      </Link>
                    </Button>
                  ) : (
                    <Button type="button" variant="outline" className="h-9 rounded-xl px-3 text-xs" onClick={() => setTab("units")}>
                      Unit Tersimpan
                      <Settings2 />
                    </Button>
                  )}
                  {productIsActive ? (
                    <InventoryPriceCorrectionDialog
                      usahaId={context.data!.usahaId}
                      productId={product.barang_id}
                      productName={product.nama}
                    />
                  ) : null}
                  {productIsActive ? (
                    <Button asChild className="h-9 rounded-xl px-3 text-xs">
                      <Link to={paths.inventarisCreate + "?barangId=" + product.barang_id}>
                        <Plus />Tambah Unit
                      </Link>
                    </Button>
                  ) : null}
                </div>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_220px]">
                <div className="relative min-w-0">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={unitSearch}
                    onChange={(event) => { setUnitSearch(event.target.value); setUnitPage(1); }}
                    placeholder="Cari kode unit, serial, lokasi…"
                    className="h-10 rounded-xl pl-9"
                    aria-label="Cari unit fisik"
                  />
                </div>
                <Select value={unitVariantFilter} onValueChange={(value) => { setUnitVariantFilter(value); setUnitPage(1); }}>
                  <SelectTrigger aria-label="Filter varian unit" className="h-10 rounded-xl">
                    <SelectValue placeholder="Semua varian" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Semua varian</SelectItem>
                    <SelectItem value="none">Tanpa varian</SelectItem>
                    {data.variants.map((variant) => (
                      <SelectItem key={variant.varian_barang_id} value={variant.varian_barang_id}>{variant.nama}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="mt-2.5 flex gap-2 overflow-x-auto pb-1">
                {([
                  ["all", "Semua", summary.total_unit],
                  ["ready", "Siap disewakan", summary.ready_unit],
                  ["rented", "Disewa", summary.rented_unit],
                  ["attention", "Perhatian", summary.attention_unit],
                ] as const).map(([value, label, count]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => { setUnitFilter(value); setUnitPage(1); }}
                    className={[
                      "shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition",
                      unitFilter === value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground hover:bg-muted/60",
                    ].join(" ")}
                  >
                    {label}{productIsActive ? " " + count : ""}
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          {units.isPending ? (
            <div className="grid gap-2.5" aria-busy="true">
              {Array.from({ length: 4 }).map((_, index) => <div key={index} className="h-24 animate-pulse rounded-2xl bg-muted" />)}
            </div>
          ) : units.error ? (
            <Alert variant="destructive">
              <AlertTitle>Daftar unit belum dapat dimuat</AlertTitle>
              <AlertDescription>{units.error instanceof Error ? units.error.message : "Terjadi kesalahan saat memuat unit."}</AlertDescription>
            </Alert>
          ) : visibleUnits.length ? (
            <>
              {unitPhotos.error ? (
                <Alert variant="destructive">
                  <AlertTitle>Foto fisik unit belum dapat dimuat</AlertTitle>
                  <AlertDescription>Daftar unit tetap tersedia. Foto representatif varian akan digunakan sebagai pengganti sementara.</AlertDescription>
                </Alert>
              ) : null}
              <VariantUnitGroups
              units={visibleUnits}
              variants={data.variants}
              productName={product.nama}
              productId={product.barang_id}
              unitMediaById={unitMediaById}
              productPhoto={cover?.url}
              showUnitCounts={productIsActive}
              allowAddUnit={productIsActive}
              />
            </>
          ) : (
            <Card className="shadow-none">
              <CardContent className="flex min-h-40 flex-col items-center justify-center p-6 text-center">
                <Search className="size-6 text-muted-foreground" />
                <p className="mt-3 font-semibold">Unit tidak ditemukan</p>
                <p className="mt-1 text-sm text-muted-foreground">Coba ubah pencarian atau filter unit.</p>
              </CardContent>
            </Card>
          )}

          {!units.isPending && !units.error && (units.data?.total ?? 0) > 0 ? (
            <div className="flex flex-col gap-3 border-t pt-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-muted-foreground">
                {productIsActive
                  ? "Menampilkan " + ((safeUnitPage - 1) * unitPageSize + 1) + "–" + Math.min(safeUnitPage * unitPageSize, units.data!.total) + " dari " + units.data!.total + " unit"
                  : "Menampilkan unit tersimpan " + ((safeUnitPage - 1) * unitPageSize + 1) + "–" + Math.min(safeUnitPage * unitPageSize, units.data!.total)}
              </p>
              <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 sm:flex">
                <Select value={String(unitPageSize)} onValueChange={(value) => { setUnitPageSize(Number(value)); setUnitPage(1); }}>
                  <SelectTrigger aria-label="Jumlah unit per halaman" className="h-9 w-[88px] rounded-xl"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="10">10 / hlm</SelectItem>
                    <SelectItem value="20">20 / hlm</SelectItem>
                    <SelectItem value="50">50 / hlm</SelectItem>
                  </SelectContent>
                </Select>
                <div className="flex min-w-0 items-center justify-end gap-1">
                  <Button type="button" variant="outline" aria-label="Sebelumnya" className="h-9 min-w-8 rounded-xl px-2 sm:px-3" disabled={safeUnitPage <= 1} onClick={() => setUnitPage((page) => Math.max(1, page - 1))}><ChevronLeft className="size-4" /><span className="hidden sm:inline">Sebelumnya</span></Button>
                  <span className="min-w-10 text-center text-xs tabular-nums text-muted-foreground">{safeUnitPage}/{unitTotalPages}</span>
                  <Button type="button" variant="outline" aria-label="Berikutnya" className="h-9 min-w-8 rounded-xl px-2 sm:px-3" disabled={safeUnitPage >= unitTotalPages} onClick={() => setUnitPage((page) => Math.min(unitTotalPages, page + 1))}><span className="hidden sm:inline">Berikutnya</span><ChevronRight className="size-4" /></Button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "history" ? (
        <div className="space-y-3">
          <div className="flex items-end justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Riwayat Unit</h2>
              <p className="text-sm text-muted-foreground">Catatan aktivitas terbaru dari unit barang ini.</p>
            </div>
            <Button asChild variant="ghost" className="h-9 rounded-full px-3 text-xs text-primary">
              <Link to={paths.inventaris + "?mode=units&barangId=" + product.barang_id}>
                Unit
                <ChevronRight />
              </Link>
            </Button>
          </div>
          <ProductActivityTimeline detail={data} />
        </div>
      ) : null}

    </div>
  );
}
