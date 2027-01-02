import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import {
  ArrowRight,
  ArrowUpDown,
  Boxes,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Download,
  EllipsisVertical,
  Filter,
  Grid2X2,
  ImagePlus,
  List,
  PackagePlus,
  PackageSearch,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { toast } from "sonner";
import { createClientId } from "@/lib/client-id";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DEFAULT_INVENTORY_FILTERS,
  getInventarisContext,
  getInventoryStateCapabilities,
  listInventoryLocations,
  listInventoryPackageAvailability,
  listInventoryProductOverview,
  listInventoryProducts,
  listInventoryUnitMediaForUnits,
  listInventoryUnits,
  inventoryUnitDisplayLabel,
  listInventoryVariants,
  type InventoryListFilters,
  type InventoryProductOverview,
  type InventoryUnit,
} from "@/features/inventaris";
import { getCatalogProduct, setCatalogProductStatus } from "@/features/katalog";
import { formatInventoryDateTime } from "@/features/inventaris";
import {
  InventoryListSummary,
  InventoryStatusBadge,
  QrLookupDialog,
  UnitCard,
} from "@/components/inventaris/inventory-ui";
import { paths } from "@/routes/paths";
import { InventoryPackageAvailabilityView } from "@/components/inventaris/package-availability";
import { UnitQrBatchPrintDialog } from "@/components/qr-operasional/qr-operasional";
import { QuantityStockInventoryView } from "./quantity-stock";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Inventaris gagal dimuat.";
}

function InventoryProductActions({
  product,
  onStatusAction,
}: {
  product: InventoryProductOverview;
  onStatusAction: (product: InventoryProductOverview) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0 rounded-xl" aria-label={"Aksi " + product.nama}>
          <EllipsisVertical />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem asChild><Link to={paths.inventarisBarang + "/" + product.barang_id}>Buka detail</Link></DropdownMenuItem>
        {product.status === "active" ? (
          <DropdownMenuItem asChild><Link to={paths.inventaris + "?mode=units&barangId=" + product.barang_id}>Lihat unit fisik</Link></DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild><Link to={paths.katalog + "/show/" + product.barang_id}>Buka katalog</Link></DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onStatusAction(product)}>
          {product.status === "active" ? "Nonaktifkan barang" : "Aktifkan barang"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function InventoryList() {
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [statusTarget, setStatusTarget] = useState<InventoryProductOverview | null>(null);
  const initialMode = searchParams.get("mode") === "quantity"
    ? "quantity"
    : searchParams.get("mode") === "units"
      ? "units"
      : searchParams.get("mode") === "packages"
        ? "packages"
        : "products";
  const initialBarangId = searchParams.get("barangId");
  const [filters, setFilters] = useState<InventoryListFilters>({
    ...DEFAULT_INVENTORY_FILTERS,
    barangId: initialBarangId || DEFAULT_INVENTORY_FILTERS.barangId,
  });
  const [qrOpen, setQrOpen] = useState(false);
  const [batchQrOpen, setBatchQrOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [productFilterOpen, setProductFilterOpen] = useState(false);
  const [productSearch, setProductSearch] = useState("");
  const [productCategory, setProductCategory] = useState("all");
  const [productStatusFilter, setProductStatusFilter] = useState<"all" | "ready" | "rented" | "attention">("all");
  const [productCatalogStatus, setProductCatalogStatus] = useState<"active" | "inactive">("active");
  const [productVariantFilter, setProductVariantFilter] = useState("all");
  const [productPage, setProductPage] = useState(1);
  const [productPageSize, setProductPageSize] = useState(12);
  const [productSort, setProductSort] = useState<"latest" | "name" | "units">("latest");
  const [productLayout, setProductLayout] = useState<"grid" | "list">("grid");
  const [exporting, setExporting] = useState(false);
  const viewMode = initialMode;
  const capabilities = getInventoryStateCapabilities();

  const context = useQuery({
    queryKey: ["inventaris", "context"],
    queryFn: getInventarisContext,
    staleTime: 60_000,
  });
  const productStatusMutation = useMutation({
    mutationFn: async ({ product, status }: { product: InventoryProductOverview; status: "active" | "inactive" }) => {
      if (!context.data?.usahaId) throw new Error("Data usaha belum tersedia.");
      // Keep the existing optimistic-concurrency contract by reading the latest version first.
      const current = await getCatalogProduct(context.data.usahaId, product.barang_id);
      return setCatalogProductStatus(
        context.data.usahaId,
        product.barang_id,
        status,
        current.updated_at,
        { idempotencyKey: "inventory-product-status-" + createClientId() },
      );
    },
    onSuccess: async (_, variables) => {
      setStatusTarget(null);
      toast.success(variables.status === "inactive" ? "Barang dinonaktifkan." : "Barang diaktifkan.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["inventaris"] }),
        queryClient.invalidateQueries({ queryKey: ["katalog"] }),
        queryClient.invalidateQueries({ queryKey: ["akasha-smart-booking"] }),
        queryClient.invalidateQueries({ queryKey: ["penyewaan"] }),
      ]);
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : "Status barang gagal diperbarui.";
      if (message.startsWith("UNKNOWN_OUTCOME:")) {
        setStatusTarget(null);
        toast.error("Hasil perubahan belum dapat dipastikan. Daftar barang sedang diperbarui; periksa status sebelum mencoba kembali.");
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: ["inventaris"] }),
          queryClient.invalidateQueries({ queryKey: ["katalog"] }),
          queryClient.invalidateQueries({ queryKey: ["akasha-smart-booking"] }),
          queryClient.invalidateQueries({ queryKey: ["penyewaan"] }),
        ]);
        return;
      }
      toast.error(message);
    },
  });

  const locations = useQuery({
    queryKey: ["inventaris", "locations", context.data?.usahaId],
    queryFn: () => listInventoryLocations(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId && viewMode !== "quantity" && viewMode !== "packages"),
    staleTime: 60_000,
  });
  const products = useQuery({
    queryKey: ["inventaris", "products", context.data?.usahaId],
    queryFn: () => listInventoryProducts(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId && (viewMode === "products" || viewMode === "units")),
    staleTime: 60_000,
  });
  const productOverview = useQuery({
    queryKey: ["inventaris", "product-overview", context.data?.usahaId],
    queryFn: () => listInventoryProductOverview(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId && (viewMode === "products" || viewMode === "units")),
    staleTime: 30_000,
  });
  const variants = useQuery({
    queryKey: ["inventaris", "variants", context.data?.usahaId],
    queryFn: () => listInventoryVariants(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId && (viewMode === "products" || viewMode === "units")),
    staleTime: 60_000,
  });
  const units = useQuery({
    queryKey: ["inventaris", "units", context.data?.usahaId, filters],
    queryFn: () => listInventoryUnits(context.data!.usahaId, filters, {
      barangStatus: "active",
      ...(filters.status === "all" ? { excludeUnitStatuses: ["inactive", "sold"] } : {}),
    }),
    enabled: Boolean(context.data?.usahaId && viewMode === "units"),
    placeholderData: (previous) => previous,
  });
  const unitPhotoIds = units.data?.units.map((unit) => unit.unit_barang_id) ?? [];
  const unitMedia = useQuery({
    queryKey: ["inventaris", "unit-list-media", context.data?.usahaId, unitPhotoIds],
    queryFn: () => listInventoryUnitMediaForUnits(context.data!.usahaId, unitPhotoIds),
    enabled: Boolean(context.data?.usahaId && viewMode === "units" && unitPhotoIds.length),
    staleTime: 15 * 60_000,
  });
  const packages = useQuery({
    queryKey: ["inventaris", "packages", context.data?.usahaId],
    queryFn: () => listInventoryPackageAvailability(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId && viewMode === "packages"),
    staleTime: 10_000,
  });

  const totalPages = useMemo(
    () => Math.max(1, Math.ceil((units.data?.total ?? 0) / filters.pageSize)),
    [filters.pageSize, units.data?.total],
  );

  const unitPhotoUrlsById = useMemo(() => {
    const unitPhotoById = new Map<string, string>();
    for (const media of unitMedia.data ?? []) {
      if (media.signed_url && !unitPhotoById.has(media.unit_barang_id)) {
        unitPhotoById.set(media.unit_barang_id, media.signed_url);
      }
    }
    const variantPhotoById = new Map(
      (variants.data ?? []).map((variant) => [
        variant.varian_barang_id,
        variant.media?.find((media) => media.is_cover)?.url ?? variant.media?.[0]?.url ?? null,
      ]),
    );
    const productPhotoById = new Map(
      (productOverview.data ?? []).map((product) => [product.barang_id, product.cover_url]),
    );
    return new Map(
      (units.data?.units ?? []).map((unit) => [
        unit.unit_barang_id,
        [
          unitPhotoById.get(unit.unit_barang_id),
          unit.varian_barang_id ? variantPhotoById.get(unit.varian_barang_id) : null,
          productPhotoById.get(unit.barang_id),
        ].filter((url): url is string => Boolean(url)),
      ]),
    );
  }, [unitMedia.data, variants.data, productOverview.data, units.data?.units]);

  const productNameById = new Map((productOverview.data ?? products.data ?? []).map((product) => [product.barang_id, product.nama]));
  const groupedUnits = useMemo(() => {
    const groups = new Map<string, { barangId: string; nama: string; units: InventoryUnit[] }>();
    for (const unit of units.data?.units ?? []) {
      let group = groups.get(unit.barang_id);
      if (!group) {
        group = {
          barangId: unit.barang_id,
          nama: unit.barang?.nama ?? "Barang tidak dikenal",
          units: [],
        };
        groups.set(unit.barang_id, group);
      }
      group.units.push(unit);
    }
    return Array.from(groups.values());
  }, [units.data?.units]);
  const activeInventoryProducts = (products.data ?? []).filter((product) => product.status === "active");
  const activeInventoryProductIds = new Set(activeInventoryProducts.map((product) => product.barang_id));
  const selectedVariants = (variants.data ?? []).filter(
    (variant) => activeInventoryProductIds.has(variant.barang_id) &&
      (filters.barangId === "all" || variant.barang_id === filters.barangId),
  );

  const productCategories = useMemo(
    () => Array.from(new Set(
      (productOverview.data ?? [])
        .filter((product) => product.status === productCatalogStatus)
        .map((product) => product.kategori_nama)
        .filter(Boolean) as string[],
    )).sort((a, b) => a.localeCompare(b)),
    [productCatalogStatus, productOverview.data],
  );

  const productsMatchingFilters = useMemo(() => {
    const search = productSearch.trim().toLowerCase();
    return (productOverview.data ?? []).filter((product) => {
      const matchesCategory = productCategory === "all" || product.kategori_nama === productCategory;
      const matchesSearch = !search || [product.nama, product.kategori_nama ?? ""].some((value) => value.toLowerCase().includes(search));
      const matchesStatus =
        productStatusFilter === "all"
          ? true
          : productStatusFilter === "ready"
            ? product.ready_unit > 0
            : productStatusFilter === "rented"
              ? product.rented_unit > 0
              : product.attention_unit > 0;
      const matchesVariant =
        productVariantFilter === "all"
          ? true
          : productVariantFilter === "none"
            ? product.variant_count === 0
            : (variants.data ?? []).some(
                (variant) => variant.varian_barang_id === productVariantFilter && variant.barang_id === product.barang_id,
              );
      return matchesCategory && matchesSearch && matchesStatus && matchesVariant;
    });
  }, [productCategory, productOverview.data, productSearch, productStatusFilter, productVariantFilter, variants.data]);

  const filteredProducts = useMemo(
    () => productsMatchingFilters.filter((product) => product.status === productCatalogStatus),
    [productCatalogStatus, productsMatchingFilters],
  );
  const activeFilteredProducts = useMemo(
    () => productsMatchingFilters.filter((product) => product.status === "active"),
    [productsMatchingFilters],
  );
  const activeProductCount = (productOverview.data ?? []).filter((product) => product.status === "active").length;
  const inactiveProductCount = (productOverview.data ?? []).filter((product) => product.status !== "active").length;

  const totalProductPages = Math.max(1, Math.ceil(filteredProducts.length / productPageSize));
  const safeProductPage = Math.min(productPage, totalProductPages);
  const paginatedProducts = useMemo(
    () => filteredProducts.slice((safeProductPage - 1) * productPageSize, safeProductPage * productPageSize),
    [filteredProducts, productPageSize, safeProductPage],
  );

  const filteredProductSummary = useMemo(
    () => ({
      total: activeFilteredProducts.reduce((sum, product) => sum + product.total_unit, 0),
      ready: activeFilteredProducts.reduce((sum, product) => sum + product.ready_unit, 0),
      rented: activeFilteredProducts.reduce((sum, product) => sum + product.rented_unit, 0),
      booking: activeFilteredProducts.reduce((sum, product) => sum + product.booking_unit, 0),
      attention: activeFilteredProducts.reduce((sum, product) => sum + product.attention_unit, 0),
    }),
    [activeFilteredProducts],
  );

  const handleExport = async () => {
    if (exporting || !context.data) return;
    setExporting(true);
    try {
      const { exportInventoryToExcel } = await import("@/features/inventaris/excel");
      await exportInventoryToExcel(context.data.usahaId, filters);
      toast.success("File Excel Inventaris berhasil diunduh.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Ekspor Excel Inventaris gagal.");
    } finally {
      setExporting(false);
    }
  };

  const updateFilter = <K extends keyof InventoryListFilters>(
    key: K,
    value: InventoryListFilters[K],
  ) => {
    setFilters((current) => ({
      ...current,
      [key]: value,
      page: key === "page" ? Number(value) : 1,
      ...(key === "barangId" ? { varianBarangId: "all" } : {}),
    }));
  };

  if (context.isPending) {
    return (
      <div className="mx-auto w-full max-w-7xl space-y-4" aria-busy="true">
        <Skeleton className="h-20 rounded-2xl" />
        <Skeleton className="h-16 rounded-2xl" />
        <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-44 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  if (context.error || !context.data) {
    return (
      <div className="space-y-4">
        <header>
          <p className="text-sm text-muted-foreground">Inventaris</p>
          <h1 className="text-2xl font-bold tracking-tight">Unit Barang</h1>
        </header>
        <Alert variant="destructive">
          <AlertTitle>Inventaris belum dapat dibuka</AlertTitle>
          <AlertDescription>{errorMessage(context.error)}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 pb-10 sm:space-y-5">
      <nav className="flex gap-1 overflow-x-auto rounded-xl bg-muted/45 p-1" aria-label="Jenis inventaris">
        <Button asChild size="sm" variant={viewMode === "products" ? "default" : "ghost"} className="h-9 shrink-0 rounded-lg px-3 text-xs">
          <Link to={paths.inventaris}>Barang fisik</Link>
        </Button>
        <Button asChild size="sm" variant={viewMode === "quantity" ? "default" : "ghost"} className="h-9 shrink-0 rounded-lg px-3 text-xs">
          <Link to={paths.inventaris + "?mode=quantity"}>Stok jumlah</Link>
        </Button>
        <Button asChild size="sm" variant={viewMode === "units" ? "default" : "ghost"} className="h-9 shrink-0 rounded-lg px-3 text-xs">
          <Link to={paths.inventaris + "?mode=units"}>Unit fisik</Link>
        </Button>
        <Button asChild size="sm" variant={viewMode === "packages" ? "default" : "ghost"} className="h-9 shrink-0 rounded-lg px-3 text-xs">
          <Link to={paths.inventaris + "?mode=packages"}>Paket</Link>
        </Button>
      </nav>
      {viewMode === "products" ? (
        <>
          <div className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={productSearch}
                onChange={(event) => { setProductSearch(event.target.value); setProductPage(1); }}
                placeholder="Cari nama barang atau kategori…"
                className="h-10 rounded-xl border-none bg-muted/45 pl-10 shadow-none"
                autoComplete="off"
                aria-label="Cari nama barang atau kategori"
              />
            </div>

            <div className="flex gap-2 rounded-xl bg-muted/45 p-1" role="tablist" aria-label="Status barang inventaris">
              <button
                type="button"
                role="tab"
                aria-selected={productCatalogStatus === "active"}
                onClick={() => { setProductCatalogStatus("active"); setProductCategory("all"); setProductStatusFilter("all"); setProductVariantFilter("all"); setProductPage(1); }}
                className={[
                  "flex h-9 flex-1 items-center justify-center gap-2 rounded-lg px-3 text-xs font-semibold transition",
                  productCatalogStatus === "active" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                ].join(" ")}
              >
                Aktif <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] tabular-nums">{activeProductCount}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={productCatalogStatus === "inactive"}
                onClick={() => { setProductCatalogStatus("inactive"); setProductCategory("all"); setProductStatusFilter("all"); setProductVariantFilter("all"); setProductPage(1); }}
                className={[
                  "flex h-9 flex-1 items-center justify-center gap-2 rounded-lg px-3 text-xs font-semibold transition",
                  productCatalogStatus === "inactive" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                ].join(" ")}
              >
                Nonaktif <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] tabular-nums">{inactiveProductCount}</span>
              </button>
            </div>

            {productCatalogStatus === "active" ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
              {[
                { label: "Total unit aktif", value: filteredProductSummary.total, Icon: Boxes, bg: "bg-primary/[0.06] text-foreground" },
                { label: "Siap disewakan", value: filteredProductSummary.ready, Icon: CheckCircle2, bg: "bg-emerald-50/55 text-emerald-700 dark:bg-emerald-950/15 dark:text-emerald-300" },
                { label: "Disewa", value: filteredProductSummary.rented, Icon: CalendarClock, bg: "bg-amber-50/55 text-amber-700 dark:bg-amber-950/15 dark:text-amber-300" },
                { label: "Booking", value: filteredProductSummary.booking, Icon: CalendarClock, bg: "bg-orange-50/65 text-orange-700 dark:bg-orange-950/20 dark:text-orange-300" },
                { label: "Perhatian", value: filteredProductSummary.attention, Icon: CircleAlert, bg: "bg-rose-50/65 text-rose-700 dark:bg-rose-950/15 dark:text-rose-300" },
              ].map(({ label, value, Icon, bg }) => (
                <div key={label} className={"rounded-xl px-3 py-2.5 " + bg}>
                  <div className="flex items-center gap-2 text-xs font-medium">
                    <span className="grid size-7 place-items-center rounded-full bg-white/70 dark:bg-black/10">
                      <Icon className="size-4" />
                    </span>
                    <span>{label}</span>
                  </div>
                  <p className="mt-1 text-lg font-bold leading-none">{value}</p>
                </div>
              ))}
            </div>
            ) : (
              <p className="rounded-xl border border-dashed px-3 py-2.5 text-xs leading-5 text-muted-foreground">
                Barang nonaktif tidak masuk ke KPI maupun total inventaris aktif. Data dan unit fisiknya tetap tersimpan.
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" className="h-10 rounded-xl bg-muted/45 px-2.5 sm:px-3.5">
                    <ArrowUpDown />
                    {productSort === "latest" ? "Terbaru" : productSort === "units" ? "Unit terbanyak" : "Nama A–Z"}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-44">
                  <DropdownMenuItem onClick={() => { setProductSort("latest"); setProductPage(1); }}>Terbaru</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => { setProductSort("units"); setProductPage(1); }}>Unit terbanyak</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => { setProductSort("name"); setProductPage(1); }}>Nama A–Z</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <div className="ml-auto flex shrink-0 items-center rounded-xl bg-muted/45 p-1">
                <Button
                  type="button"
                  size="icon"
                  variant={productLayout === "grid" ? "default" : "ghost"}
                  className="size-9 rounded-lg"
                  onClick={() => setProductLayout("grid")}
                  aria-label="Tampilan grid"
                >
                  <Grid2X2 />
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant={productLayout === "list" ? "default" : "ghost"}
                  className="size-9 rounded-lg"
                  onClick={() => setProductLayout("list")}
                  aria-label="Tampilan list"
                >
                  <List />
                </Button>
              </div>

              {capabilities.mutation ? (
                <Button asChild className="h-10 shrink-0 rounded-xl px-2.5 sm:px-4">
                  <Link to={paths.inventarisCreate}>
                    <PackagePlus />
                    <span className="sm:hidden">Tambah</span>
                    <span className="hidden sm:inline">Daftarkan Unit</span>
                  </Link>
                </Button>
              ) : null}
            </div>

            <div className="border-t border-border/70 pt-3">
              <div className="-mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-1" aria-label="Filter kategori barang">
                <button
                  type="button"
                  onClick={() => { setProductCategory("all"); setProductPage(1); }}
                  className={[
                    "h-9 shrink-0 rounded-lg px-3 text-[13px] font-semibold transition",
                    productCategory === "all"
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "bg-muted/55 text-foreground hover:bg-muted",
                  ].join(" ")}
                >
                  Semua
                </button>
                {productCategories.map((category) => (
                  <button
                    key={category}
                    type="button"
                    onClick={() => { setProductCategory(category); setProductPage(1); }}
                    className={[
                      "h-9 shrink-0 rounded-lg bg-muted/55 px-3 text-[13px] font-medium transition hover:bg-muted",
                      productCategory === category ? "bg-primary text-primary-foreground shadow-sm hover:bg-primary" : "",
                    ].join(" ")}
                  >
                    {category}
                  </button>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="ml-auto size-10 shrink-0 rounded-xl border-none bg-muted/55"
                  onClick={() => setProductFilterOpen(true)}
                  aria-label="Filter inventaris"
                  title="Filter inventaris"
                >
                  <Filter />
                </Button>
              </div>
            </div>
          </div>

          <Sheet open={productFilterOpen} onOpenChange={setProductFilterOpen}>
            <SheetContent side="right" className="w-full p-0 sm:max-w-sm">
              <SheetHeader className="border-b px-5 pb-4 pt-5">
                <SheetTitle>Filter Inventaris</SheetTitle>
                <p className="text-sm text-muted-foreground">Atur kategori dan keadaan unit yang ingin diringkas.</p>
              </SheetHeader>
              <div className="space-y-5 px-5 py-5">
                <div className="space-y-2">
                  <label className="text-sm font-medium">Kategori</label>
                  <Select value={productCategory} onValueChange={(value) => { setProductCategory(value); setProductPage(1); }}>
                    <SelectTrigger className="h-11 rounded-xl"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Semua kategori</SelectItem>
                      {productCategories.map((category) => <SelectItem key={category} value={category}>{category}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Kesiapan</label>
                  <Select value={productStatusFilter} onValueChange={(value) => { setProductStatusFilter(value as typeof productStatusFilter); setProductPage(1); }}>
                    <SelectTrigger className="h-11 rounded-xl"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Semua</SelectItem>
                      <SelectItem value="ready">Ada unit siap</SelectItem>
                      <SelectItem value="rented">Ada unit disewa</SelectItem>
                      <SelectItem value="attention">Perlu perhatian</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Varian produk</label>
                  <Select value={productVariantFilter} onValueChange={(value) => { setProductVariantFilter(value); setProductPage(1); }}>
                    <SelectTrigger aria-label="Filter varian produk" className="h-11 rounded-xl"><SelectValue placeholder="Semua varian" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Semua varian</SelectItem>
                      <SelectItem value="none">Tanpa varian</SelectItem>
                      {(variants.data ?? []).map((variant) => (
                        <SelectItem key={variant.varian_barang_id} value={variant.varian_barang_id}>
                          {(productNameById.get(variant.barang_id) ?? "Barang") + " · " + variant.nama}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <SheetFooter className="border-t px-5 py-4">
                <Button variant="outline" className="h-11 rounded-xl" onClick={() => { setProductCategory("all"); setProductStatusFilter("all"); setProductVariantFilter("all"); setProductSearch(""); setProductPage(1); setProductFilterOpen(false); }}>
                  Reset
                </Button>
                <Button className="h-11 rounded-xl" onClick={() => setProductFilterOpen(false)}>Terapkan</Button>
              </SheetFooter>
            </SheetContent>
          </Sheet>
        </>
      ) : (
        <header className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Inventaris</p>
            <h1 className="text-xl font-bold tracking-tight">{viewMode === "units" ? "Semua Unit" : viewMode === "quantity" ? "Stok Jumlah" : "Paket"}</h1>
          </div>
          <div className="flex gap-2">
            {viewMode !== "quantity" ? <Button type="button" variant="outline" className="h-10 rounded-xl" onClick={() => void handleExport()} disabled={exporting}>
              <Download />
              {exporting ? "Menyiapkan…" : "Ekspor"}
            </Button> : null}
            {capabilities.mutation && viewMode !== "quantity" ? (
              <Button asChild className="h-10 rounded-xl">
                <Link to={paths.inventarisCreate}><PackagePlus />Daftarkan Unit</Link>
              </Button>
            ) : null}
          </div>
        </header>
      )}

      {viewMode === "products" ? (
        productOverview.isPending ? (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5" aria-busy="true">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-52 rounded-[20px]" />
            ))}
          </div>
        ) : productOverview.error ? (
          <Alert variant="destructive">
            <AlertTitle>Ringkasan barang Inventaris belum dapat dimuat</AlertTitle>
            <AlertDescription className="gap-3">
              <p>{errorMessage(productOverview.error)}</p>
              <Button variant="outline" size="sm" className="rounded-xl" onClick={() => void productOverview.refetch()}>
                <RefreshCw />
                Coba lagi
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <section className="space-y-3" aria-label="Barang dalam Inventaris">
            {filteredProducts.length === 0 ? (
              <Card className="rounded-[24px] border-border/70 shadow-none">
                <CardContent className="flex min-h-72 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
                  <div className="grid size-14 place-items-center rounded-2xl bg-muted text-muted-foreground">
                    <PackageSearch className="size-7" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="font-semibold">{productCatalogStatus === "inactive" ? "Tidak ada barang nonaktif" : "Barang tidak ditemukan"}</h2>
                    <p className="mt-1 max-w-md text-sm leading-6 text-muted-foreground">
                      {productCatalogStatus === "inactive"
                        ? "Semua barang saat ini berstatus aktif."
                        : "Coba ubah kategori, pencarian, atau filter kesiapan."}
                    </p>
                  </div>
                  <Button type="button" variant="outline" className="rounded-xl" onClick={() => { setProductCategory("all"); setProductStatusFilter("all"); setProductVariantFilter("all"); setProductSearch(""); setProductPage(1); }}>Reset filter</Button>
                </CardContent>
              </Card>
            ) : productLayout === "list" ? (
              <div className="space-y-2.5">
                {paginatedProducts.map((product) => (
                  <Card key={product.barang_id} className="overflow-hidden rounded-[22px] border-border/70 shadow-none">
                    <div className="flex min-w-0 items-center gap-3 p-3">
                      <Link to={paths.inventarisBarang + "/" + product.barang_id} className="size-20 shrink-0 overflow-hidden rounded-2xl bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        {product.cover_url ? <img src={product.cover_url} alt={product.nama} className="size-full object-cover" /> : <div className="grid size-full place-items-center text-primary/70"><ImagePlus className="size-7" /></div>}
                      </Link>
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <p className="truncate text-sm font-bold">{product.nama}</p>
                          {product.status !== "active" ? <Badge variant="secondary" className="shrink-0 rounded-full px-1.5 py-0 text-[9px]">Nonaktif</Badge> : null}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">{product.kategori_nama ?? "Tanpa kategori"}</p>
                        <div className="mt-2 flex items-center gap-3 text-xs text-muted-foreground">
                          {productCatalogStatus === "active" ? (
                            <>
                              <span className="font-semibold text-foreground">{product.total_unit} unit</span>
                              <span className="text-emerald-600">{product.ready_unit} siap</span>
                              <span className="text-amber-600">{product.rented_unit} disewa</span>
                              {product.booking_unit > 0 ? <span className="text-orange-600">{product.booking_unit} booking</span> : null}
                              <span className="text-rose-600">{product.attention_unit} perhatian</span>
                            </>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">Tidak masuk ringkasan inventaris aktif</span>
                          )}
                        </div>
                      </div>
                      <InventoryProductActions product={product} onStatusAction={setStatusTarget} />
                    </div>
                  </Card>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5" data-testid="inventory-product-grid">
                {paginatedProducts.map((product) => {
                  const displayState =
                    productCatalogStatus === "inactive"
                      ? { label: "Nonaktif", badge: "bg-muted text-muted-foreground" }
                      : product.attention_unit > 0 && product.attention_unit >= Math.min(product.ready_unit || 1, product.rented_unit || product.attention_unit)
                        ? { label: "Perhatian", badge: "bg-rose-500 text-white" }
                        : product.rented_unit > product.ready_unit
                          ? { label: "Disewa", badge: "bg-amber-400 text-amber-950" }
                          : { label: "Siap", badge: "bg-emerald-500 text-white" };

                  return (
                    <Card key={product.barang_id} className="group min-w-0 overflow-hidden rounded-[18px] border-border/70 bg-card shadow-[0_2px_10px_rgba(0,0,0,0.04)]">
                      <CardContent className="p-0">
                        <div className="relative aspect-[4/3] overflow-hidden bg-muted">
                          <Link to={paths.inventarisBarang + "/" + product.barang_id} className="absolute inset-0">
                            {product.cover_url ? <img src={product.cover_url} alt={product.nama} className="size-full object-cover transition duration-300 group-hover:scale-[1.02]" /> : <div className="grid size-full place-items-center bg-primary/[0.035] text-primary/70"><ImagePlus className="size-10" /></div>}
                          </Link>
                          <span className={"absolute left-2 top-2 rounded-lg px-2.5 py-1 text-[10px] font-semibold shadow-sm " + displayState.badge}>{displayState.label}</span>
                          <div className="absolute right-2 top-2 rounded-lg bg-background/95 shadow-sm">
                            <InventoryProductActions product={product} onStatusAction={setStatusTarget} />
                          </div>
                        </div>
                        <Link to={paths.inventarisBarang + "/" + product.barang_id} className="block px-2.5 pb-2.5 pt-2 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                          <p className="truncate text-[13px] font-bold leading-5">{product.nama}</p>
                          <p className="truncate text-[11px] text-muted-foreground">{product.kategori_nama ?? "Tanpa kategori"}</p>
                          {productCatalogStatus === "active" ? (
                            <>
                              <div className="mt-2 flex items-center gap-2 rounded-lg bg-muted/45 px-2 py-1.5">
                                <Boxes className="size-4 shrink-0" />
                                <span className="text-xs font-semibold">{product.total_unit} unit</span>
                                <ArrowRight className="ml-auto size-4 text-muted-foreground" />
                              </div>
                              <div className="mt-2 grid grid-cols-4 gap-1 text-[10px]">
                                <span className="flex items-center gap-1 font-semibold text-emerald-600"><CheckCircle2 className="size-3.5" /> {product.ready_unit}</span>
                                <span className="flex items-center gap-1 font-semibold text-amber-600"><CalendarClock className="size-3.5" /> {product.rented_unit}</span>
                                <span className="flex items-center gap-1 font-semibold text-orange-600"><CalendarClock className="size-3.5" /> {product.booking_unit}</span>
                                <span className="flex items-center gap-1 font-semibold text-rose-600"><CircleAlert className="size-3.5" /> {product.attention_unit}</span>
                              </div>
                            </>
                          ) : (
                            <p className="mt-2 rounded-lg bg-muted/45 px-2 py-2 text-[10px] text-muted-foreground">
                              Dikecualikan dari KPI inventaris aktif
                            </p>
                          )}
                        </Link>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
            {filteredProducts.length > 0 ? (
              <div className="flex flex-col gap-3 border-t border-border/70 pt-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-muted-foreground">
                  Menampilkan {(safeProductPage - 1) * productPageSize + 1}–{Math.min(safeProductPage * productPageSize, filteredProducts.length)} dari {filteredProducts.length} barang
                </p>
                <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 sm:flex">
                  <Select value={String(productPageSize)} onValueChange={(value) => { setProductPageSize(Number(value)); setProductPage(1); }}>
                    <SelectTrigger aria-label="Jumlah barang per halaman" className="h-9 w-[88px] rounded-xl"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="12">12 / hlm</SelectItem>
                      <SelectItem value="24">24 / hlm</SelectItem>
                      <SelectItem value="48">48 / hlm</SelectItem>
                    </SelectContent>
                  </Select>
                  <div className="flex min-w-0 items-center justify-end gap-1">
                    <Button type="button" variant="outline" aria-label="Sebelumnya" className="h-9 min-w-8 rounded-xl px-2 sm:px-3" disabled={safeProductPage <= 1} onClick={() => setProductPage((page) => Math.max(1, page - 1))}><ChevronLeft className="size-4" /><span className="hidden sm:inline">Sebelumnya</span></Button>
                    <span className="min-w-10 text-center text-xs tabular-nums text-muted-foreground">{safeProductPage}/{totalProductPages}</span>
                    <Button type="button" variant="outline" aria-label="Berikutnya" className="h-9 min-w-8 rounded-xl px-2 sm:px-3" disabled={safeProductPage >= totalProductPages} onClick={() => setProductPage((page) => Math.min(totalProductPages, page + 1))}><span className="hidden sm:inline">Berikutnya</span><ChevronRight className="size-4" /></Button>
                  </div>
                </div>
              </div>
            ) : null}
          </section>
        )
      ) : null}

      {viewMode === "units" ? (
      <section className="space-y-3" aria-label="Pencarian dan filter inventaris">
        <div className="space-y-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <label className="sr-only" htmlFor="inventory-search">
              Cari kode unit, serial, barang, varian, lokasi, atau status
            </label>
            <Input
              id="inventory-search"
              value={filters.search}
              onChange={(event) => updateFilter("search", event.target.value)}
              placeholder="Cari kode unit, nomor seri, barang, varian, lokasi, atau status…"
              className="h-11 rounded-xl bg-background pl-9"
              autoComplete="off"
            />
          </div>

          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 overscroll-contain" aria-label="Filter cepat inventaris">
            {([
              ["all", "Semua unit"],
              ["ready_now", "Siap secara fisik"],
              ["rental_active", "Sedang Disewa"],
              ["attention", "Perhatian"],
            ] as const).map(([value, label]) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={filters.availabilityContext === value ? "default" : "outline"}
                className="h-9 shrink-0 rounded-full px-4"
                onClick={() =>
                  updateFilter(
                    "availabilityContext",
                    value as InventoryListFilters["availabilityContext"],
                  )
                }
              >
                {label}
              </Button>
            ))}
          </div>

          <div className="hidden flex-wrap gap-2 pt-1 lg:flex">
            <Select value={filters.status} onValueChange={(value) => updateFilter("status", value)}>
              <SelectTrigger aria-label="Filter status" className="h-10 w-full rounded-xl sm:w-44">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua unit aktif</SelectItem>
                <SelectItem value="ready">Siap disewakan</SelectItem>
                <SelectItem value="rented">Sedang disewa</SelectItem>
                <SelectItem value="inspection_pending">Perlu pemeriksaan</SelectItem>
                <SelectItem value="maintenance">Perawatan</SelectItem>
                <SelectItem value="damaged">Rusak</SelectItem>
                <SelectItem value="lost">Hilang</SelectItem>
                <SelectItem value="inactive">Dinonaktifkan</SelectItem>
                <SelectItem value="sold">Terjual</SelectItem>
              </SelectContent>
            </Select>

            <Select value={filters.barangId} onValueChange={(value) => updateFilter("barangId", value)}>
              <SelectTrigger aria-label="Filter barang" className="h-10 w-full rounded-xl sm:w-52">
                <SelectValue placeholder="Barang" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua barang</SelectItem>
                {activeInventoryProducts.map((product) => (
                  <SelectItem key={product.barang_id} value={product.barang_id}>
                    {product.nama}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={filters.varianBarangId}
              onValueChange={(value) => updateFilter("varianBarangId", value)}
            >
              <SelectTrigger aria-label="Filter varian" className="h-10 w-full rounded-xl sm:w-56">
                <SelectValue placeholder="Semua varian" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua varian</SelectItem>
                <SelectItem value="none">Tanpa varian</SelectItem>
                {selectedVariants.map((variant) => (
                  <SelectItem key={variant.varian_barang_id} value={variant.varian_barang_id}>
                    {(filters.barangId === "all" ? (productNameById.get(variant.barang_id) ?? "Barang") + " · " : "") + variant.nama}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={filters.locationId} onValueChange={(value) => updateFilter("locationId", value)}>
              <SelectTrigger aria-label="Filter lokasi" className="h-10 w-full rounded-xl sm:w-48">
                <SelectValue placeholder="Lokasi" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua lokasi</SelectItem>
                {(locations.data ?? []).map((location) => (
                  <SelectItem key={location.lokasi_id} value={location.lokasi_id}>
                    {location.nama}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={filters.availabilityContext}
              onValueChange={(value) =>
                updateFilter(
                  "availabilityContext",
                  value as InventoryListFilters["availabilityContext"],
                )
              }
            >
              <SelectTrigger aria-label="Filter keadaan unit" className="h-10 w-full rounded-xl sm:w-56">
                <SelectValue placeholder="Keadaan unit" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua keadaan</SelectItem>
                <SelectItem value="ready_now">Siap secara fisik</SelectItem>
                <SelectItem value="rental_active">Sedang disewa</SelectItem>
                <SelectItem value="attention">Perlu perhatian</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={filters.sort}
              onValueChange={(value) => updateFilter("sort", value as InventoryListFilters["sort"])}
            >
              <SelectTrigger aria-label="Urutkan" className="h-10 w-full rounded-xl sm:w-48">
                <SlidersHorizontal className="mr-2 size-4" aria-hidden="true" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="updated_desc">Terbaru diubah</SelectItem>
                <SelectItem value="updated_asc">Terlama diubah</SelectItem>
                <SelectItem value="code_asc">Kode A–Z</SelectItem>
                <SelectItem value="status_asc">Status lalu kode</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </section>
      ) : null}

      <Sheet open={filterOpen} onOpenChange={setFilterOpen}>
        <SheetContent side="right" className="w-full p-0 sm:max-w-md">
          <SheetHeader className="border-b px-5 pb-4 pt-5">
            <SheetTitle>Saring Inventaris</SheetTitle>
            <p className="text-sm text-muted-foreground">Persempit unit tanpa meninggalkan daftar.</p>
          </SheetHeader>
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
            <div className="space-y-2">
              <label className="text-sm font-medium">Status</label>
              <Select value={filters.status} onValueChange={(value) => updateFilter("status", value)}>
                <SelectTrigger aria-label="Status" className="h-11 w-full rounded-xl">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua unit aktif</SelectItem>
                  <SelectItem value="ready">Siap disewakan</SelectItem>
                  <SelectItem value="rented">Sedang disewa</SelectItem>
                  <SelectItem value="inspection_pending">Perlu pemeriksaan</SelectItem>
                  <SelectItem value="maintenance">Perawatan</SelectItem>
                  <SelectItem value="damaged">Rusak</SelectItem>
                  <SelectItem value="lost">Hilang</SelectItem>
                  <SelectItem value="inactive">Dinonaktifkan</SelectItem>
                  <SelectItem value="sold">Terjual</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium">Barang</label>
              <Select value={filters.barangId} onValueChange={(value) => updateFilter("barangId", value)}>
                <SelectTrigger aria-label="Barang" className="h-11 w-full rounded-xl">
                  <SelectValue placeholder="Pilih barang…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua barang</SelectItem>
                  {activeInventoryProducts.map((product) => (
                    <SelectItem key={product.barang_id} value={product.barang_id}>
                      {product.nama}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium">Varian</label>
              <Select
                value={filters.varianBarangId}
                onValueChange={(value) => updateFilter("varianBarangId", value)}
              >
                <SelectTrigger aria-label="Varian" className="h-11 w-full rounded-xl">
                  <SelectValue placeholder="Semua varian" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua varian</SelectItem>
                  <SelectItem value="none">Tanpa varian</SelectItem>
                  {selectedVariants.map((variant) => (
                    <SelectItem key={variant.varian_barang_id} value={variant.varian_barang_id}>
                      {(filters.barangId === "all" ? (productNameById.get(variant.barang_id) ?? "Barang") + " · " : "") + variant.nama}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium">Lokasi</label>
              <Select value={filters.locationId} onValueChange={(value) => updateFilter("locationId", value)}>
                <SelectTrigger aria-label="Lokasi" className="h-11 w-full rounded-xl">
                  <SelectValue placeholder="Pilih lokasi…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua lokasi</SelectItem>
                  {(locations.data ?? []).map((location) => (
                    <SelectItem key={location.lokasi_id} value={location.lokasi_id}>
                      {location.nama}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium">Keadaan unit</label>
              <Select
                value={filters.availabilityContext}
                onValueChange={(value) =>
                  updateFilter(
                    "availabilityContext",
                    value as InventoryListFilters["availabilityContext"],
                  )
                }
              >
                <SelectTrigger aria-label="Keadaan unit" className="h-11 w-full rounded-xl">
                  <SelectValue placeholder="Pilih keadaan unit…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua keadaan</SelectItem>
                  <SelectItem value="ready_now">Siap secara fisik</SelectItem>
                  <SelectItem value="rental_active">Sedang disewa</SelectItem>
                  <SelectItem value="attention">Perlu perhatian</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium">Urutkan</label>
              <Select value={filters.sort} onValueChange={(value) => updateFilter("sort", value as InventoryListFilters["sort"])}>
                <SelectTrigger aria-label="Urutkan" className="h-11 w-full rounded-xl">
                  <SlidersHorizontal className="mr-2 size-4" aria-hidden="true" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="updated_desc">Terbaru diubah</SelectItem>
                  <SelectItem value="updated_asc">Terlama diubah</SelectItem>
                  <SelectItem value="code_asc">Kode A–Z</SelectItem>
                  <SelectItem value="status_asc">Status lalu kode</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <SheetFooter className="border-t bg-background/95 px-5 py-4 backdrop-blur">
            <Button
              type="button"
              variant="outline"
              className="h-11 rounded-xl"
              onClick={() => {
                setFilters(DEFAULT_INVENTORY_FILTERS);
                setFilterOpen(false);
              }}
            >
              Reset
            </Button>
            <Button type="button" className="h-11 rounded-xl" onClick={() => setFilterOpen(false)}>
              Terapkan
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {viewMode === "units" ? (
      <>
      {!units.isPending && !units.error ? (
        <div className="flex items-center justify-between gap-2 px-0.5">
          <InventoryListSummary
            count={units.data?.total ?? 0}
            availabilityContext={filters.availabilityContext}
          />
          <Button
            type="button"
            variant="outline"
            className="h-9 shrink-0 rounded-xl px-3 lg:hidden"
            onClick={() => setFilterOpen(true)}
          >
            <Filter />
            Filter
          </Button>
        </div>
      ) : null}

      {units.isPending ? (
        <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3" aria-busy="true">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-48 rounded-2xl" />
          ))}
        </div>
      ) : units.error ? (
        <Alert variant="destructive">
          <AlertTitle>Data unit belum dapat ditampilkan</AlertTitle>
          <AlertDescription className="gap-3">
            <p>{errorMessage(units.error)}</p>
            <Button variant="outline" size="sm" className="rounded-xl" onClick={() => void units.refetch()}>
              <RefreshCw />
              Coba lagi
            </Button>
          </AlertDescription>
        </Alert>
      ) : units.data?.units.length === 0 ? (
        <Card>
          <CardContent className="flex min-h-72 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
            <div className="grid size-14 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <PackageSearch className="size-7" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-semibold">Belum ada unit barang</h2>
              <p className="mt-1 max-w-md text-sm leading-6 text-muted-foreground">
                Tidak ada unit yang sesuai dengan pencarian atau filter saat ini.
              </p>
            </div>
            {capabilities.mutation && !filters.search && filters.availabilityContext === "all" ? (
              <Button asChild className="rounded-xl">
                <Link to={paths.inventarisCreate}>Daftarkan Unit Pertama</Link>
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="space-y-5 lg:hidden">
            {groupedUnits.map((group) => {
              const coverUrl = productOverview.data?.find((product) => product.barang_id === group.barangId)?.cover_url;
              return (
                <section key={group.barangId} className="space-y-2.5" aria-label={"Unit barang " + group.nama}>
                  <div className="flex min-w-0 items-center gap-3 border-b border-border/70 px-0.5 pb-2.5">
                    <div className="size-10 shrink-0 overflow-hidden rounded-xl border bg-muted/50">
                      {coverUrl ? (
                        <img src={coverUrl} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="grid h-full w-full place-items-center text-muted-foreground">
                          <Boxes className="size-4" aria-hidden="true" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <Link to={paths.inventarisBarang + "/" + group.barangId} className="block truncate text-sm font-semibold hover:underline">
                        {group.nama}
                      </Link>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {group.units.length} unit pada halaman ini
                      </p>
                    </div>
                  </div>
                  <div className="grid gap-3">
                    {group.units.map((unit) => (
                      <UnitCard
                        key={unit.unit_barang_id}
                        unit={unit}
                        href={paths.inventaris + "/" + unit.unit_barang_id}
                        photoUrls={unitPhotoUrlsById.get(unit.unit_barang_id)}
                        showProductName={false}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>

          <Card className="hidden min-w-0 overflow-hidden lg:block">
            <div className="min-w-0 overflow-x-auto">
              <table className="min-w-[960px] w-full text-sm">
                <thead className="border-b bg-muted/35 text-left">
                  <tr>
                    <th className="px-5 py-3 font-medium">Unit</th>
                    <th className="px-5 py-3 font-medium">Varian</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium">Lokasi</th>
                    <th className="px-5 py-3 font-medium">Kondisi</th>
                    <th className="px-5 py-3 font-medium">Penyewaan</th>
                    <th className="px-5 py-3 font-medium">Diperbarui</th>
                    <th className="px-5 py-3 text-right font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {groupedUnits.map((group) => {
                    const coverUrl = productOverview.data?.find((product) => product.barang_id === group.barangId)?.cover_url;
                    return (
                      <Fragment key={group.barangId}>
                        <tr className="border-b bg-muted/25">
                          <td colSpan={8} className="px-5 py-2.5">
                            <div className="flex min-w-0 items-center gap-3">
                              <div className="size-8 shrink-0 overflow-hidden rounded-lg border bg-muted/50">
                                {coverUrl ? (
                                  <img src={coverUrl} alt="" className="h-full w-full object-cover" />
                                ) : (
                                  <div className="grid h-full w-full place-items-center text-muted-foreground">
                                    <Boxes className="size-3.5" aria-hidden="true" />
                                  </div>
                                )}
                              </div>
                              <div className="min-w-0">
                                <Link
                                  to={paths.inventarisBarang + "/" + group.barangId}
                                  className="text-sm font-semibold hover:underline"
                                >
                                  {group.nama}
                                </Link>
                                <p className="text-[11px] text-muted-foreground">
                                  {group.units.length} unit pada halaman ini
                                </p>
                              </div>
                            </div>
                          </td>
                        </tr>
                        {group.units.map((unit) => (
                          <tr key={unit.unit_barang_id} className="border-b last:border-0">
                            <td className="px-5 py-4">
                              <Link
                                to={paths.inventaris + "/" + unit.unit_barang_id}
                                className="group inline-flex flex-col gap-0.5 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <span className="font-semibold">{inventoryUnitDisplayLabel(unit.kode_unit)}</span>
                                <span className="font-mono text-[10px] text-muted-foreground">Kode: {unit.kode_unit}</span>
                              </Link>
                            </td>
                            <td className="px-5 py-4 text-muted-foreground">{unit.varian?.nama ?? "Tanpa varian"}</td>
                            <td className="px-5 py-4"><InventoryStatusBadge status={unit.status} /></td>
                            <td className="px-5 py-4">{unit.lokasi?.nama ?? "Belum ditentukan"}</td>
                            <td className="px-5 py-4">{unit.kondisi_ringkas ?? "Belum dicatat"}</td>
                            <td className="px-5 py-4">
                              {unit.status === "rented" ? (
                                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                                  <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
                                  Penyewaan aktif
                                </span>
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              )}
                            </td>
                            <td className="px-5 py-4 text-xs text-muted-foreground">
                              {formatInventoryDateTime(unit.updated_at)}
                            </td>
                            <td className="px-5 py-4 text-right">
                              <Button asChild variant="ghost" size="sm" className="rounded-lg">
                                <Link to={paths.inventaris + "/" + unit.unit_barang_id}>Lihat detail</Link>
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="flex flex-col gap-3 border-t pt-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <span className="text-xs text-muted-foreground">
              Menampilkan {(filters.page - 1) * filters.pageSize + 1}–{Math.min(filters.page * filters.pageSize, units.data!.total)} dari {units.data!.total} unit · Halaman {filters.page}/{totalPages}
            </span>
            <div className="flex items-center gap-2">
              <Select value={String(filters.pageSize)} onValueChange={(value) => updateFilter("pageSize", Number(value))}>
                <SelectTrigger aria-label="Jumlah unit per halaman" className="h-9 w-[92px] rounded-xl"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="10">10 / hlm</SelectItem>
                  <SelectItem value="20">20 / hlm</SelectItem>
                  <SelectItem value="50">50 / hlm</SelectItem>
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                className="h-9 rounded-xl px-3 text-xs"
                disabled={filters.page <= 1}
                onClick={() => updateFilter("page", filters.page - 1)}
              >
                Sebelumnya
              </Button>
              <Button
                variant="outline"
                className="h-9 rounded-xl px-3 text-xs"
                disabled={filters.page >= totalPages}
                onClick={() => updateFilter("page", filters.page + 1)}
              >
                Berikutnya
              </Button>
            </div>
          </div>
        </>
      )}
      </>
      ) : null}

      {viewMode === "quantity" ? (
        <QuantityStockInventoryView usahaId={context.data.usahaId} canMutate={capabilities.mutation} />
      ) : null}

      {viewMode === "packages" ? (
        packages.isPending ? (
          <div className="grid gap-4 lg:grid-cols-2" aria-busy="true">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-56 rounded-2xl" />
            ))}
          </div>
        ) : packages.error ? (
          <Alert variant="destructive">
            <AlertTitle>Ringkasan paket belum dapat dimuat</AlertTitle>
            <AlertDescription>{errorMessage(packages.error)}</AlertDescription>
          </Alert>
        ) : (
          <InventoryPackageAvailabilityView packages={packages.data ?? []} usahaId={context.data.usahaId} />
        )
      ) : null}

      <Dialog open={Boolean(statusTarget)} onOpenChange={(open) => !open && !productStatusMutation.isPending && setStatusTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{statusTarget?.status === "active" ? "Nonaktifkan barang?" : "Aktifkan barang?"}</DialogTitle>
            <DialogDescription>
              {statusTarget?.status === "active"
                ? "Barang tidak lagi aktif ditawarkan. Data master, unit fisik, dan histori tetap tersimpan; status unit tidak berubah."
                : "Barang kembali aktif di sistem admin. Tampilan website publik tetap mengikuti pengaturannya sendiri."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={productStatusMutation.isPending} onClick={() => setStatusTarget(null)}>Batal</Button>
            <Button
              type="button"
              variant={statusTarget?.status === "active" ? "destructive" : "default"}
              disabled={!statusTarget || productStatusMutation.isPending}
              onClick={() => {
                if (!statusTarget) return;
                productStatusMutation.mutate({
                  product: statusTarget,
                  status: statusTarget.status === "active" ? "inactive" : "active",
                });
              }}
            >
              {productStatusMutation.isPending ? "Menyimpan…" : "Konfirmasi"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <QrLookupDialog open={qrOpen} onOpenChange={setQrOpen} context={context.data} />
      <UnitQrBatchPrintDialog
        open={batchQrOpen}
        onOpenChange={setBatchQrOpen}
        context={context.data}
        units={units.data?.units ?? []}
      />
    </div>
  );
}
