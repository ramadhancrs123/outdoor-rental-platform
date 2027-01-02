import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import {
  AlertCircle, ArrowLeft, Check, CheckCircle2, Clipboard,
  Clock3, Copy, ExternalLink, FileClock, KeyRound, Loader2, MessageCircle,
  Package, RefreshCw, ShieldAlert, ShieldCheck, UserRound,
  Warehouse, X,
} from "lucide-react";
import { useCurrentUsaha } from "@/app/current-usaha-context";
import { appConfig } from "@/app/config";
import { supabase } from "@/app/providers/supabase/client";
import { getMyBusinessPermissions } from "@/features/event-promotions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { SmartBookingStatusBadge } from "@/components/reservasi/reservation-ui";
import { Skeleton } from "@/components/ui/skeleton";
import { createClientId } from "@/lib/client-id";
import { paths } from "@/routes/paths";
import { cn } from "@/lib/utils";
import {
  applyAkashaSmartBookingItemChange,
  getAkashaSmartBooking,
  getAkashaSmartBookingAvailability,
  getAkashaSmartBookingConversion,
  resolveAkashaSmartBookingChange,
  rotateAkashaSmartBookingAccess,
  confirmAkashaSmartBooking,
  getAkashaSmartBookingLockRequirements,
  lockAkashaSmartBookingUnits,
} from "@/features/akasha-smart-booking/service";
import type {
  AkashaSmartBookingAvailability,
  AkashaSmartBookingChangeRequest,
  AkashaSmartBookingLockRequirement,
} from "@/features/akasha-smart-booking/types";
import { createAkashaPortalLink, readAkashaSmartBookingAccess, storeAkashaSmartBookingAccess } from "@/features/akasha-smart-booking/portal-link";
import {
  calculateSmartBookingLineEstimate,
  calculateSmartBookingTariffPeriods,
  formatSmartBookingStayLabel,
  type SmartBookingTariffPeriod,
} from "@/features/akasha-smart-booking/estimate";

type ProposedTarget = {
  kind: "rental" | "sale";
  barang_id?: string | null;
  varian_barang_id?: string | null;
  paket_sewa_id?: string | null;
  jumlah?: number;
};

type CatalogTarget = {
  id: string;
  kind: "rental" | "sale" | "package";
  name: string;
  variant: string | null;
  category: string | null;
  price: number | null;
  duration: string | null;
};

type RotatedAccess = {
  accessCode: string;
  portalLinkUrl: string | null;
  expiresAt: string;
};

type BookingLinePresentation = {
  name: string;
  variant: string | null;
  imageUrl: string | null;
};

function formatDate(value: string | null, timezone = "Asia/Jakarta") {
  if (!value) return "Belum ditentukan";
  const parts = value.split("-").map(Number);
  if (parts.length === 3 && parts.every(Boolean)) {
    return new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "long", year: "numeric", timeZone: timezone })
      .format(new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12)));
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Waktu tidak tersedia";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    timeZone: timezone, hour12: false,
  }).format(date);
}

function daysUntilDate(value: string | null, timezone = "Asia/Jakarta") {
  if (!value) return null;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const date = value.slice(0, 10);
  const parse = (item: string) => {
    const [year, month, day] = item.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((parse(date) - parse(today)) / 86_400_000);
}

function lockRequirementKey(requirement: AkashaSmartBookingLockRequirement) {
  return requirement.line_id + ":" + (requirement.component_id ?? "direct");
}

function formatDateTime(value: string | null, timezone = "Asia/Jakarta") {
  if (!value) return "Belum tersedia";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Waktu tidak tersedia";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    timeZone: timezone, hour12: false,
  }).format(date);
}

function formatCurrency(value: number, currencyCode = "IDR") {
  return new Intl.NumberFormat("id-ID", {
    style: "currency", currency: currencyCode, maximumFractionDigits: 0,
  }).format(value);
}

function availabilityTone(status: string): "success" | "warning" | "danger" | "info" | "neutral" {
  const normalized = status.toLowerCase();
  if (["ready_now", "all_components_ready_now", "available_now"].includes(normalized)) return "success";
  if (["shortage", "insufficient_quantity", "currently_unavailable", "unavailable_now", "one_or_more_components_short", "catalog_unavailable", "package_components_unavailable"].includes(normalized)) return "danger";
  if (["potential_return", "potential_return_may_help", "potential_returns_may_help", "one_or_more_components_need_review"].includes(normalized)) return "warning";
  if (normalized === "other_variants_available") return "info";
  return "neutral";
}

function availabilityBadgeClasses(status: string) {
  const tone = availabilityTone(status);
  return {
    success: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200",
    warning: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200",
    danger: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200",
    info: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900/70 dark:bg-sky-950/40 dark:text-sky-200",
    neutral: "border-border bg-muted/60 text-muted-foreground",
  }[tone];
}

function changeStatusClasses(status: string) {
  const tone = status === "pending" ? "warning" : status === "applied" || status === "approved" ? "success" : status === "rejected" ? "danger" : "neutral";
  return {
    warning: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/35 dark:text-amber-200",
    success: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/35 dark:text-emerald-200",
    danger: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/35 dark:text-rose-200",
    neutral: "border-border bg-muted/60 text-muted-foreground",
  }[tone];
}

function actorLabel(actorType: string) {
  if (actorType === "admin") return "Admin";
  if (actorType === "customer") return "Pelanggan";
  if (actorType === "system") return "Sistem";
  return "Aktivitas";
}

function timelineLabel(type: string) {
  const labels: Record<string, string> = {
    booking_received: "Reservasi diterima",
    booking_reviewed: "Reservasi ditinjau",
    booking_acknowledged: "Reservasi diperiksa",
    booking_confirmed: "Reservasi dikonfirmasi",
    booking_ready_for_checkout: "Siap diproses",
    booking_cancelled: "Reservasi dibatalkan",
    booking_expired: "Reservasi melewati batas waktu",
    booking_fulfilled: "Reservasi selesai",
    access_rotated: "Akses pelanggan diperbarui",
    customer_change_requested: "Pelanggan mengajukan perubahan",
    change_request_applied: "Perubahan diterapkan",
    change_request_approved: "Perubahan disetujui",
    change_request_rejected: "Perubahan ditolak",
  };
  return labels[type] ?? type.replaceAll("_", " ");
}

function BookingItemImage({ src, name }: { src?: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return (
    <div className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl border border-border/70 bg-muted/60 sm:size-16">
      {src && !failed ? (
        <img src={src} alt={name} loading="eager" className="size-full object-cover" onError={() => setFailed(true)} />
      ) : (
        <Package className="size-6 text-muted-foreground/70" aria-hidden="true" />
      )}
    </div>
  );
}

function availabilityCount(label: string, value: number | null | undefined) {
  return (
    <div className="min-w-0 rounded-lg bg-muted/45 px-2 py-1.5">
      <p className="truncate text-[9px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-xs font-semibold tabular-nums">{value == null ? "—" : value}</p>
    </div>
  );
}

function changeTypeLabel(type: string) {
  const labels: Record<string, string> = {
    item_change: "Perubahan daftar barang",
    variant_change: "Perubahan varian",
    quantity_change: "Perubahan jumlah",
    schedule_change: "Perubahan jadwal",
    alternative_interest: "Permintaan alternatif",
    cancellation: "Permintaan pembatalan",
    other: "Permintaan lainnya",
  };
  return labels[type] ?? "Permintaan perubahan";
}

function changeStatusLabel(status: string) {
  const labels: Record<string, string> = {
    pending: "Menunggu pemeriksaan",
    applied: "Sudah diterapkan",
    approved: "Disetujui",
    rejected: "Ditolak",
    withdrawn: "Dibatalkan",
  };
  return labels[status] ?? status;
}

function getProposalItems(payload: Record<string, unknown>): ProposedTarget[] {
  if (!Array.isArray(payload.items)) return [];
  return payload.items.filter((item): item is ProposedTarget =>
    Boolean(item) && typeof item === "object" && !Array.isArray(item),
  );
}

function targetKey(item: ProposedTarget) {
  if (item.paket_sewa_id) return "package:" + item.paket_sewa_id;
  if (item.varian_barang_id) return (item.kind === "sale" ? "sale-variant:" : "variant:") + item.varian_barang_id;
  if (item.barang_id) return (item.kind === "sale" ? "sale-product:" : "product:") + item.barang_id;
  return "";
}

function availabilityLabel(status: string) {
  const labels: Record<string, string> = {
    available_now: "Tersedia saat ini",
    ready_now: "Tersedia saat ini",
    insufficient_quantity: "Stok kurang",
    currently_unavailable: "Belum tersedia",
    unavailable_now: "Belum tersedia",
    potential_return: "Menunggu pengembalian",
    potential_return_may_help: "Menunggu pengembalian",
    potential_returns_may_help: "Menunggu pengembalian",
    other_variants_available: "Varian alternatif tersedia",
    all_components_ready_now: "Semua komponen siap",
    one_or_more_components_need_review: "Perlu pemeriksaan",
    one_or_more_components_short: "Komponen kurang",
    shortage: "Stok kurang",
    catalog_unavailable: "Tidak tersedia di katalog",
    package_components_unavailable: "Komponen belum dipastikan",
    unknown: "Perlu diperiksa",
  };
  return labels[status] ?? "Perlu diperiksa";
}

function targetName(target: ProposedTarget, map: Map<string, CatalogTarget>) {
  const found = map.get(targetKey(target));
  const quantity = Number(target.jumlah) || 1;
  return {
    label: found
      ? (found.kind === "sale" ? "Beli · " : found.kind === "package" ? "Paket · " : "Sewa · ")
        + found.name + (found.variant ? " · " + found.variant : "")
      : "Item tidak lagi tersedia pada katalog publik",
    quantity,
    price: found?.price ?? null,
    duration: found?.duration ?? null,
    category: found?.category ?? null,
  };
}

function Metric({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-lg border border-border/70 bg-muted/20 p-2.5">
      <p className="text-[10px] font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold">{value}</p>
      {detail ? <p className="mt-0.5 text-[10px] text-muted-foreground">{detail}</p> : null}
    </div>
  );
}

export function AkashaSmartBookingShow() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { status: tenantStatus, current, error: tenantError } = useCurrentUsaha();
  const [resolutionNote, setResolutionNote] = useState("");
  const [publicResolutionNote, setPublicResolutionNote] = useState("");
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [dpChoice, setDpChoice] = useState<"none" | "received" | "">("");
  const [dpInput, setDpInput] = useState("");
  const [lockChoice, setLockChoice] = useState<"lock" | "no_lock" | "">("");
  const [lockDialogOpen, setLockDialogOpen] = useState(false);
  const [selectedLockUnits, setSelectedLockUnits] = useState<Record<string, string[]>>({});
  const [confirmationSuccess, setConfirmationSuccess] = useState<{
    dpAmount: number;
    dpPercent: number;
    lockAfterConfirm: boolean;
  } | null>(null);
  const [confirmationSuccessOpen, setConfirmationSuccessOpen] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [adminUrl, setAdminUrl] = useState("");
  const [rotatedAccess, setRotatedAccess] = useState<RotatedAccess | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const itemIdempotencyRef = useRef(new Map<string, string>());
  const rotateIdempotencyRef = useRef<string | null>(null);

  const permissions = useQuery({
    queryKey: ["akasha-smart-booking", "permissions", current?.usahaId],
    enabled: tenantStatus === "ready" && Boolean(current?.usahaId),
    queryFn: () => getMyBusinessPermissions(current!.usahaId),
    staleTime: 30_000,
  });
  const canReview = permissions.isSuccess && permissions.data.includes("reservation.amend");
  const canRotateAccess = permissions.isSuccess && permissions.data.includes("access_control.manage");

  useEffect(() => {
    setRotatedAccess(null);
    if (!canRotateAccess) return;
    const credentials = readAkashaSmartBookingAccess(id);
    if (!credentials) return;
    setRotatedAccess({
      accessCode: credentials.accessCode,
      portalLinkUrl: createAkashaPortalLink(appConfig.akashaPublicSiteUrl, credentials.portalLinkToken),
      expiresAt: credentials.expiresAt,
    });
  }, [id, canRotateAccess]);

  const booking = useQuery({
    queryKey: ["akasha-smart-booking", "detail", current?.usahaId, id],
    enabled: tenantStatus === "ready" && Boolean(current?.usahaId && id),
    queryFn: () => getAkashaSmartBooking(id),
    staleTime: 10_000,
    refetchInterval: 30_000,
  });

  const lockRequirementsQuery = useQuery({
    queryKey: ["akasha-smart-booking", "lock-requirements", current?.usahaId, id, booking.data?.revision],
    enabled: Boolean(lockDialogOpen && canReview && booking.data?.smart_booking_id),
    queryFn: async () => {
      const source = booking.data;
      if (!source || !current?.usahaId) return [];
      const requirements = await getAkashaSmartBookingLockRequirements(source.smart_booking_id);
      const productIds = Array.from(new Set(requirements.map((item) => item.barang_id).filter(Boolean)));
      const variantIds = Array.from(new Set(requirements.map((item) => item.varian_barang_id).filter((value): value is string => Boolean(value))));
      const [productMediaResult, variantMediaResult] = await Promise.all([
        productIds.length
          ? supabase.from("barang_media")
            .select("barang_id,storage_bucket,storage_path,is_cover,urutan")
            .eq("usaha_id", current.usahaId).in("barang_id", productIds).eq("status", "valid")
            .order("is_cover", { ascending: false }).order("urutan", { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        variantIds.length
          ? supabase.from("varian_barang_media")
            .select("varian_barang_id,storage_bucket,storage_path,is_cover,urutan")
            .eq("usaha_id", current.usahaId).in("varian_barang_id", variantIds).eq("status", "valid")
            .order("is_cover", { ascending: false }).order("urutan", { ascending: true })
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (productMediaResult.error) throw productMediaResult.error;
      if (variantMediaResult.error) throw variantMediaResult.error;
      const productImageById = new Map<string, string>();
      const variantImageById = new Map<string, string>();
      for (const media of productMediaResult.data ?? []) {
        if (!productImageById.has(media.barang_id)) {
          productImageById.set(media.barang_id, supabase.storage.from(media.storage_bucket).getPublicUrl(media.storage_path).data.publicUrl);
        }
      }
      for (const media of variantMediaResult.data ?? []) {
        if (!variantImageById.has(media.varian_barang_id)) {
          variantImageById.set(media.varian_barang_id, supabase.storage.from(media.storage_bucket).getPublicUrl(media.storage_path).data.publicUrl);
        }
      }
      const pickupAt = source.requested_pickup_at
        ?? (source.requested_pickup_date ? source.requested_pickup_date + "T00:00:00+07:00" : null);
      const returnAt = source.requested_return_at
        ?? (source.requested_return_date
          ? new Date(new Date(source.requested_return_date + "T00:00:00+07:00").getTime() + 86_400_000 - 1000).toISOString()
          : null);
      if (!pickupAt || !returnAt) throw new Error("Jadwal pengambilan dan pengembalian belum ditentukan.");
      return Promise.all(requirements.map(async (requirement) => {
        if (requirement.inventory_mode !== "serialized" || !Number.isInteger(Number(requirement.required_quantity))) {
          return {
            ...requirement,
            image_url: (requirement.varian_barang_id ? variantImageById.get(requirement.varian_barang_id) : null)
              ?? productImageById.get(requirement.barang_id)
              ?? null,
            units: [],
            unsupported: true as const,
          };
        }
        const { data, error } = await supabase.rpc("find_inventory_unit_candidates", {
          p_usaha_id: current.usahaId,
          p_barang_id: requirement.barang_id,
          p_varian_barang_id: requirement.varian_barang_id,
          p_start_at: pickupAt,
          p_end_at: returnAt,
          p_preferred_unit_id: null,
          p_exclude_penyewaan_id: null,
          p_limit: 100,
        });
        if (error) throw error;
        const units = ((data ?? []) as Array<{
          unit_barang_id: string; unit_code: string; status: string;
          lokasi_nama: string | null; eligibility: boolean; conflict: boolean;
        }>).filter((unit) => unit.status === "ready" && unit.eligibility === true && unit.conflict !== true);
        return {
          ...requirement,
          image_url: (requirement.varian_barang_id ? variantImageById.get(requirement.varian_barang_id) : null)
            ?? productImageById.get(requirement.barang_id)
            ?? null,
          units,
          unsupported: false as const,
        };
      }));
    },
    staleTime: 0,
  });

  const bookingImages = useQuery({
    queryKey: ["akasha-smart-booking", "detail-presentation", booking.data?.usaha_id, booking.data?.lines.map((line) => line.line_id)],
    enabled: Boolean(booking.data?.usaha_id && booking.data.lines.length),
    queryFn: async (): Promise<Map<string, BookingLinePresentation>> => {
      const source = booking.data;
      if (!source) return new Map<string, BookingLinePresentation>();
      const directProductIds = Array.from(new Set(source.lines.map((line) => line.barang_id).filter((value): value is string => Boolean(value))));
      const variantIds = Array.from(new Set(source.lines.map((line) => line.varian_barang_id).filter((value): value is string => Boolean(value))));
      const packageIds = Array.from(new Set(source.lines.map((line) => line.paket_sewa_id).filter((value): value is string => Boolean(value))));

      const [variantParents, variants, packages] = await Promise.all([
        variantIds.length
          ? supabase.from("varian_barang").select("varian_barang_id,barang_id,nama").eq("usaha_id", source.usaha_id).in("varian_barang_id", variantIds)
          : Promise.resolve({ data: [], error: null }),
        variantIds.length
          ? supabase.from("varian_barang_media").select("varian_barang_id,storage_bucket,storage_path,is_cover,urutan,status").eq("usaha_id", source.usaha_id).in("varian_barang_id", variantIds).eq("status", "valid").order("is_cover", { ascending: false }).order("urutan", { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        packageIds.length
          ? supabase.from("paket_sewa").select("paket_sewa_id,nama").eq("usaha_id", source.usaha_id).in("paket_sewa_id", packageIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      for (const result of [variantParents, variants, packages]) if (result.error) throw result.error;

      const productIdByVariant = new Map((variantParents.data ?? []).map((row) => [row.varian_barang_id, row.barang_id]));
      const variantNameById = new Map((variantParents.data ?? []).map((row) => [row.varian_barang_id, row.nama]));
      const packageNameById = new Map((packages.data ?? []).map((row) => [row.paket_sewa_id, row.nama]));
      const productIds = Array.from(new Set([
        ...directProductIds,
        ...Array.from(productIdByVariant.values()),
      ]));
      const [products, productMedia, packageMedia] = await Promise.all([
        productIds.length
          ? supabase.from("barang").select("barang_id,nama").eq("usaha_id", source.usaha_id).in("barang_id", productIds)
          : Promise.resolve({ data: [], error: null }),
        productIds.length
          ? supabase.from("barang_media").select("barang_id,storage_bucket,storage_path,is_cover,urutan,status").eq("usaha_id", source.usaha_id).in("barang_id", productIds).eq("status", "valid").order("is_cover", { ascending: false }).order("urutan", { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        packageIds.length
          ? supabase.from("paket_media").select("paket_sewa_id,storage_bucket,storage_path,is_cover,urutan,status").eq("usaha_id", source.usaha_id).in("paket_sewa_id", packageIds).eq("status", "valid").order("is_cover", { ascending: false }).order("urutan", { ascending: true })
          : Promise.resolve({ data: [], error: null }),
      ]);
      for (const result of [products, productMedia, packageMedia]) if (result.error) throw result.error;

      const productNameById = new Map((products.data ?? []).map((row) => [row.barang_id, row.nama]));
      const toUrl = (bucket: string, path: string) => supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
      const productCovers = new Map<string, string>();
      const variantCovers = new Map<string, string>();
      const packageCovers = new Map<string, string>();
      for (const row of productMedia.data ?? []) if (!productCovers.has(row.barang_id)) productCovers.set(row.barang_id, toUrl(row.storage_bucket, row.storage_path));
      for (const row of variants.data ?? []) if (!variantCovers.has(row.varian_barang_id)) variantCovers.set(row.varian_barang_id, toUrl(row.storage_bucket, row.storage_path));
      for (const row of packageMedia.data ?? []) if (!packageCovers.has(row.paket_sewa_id)) packageCovers.set(row.paket_sewa_id, toUrl(row.storage_bucket, row.storage_path));

      return new Map(source.lines.map((line) => {
        const parentProductId = line.barang_id ?? (line.varian_barang_id ? productIdByVariant.get(line.varian_barang_id) : null) ?? null;
        const productName = parentProductId ? productNameById.get(parentProductId) : null;
        const variantName = line.varian_barang_id ? variantNameById.get(line.varian_barang_id) : null;
        const packageName = line.paket_sewa_id ? packageNameById.get(line.paket_sewa_id) : null;
        return [line.line_id, {
          name: packageName ?? productName ?? line.name,
          variant: line.variant ?? variantName ?? null,
          imageUrl: (line.paket_sewa_id ? packageCovers.get(line.paket_sewa_id) : null)
            ?? (line.varian_barang_id ? variantCovers.get(line.varian_barang_id) : null)
            ?? (parentProductId ? productCovers.get(parentProductId) : null)
            ?? null,
        }];
      }));
    },
    staleTime: 5 * 60_000,
  });

  const rentalTariffIds = useMemo(() => Array.from(new Set(
    (booking.data?.lines ?? [])
      .filter((line) => line.kind === "rental")
      .map((line) => line.tarif_sewa_id)
      .filter((tariffId): tariffId is string => Boolean(tariffId)),
  )), [booking.data?.lines]);

  const bookingTariffs = useQuery({
    queryKey: ["akasha-smart-booking", "tariffs", booking.data?.usaha_id, rentalTariffIds],
    enabled: Boolean(booking.data?.usaha_id && rentalTariffIds.length > 0),
    queryFn: async () => {
      if (!booking.data?.usaha_id || rentalTariffIds.length === 0) return new Map<string, SmartBookingTariffPeriod>();
      const { data, error } = await supabase
        .from("tarif_sewa")
        .select("tarif_sewa_id,durasi_unit,durasi_nilai")
        .eq("usaha_id", booking.data.usaha_id)
        .in("tarif_sewa_id", rentalTariffIds);
      if (error) throw error;
      return new Map((data ?? []).map((tariff) => [tariff.tarif_sewa_id, {
        durasi_unit: tariff.durasi_unit,
        durasi_nilai: Number(tariff.durasi_nilai),
      }]));
    },
    staleTime: 60_000,
  });

  const conversion = useQuery({
    queryKey: ["akasha-smart-booking", "conversion", current?.usahaId, id],
    enabled: tenantStatus === "ready" && Boolean(current?.usahaId && id),
    queryFn: () => getAkashaSmartBookingConversion(id),
    staleTime: 15_000,
  });

  const availability = useQuery<AkashaSmartBookingAvailability>({
    queryKey: ["akasha-smart-booking", "availability", current?.usahaId, id],
    enabled: tenantStatus === "ready" && Boolean(current?.usahaId && id),
    queryFn: () => getAkashaSmartBookingAvailability(id),
    staleTime: 30_000,
    refetchInterval: 90_000,
  });

  const targetCatalog = useQuery({
    queryKey: ["akasha-smart-booking", "catalog-targets", current?.usahaId],
    enabled: tenantStatus === "ready" && Boolean(current?.usahaId),
    queryFn: async () => {
      if (!current?.usahaId) throw new Error("Usaha aktif belum tersedia.");
      const [rental, sale, packages] = await Promise.all([
        supabase.from("v_public_katalog_rental").select("barang_id,varian_barang_id,barang_nama,varian_nama,kategori_nama,harga_efektif,durasi_nilai,durasi_unit").eq("usaha_id", current.usahaId),
        supabase.from("v_public_katalog_jual").select("barang_id,varian_barang_id,barang_nama,varian_nama,kategori_nama,harga_efektif").eq("usaha_id", current.usahaId),
        supabase.from("v_public_paket_sewa").select("paket_sewa_id,nama").eq("usaha_id", current.usahaId).eq("status", "active"),
      ]);
      if (rental.error) throw rental.error;
      if (sale.error) throw sale.error;
      if (packages.error) throw packages.error;
      const map = new Map<string, CatalogTarget>();
      for (const row of rental.data ?? []) {
        const duration = row.durasi_nilai && row.durasi_unit ? row.durasi_nilai + " " + row.durasi_unit : null;
        const target: CatalogTarget = {
          id: row.varian_barang_id ? "variant:" + row.varian_barang_id : "product:" + row.barang_id,
          kind: "rental",
          name: row.barang_nama,
          variant: row.varian_nama,
          category: row.kategori_nama,
          price: row.harga_efektif === null ? null : Number(row.harga_efektif),
          duration,
        };
        map.set(target.id, target);
      }
      for (const row of sale.data ?? []) {
        const target: CatalogTarget = {
          id: row.varian_barang_id ? "sale-variant:" + row.varian_barang_id : "sale-product:" + row.barang_id,
          kind: "sale",
          name: row.barang_nama,
          variant: row.varian_nama,
          category: row.kategori_nama,
          price: row.harga_efektif === null ? null : Number(row.harga_efektif),
          duration: null,
        };
        map.set(target.id, target);
      }
      for (const row of packages.data ?? []) {
        map.set("package:" + row.paket_sewa_id, {
          id: "package:" + row.paket_sewa_id,
          kind: "package",
          name: row.nama,
          variant: null,
          category: "Paket sewa",
          price: null,
          duration: null,
        });
      }
      return map;
    },
    staleTime: 60_000,
  });

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["akasha-smart-booking", "detail", current?.usahaId, id] }),
      queryClient.invalidateQueries({ queryKey: ["akasha-smart-booking", "availability", current?.usahaId, id] }),
      queryClient.invalidateQueries({ queryKey: ["akasha-smart-booking", "list", current?.usahaId] }),
      queryClient.invalidateQueries({ queryKey: ["akasha-smart-booking", "summary", current?.usahaId] }),
    ]);
  };

  const confirmationMutation = useMutation({
    mutationFn: async (input: { dpAmount: number; lockAfterConfirm: boolean }) => {
      if (!booking.data || !canReview) throw new Error("Akses untuk mengonfirmasi booking tidak diberikan.");
      return confirmAkashaSmartBooking({
        smartBookingId: booking.data.smart_booking_id,
        expectedRevision: booking.data.revision,
        dpAmount: input.dpAmount,
      });
    },
    onSuccess: async (result, variables) => {
      setActionError(null);
      setActionMessage(null);
      setConfirmationSuccess({
        dpAmount: result.dp_amount,
        dpPercent: result.dp_percent,
        lockAfterConfirm: result.dp_amount > 0 && variables.lockAfterConfirm,
      });
      setConfirmDialogOpen(false);
      setDpChoice("");
      setDpInput("");
      setLockChoice("");
      setConfirmationSuccessOpen(true);
      void refreshAll().catch(() => {
        setActionError("Konfirmasi sudah tersimpan, tetapi detail belum berhasil diperbarui. Muat ulang halaman untuk melihat data terbaru.");
      });
    },
    onError: (error: unknown) => setActionError(error instanceof Error ? error.message : "Konfirmasi booking gagal disimpan."),
  });

  const lockUnitsMutation = useMutation({
    mutationFn: async () => {
      const source = booking.data;
      const requirements = lockRequirementsQuery.data ?? [];
      if (!source || !canReview) throw new Error("Akses untuk mengunci barang tidak diberikan.");
      if (!requirements.length) throw new Error("Booking ini tidak memiliki unit fisik rental untuk dikunci.");
      const units = requirements.flatMap((requirement) => {
        const ids = selectedLockUnits[lockRequirementKey(requirement)] ?? [];
        return ids.map((unitBarangId) => ({
          line_id: requirement.line_id,
          component_id: requirement.component_id,
          unit_barang_id: unitBarangId,
        }));
      });
      const requirementComplete = requirements.every((requirement) => {
        const ids = selectedLockUnits[lockRequirementKey(requirement)] ?? [];
        return !("unsupported" in requirement && requirement.unsupported)
          && ids.length === Number(requirement.required_quantity);
      });
      if (!requirementComplete) throw new Error("Pilih unit fisik sesuai jumlah setiap barang.");
      if (new Set(units.map((unit) => unit.unit_barang_id)).size !== units.length) {
        throw new Error("Satu unit fisik tidak boleh dipilih lebih dari satu kali.");
      }
      return lockAkashaSmartBookingUnits({
        smartBookingId: source.smart_booking_id,
        expectedRevision: source.revision,
        units,
        idempotencyKey: "smart-booking-lock-" + createClientId(),
        requestId: createClientId(),
      });
    },
    onSuccess: async (result) => {
      setLockDialogOpen(false);
      setSelectedLockUnits({});
      setActionError(null);
      setActionMessage(result.locked_unit_count + " unit fisik berhasil dikunci untuk booking.");
      await refreshAll();
      await queryClient.invalidateQueries({ queryKey: ["inventaris"] });
    },
    onError: (error: unknown) => setActionError(error instanceof Error ? error.message : "Penguncian barang gagal."),
  });

  const changeMutation = useMutation({
    mutationFn: async (input: { change: AkashaSmartBookingChangeRequest; decision: "approved" | "rejected" }) => {
      if (!booking.data || !canReview) throw new Error("Akses untuk meninjau perubahan tidak diberikan.");
      const { change, decision } = input;
      const itemTypes = ["item_change", "variant_change", "quantity_change", "alternative_interest"];
      if (decision === "approved" && itemTypes.includes(change.type)) {
        const keyName = change.id + ":" + booking.data.revision;
        let idempotencyKey = itemIdempotencyRef.current.get(keyName);
        if (!idempotencyKey) {
          idempotencyKey = "smart-booking-item-apply-" + createClientId();
          itemIdempotencyRef.current.set(keyName, idempotencyKey);
        }
        return applyAkashaSmartBookingItemChange({
          changeRequestId: change.id,
          expectedRevision: booking.data.revision,
          idempotencyKey,
          resolutionNote: resolutionNote.trim() || null,
          publicResolutionNote: publicResolutionNote.trim() || null,
        });
      }

      const payload = change.payload as Record<string, unknown>;
      const schedulePayload = change.type === "schedule_change" && decision === "approved"
        ? {
            requested_pickup_date: typeof payload.requested_pickup_date === "string" ? payload.requested_pickup_date : undefined,
            requested_return_date: typeof payload.requested_return_date === "string" ? payload.requested_return_date : undefined,
            requested_pickup_at: typeof payload.requested_pickup_at === "string" ? payload.requested_pickup_at : null,
            requested_return_at: typeof payload.requested_return_at === "string" ? payload.requested_return_at : null,
          }
        : null;
      return resolveAkashaSmartBookingChange({
        changeRequestId: change.id,
        decision,
        expectedRevision: booking.data.revision,
        resolutionNote: resolutionNote.trim() || null,
        publicResolutionNote: publicResolutionNote.trim() || null,
        schedulePayload,
      });
    },
    onSuccess: async (result) => {
      setActionError(null);
      setActionMessage(result.request_status === "applied"
        ? "Data reservasi berhasil diperbarui."
        : result.request_status === "approved"
          ? "Permintaan berhasil disetujui."
          : "Permintaan perubahan ditolak.");
      setResolutionNote("");
      setPublicResolutionNote("");
      await refreshAll();
    },
    onError: (error: unknown) => setActionError(error instanceof Error ? error.message : "Permintaan gagal diselesaikan."),
  });

  const accessMutation = useMutation({
    mutationFn: async () => {
      if (!booking.data || !canRotateAccess) throw new Error("Akses pelanggan belum tersedia untuk akun ini.");
      if (!rotateIdempotencyRef.current) {
        rotateIdempotencyRef.current = "smart-booking-access-" + createClientId();
      }
      return rotateAkashaSmartBookingAccess(booking.data.smart_booking_id, rotateIdempotencyRef.current);
    },
    onSuccess: (result) => {
      const portalLinkUrl = typeof result.portal_link_token === "string"
        ? createAkashaPortalLink(appConfig.akashaPublicSiteUrl, result.portal_link_token)
        : null;
      if (typeof result.access_code === "string" && typeof result.portal_link_token === "string") {
        storeAkashaSmartBookingAccess(
          booking.data?.smart_booking_id ?? id,
          result.access_code,
          result.portal_link_token,
          result.expires_at,
        );
      }
      setRotatedAccess({
        accessCode: result.access_code,
        portalLinkUrl,
        expiresAt: result.expires_at,
      });
      setActionError(null);
      setActionMessage("Kode akses dan tautan pribadi pelanggan telah diperbarui. Bagikan secara langsung kepada pelanggan.");
      rotateIdempotencyRef.current = null;
    },
    onError: (error: unknown) => {
      rotateIdempotencyRef.current = null;
      setActionError(error instanceof Error ? error.message : "Akses pelanggan gagal diperbarui.");
    },
  });

  const detail = booking.data;
  const pendingChanges = detail?.change_requests.filter((change) => change.status === "pending") ?? [];
  const proposedCatalog = targetCatalog.data ?? new Map<string, CatalogTarget>();
  const closed = detail ? ["cancelled", "expired", "fulfilled"].includes(detail.workflow_status) : false;
  const canConfirm = detail
    ? !closed
      && pendingChanges.length === 0
      && ["received", "reviewing", "acknowledged", "change_requested"].includes(detail.workflow_status)
    : false;
  const canPrepareCheckout = Boolean(
    detail && canReview && detail.workflow_status === "ready_for_checkout"
      && pendingChanges.length === 0 && !conversion.data,
  );
  const businessTimezone = detail?.business_timezone ?? "Asia/Jakarta";
  const recordedDp = detail?.dp_amount ?? null;
  const daysToPickup = daysUntilDate(detail?.requested_pickup_date ?? null, businessTimezone);
  const pickupLockHint = daysToPickup === null
    ? "Jadwal pengambilan belum ditentukan."
    : daysToPickup > 3
      ? "Pengambilan " + daysToPickup + " hari lagi. Jika dikunci sekarang, unit langsung keluar dari stok siap sewa."
      : daysToPickup >= 0
        ? "Pengambilan dalam " + daysToPickup + " hari. Pastikan unit benar-benar sudah dipisahkan dari gudang."
        : "Tanggal pengambilan sudah lewat. Periksa jadwal sebelum mengunci barang.";
  const pickupNoLockHint = daysToPickup !== null && daysToPickup > 3
    ? "Unit tetap dapat disewakan. Pengingat masuk pada H-3, H-2, dan H-1 agar admin memeriksa serta mengunci secara manual."
    : "Unit tetap masuk stok siap sewa sampai admin mengunci secara manual.";
  const selectedLockTotal = (lockRequirementsQuery.data ?? []).reduce(
    (sum, requirement) => sum + (selectedLockUnits[lockRequirementKey(requirement)] ?? []).length,
    0,
  );
  const lockRequirements = lockRequirementsQuery.data ?? [];
  const lockRequirementsComplete = lockRequirements.length > 0
    && lockRequirements.every((requirement) =>
      !("unsupported" in requirement && requirement.unsupported)
      && (selectedLockUnits[lockRequirementKey(requirement)] ?? []).length === Number(requirement.required_quantity),
    );
  const recordedDpPercent = recordedDp !== null && (detail?.quote_total ?? 0) > 0
    ? (recordedDp / (detail?.quote_total ?? 1)) * 100
    : null;
  const dpInputAmount = dpInput.trim() === "" ? null : Number(dpInput);
  const dpInputValid = dpChoice === "none"
    || (dpChoice === "received"
      && dpInputAmount !== null
      && Number.isInteger(dpInputAmount)
      && dpInputAmount > 0
      && dpInputAmount <= (detail?.quote_total ?? 0));
  const dpInputPercent = dpChoice === "received" && dpInputAmount !== null && (detail?.quote_total ?? 0) > 0
    ? (dpInputAmount / (detail?.quote_total ?? 1)) * 100
    : null;
  const bookingDpPercentLabel = recordedDpPercent === null
    ? null
    : recordedDpPercent.toLocaleString("id-ID", { maximumFractionDigits: 1 }) + "%";
  const bookingTariffMap = bookingTariffs.data ?? new Map<string, SmartBookingTariffPeriod>();
  const estimatedLines = (detail?.lines ?? []).map((line) => {
    const tariff = line.tarif_sewa_id ? bookingTariffMap.get(line.tarif_sewa_id) ?? null : null;
    const periods = line.kind === "rental"
      ? calculateSmartBookingTariffPeriods(detail?.requested_pickup_date ?? null, detail?.requested_return_date ?? null, tariff)
      : 1;
    const estimatedPeriods = periods ?? 1;
    return {
      line,
      periods,
      estimatedPeriods,
      estimatedSubtotal: calculateSmartBookingLineEstimate(line.quantity, line.unit_price, estimatedPeriods),
      normalSubtotal: calculateSmartBookingLineEstimate(line.quantity, line.normal_price, estimatedPeriods),
    };
  });
  const estimatedBookingTotal = estimatedLines.reduce((sum, entry) => sum + entry.estimatedSubtotal, 0);
  const unresolvedEstimateLineCount = estimatedLines.filter((entry) => entry.line.kind === "rental" && entry.periods === null).length;
  const requestedStayLabel = formatSmartBookingStayLabel(
    detail?.requested_pickup_date ?? null,
    detail?.requested_return_date ?? null,
  );
  const bookingSummary = useMemo(() => {
    if (!detail) return "";
    const lines = detail.lines.map((line) => {
      const kind = line.kind === "rental" ? "Sewa" : "Beli";
      const name = line.name + (line.variant ? " · " + line.variant : "");
      return kind + " · " + name + " × " + line.quantity;
    });
    return [
      "Reservasi Akasha Outdoor " + detail.reference_code,
      "Pelanggan: " + detail.customer_name,
      "WhatsApp: " + detail.customer_phone,
      "Pengambilan: " + formatDate(detail.requested_pickup_date, businessTimezone),
      "Pengembalian: " + formatDate(detail.requested_return_date, businessTimezone),
      "Durasi estimasi: " + (requestedStayLabel ?? "Belum ditentukan"),
      ...lines,
      "Perkiraan total sewa + beli: " + formatCurrency(estimatedBookingTotal, detail.currency_code),
      detail.stock_lock_status === "locked"
        ? "Unit fisik booking sudah dikunci oleh admin."
        : "Unit fisik belum dikunci; ketersediaan akan diperiksa saat transaksi.",
    ].join("\\n");
  }, [detail, businessTimezone, requestedStayLabel, estimatedBookingTotal]);

  useEffect(() => {
    if (!id || typeof window === "undefined") return;
    const url = window.location.origin + paths.reservasi + "/" + id;
    setAdminUrl(url);
    let active = true;
    void QRCode.toDataURL(url, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 220,
      color: { dark: "#1D1916", light: "#FFFFFF" },
    }).then((dataUrl) => {
      if (active) setQrUrl(dataUrl);
    }).catch(() => {
      if (active) setQrUrl(null);
    });
    return () => { active = false; };
  }, [id]);

  async function copyValue(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      setActionError("Clipboard tidak tersedia. Salin teks secara manual.");
    }
  }

  function handleStatusChange() {
    confirmationMutation.reset();
    setActionError(null);
    setDpChoice("");
    setDpInput("");
    setLockChoice("");
    setConfirmDialogOpen(true);
  }

  function handleConfirmBooking() {
    if (!detail || !dpChoice) return;
    const amount = dpChoice === "none" ? 0 : Number(dpInput);
    if (!Number.isInteger(amount) || amount < 0 || amount > detail.quote_total || (dpChoice === "received" && amount <= 0)) {
      setActionError("Nominal DP harus berupa angka rupiah bulat, lebih dari Rp0, dan tidak melebihi total booking.");
      return;
    }
    if (dpChoice === "received" && !lockChoice) {
      setActionError("Pilih Kunci barang atau Tidak kunci barang.");
      return;
    }
    setActionError(null);
    confirmationMutation.mutate({
      dpAmount: amount,
      lockAfterConfirm: dpChoice === "received" && lockChoice === "lock",
    });
  }

  async function handleRotateAccess() {
    if (!window.confirm("Terbitkan kode akses dan tautan pribadi baru? Akses sebelumnya akan dicabut.")) return;
    setRotatedAccess(null);
    accessMutation.mutate();
  }

  if (tenantStatus === "loading" || booking.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-20 rounded-xl" />
        <div className="grid gap-3 md:grid-cols-2"><Skeleton className="h-48 rounded-xl" /><Skeleton className="h-48 rounded-xl" /></div>
      </div>
    );
  }

  if (tenantStatus === "error" || !current) {
    return <Alert variant="destructive"><AlertTitle>Usaha aktif belum tersedia</AlertTitle><AlertDescription>{tenantError?.message ?? "Pilih usaha aktif."}</AlertDescription></Alert>;
  }

  if (booking.error || !detail) {
    return (
      <div className="space-y-3">
        <Button variant="ghost" size="sm" onClick={() => navigate(paths.reservasi)}><ArrowLeft className="size-4" /> Kembali ke Reservasi</Button>
        <Alert variant="destructive"><AlertCircle className="size-4" /><AlertTitle>Detail Reservasi belum dapat dimuat</AlertTitle><AlertDescription>{booking.error?.message ?? "Reservasi tidak ditemukan atau akun Anda tidak memiliki akses."}</AlertDescription></Alert>
      </div>
    );
  }

  const waPhone = detail.customer_phone_normalized.replace(/[^0-9]/g, "");
  const waText = "Halo " + detail.customer_name + ", kami dari Akasha Outdoor ingin menindaklanjuti reservasi " + detail.reference_code + ".";
  const waLink = waPhone ? "https://wa.me/" + waPhone + "?text=" + encodeURIComponent(waText) : null;

  return (
    <main className="mx-auto w-full max-w-6xl space-y-3 pb-8 sm:space-y-4" data-testid="akasha-smart-booking-detail">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" asChild>
          <Link to={paths.reservasi}><ArrowLeft className="size-3.5" /> Reservasi</Link>
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 px-2.5 text-xs"
          onClick={() => { void booking.refetch(); void availability.refetch(); void bookingImages.refetch(); }}
          disabled={booking.isFetching || availability.isFetching || bookingImages.isFetching}
        >
          <RefreshCw className={"size-3.5 " + (booking.isFetching || availability.isFetching || bookingImages.isFetching ? "animate-spin" : "")} />
          Perbarui
        </Button>
      </div>

      <header className="rounded-xl border border-border/70 bg-card p-3.5 sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight sm:text-xl">{detail.reference_code}</h1>
              <SmartBookingStatusBadge status={detail.workflow_status} />
            </div>
            <p className="mt-1 truncate text-sm font-semibold">{detail.customer_name}</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{detail.customer_phone}</p>
            <p className="mt-1 text-[10px] text-muted-foreground">Dibuat {formatDateTime(detail.created_at, businessTimezone)} · diperbarui {formatDateTime(detail.updated_at, businessTimezone)}</p>
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:justify-end">
            {waLink ? (
              <Button variant="outline" size="sm" className="h-8 gap-1.5 px-2.5 text-xs" asChild>
                <a href={waLink} target="_blank" rel="noreferrer"><MessageCircle className="size-3.5" /> WhatsApp</a>
              </Button>
            ) : null}
            <Button variant="outline" size="sm" className="h-8 gap-1.5 px-2.5 text-xs" onClick={() => void copyValue("summary", bookingSummary)}>
              {copied === "summary" ? <Check className="size-3.5" /> : <Clipboard className="size-3.5" />} Salin ringkasan
            </Button>
            {canConfirm && canReview ? (
              <Button type="button" size="sm" className="col-span-2 h-9 gap-1.5 text-xs sm:col-span-1" disabled={confirmationMutation.isPending} onClick={handleStatusChange}>
                <CheckCircle2 className="size-3.5" /> Konfirmasi & siapkan checkout
              </Button>
            ) : null}
            {detail.dp_amount !== null && detail.dp_amount > 0 && detail.stock_lock_status !== "locked" && canReview && !closed ? (
              <Button type="button" variant="outline" size="sm" className="col-span-2 h-9 gap-1.5 text-xs sm:col-span-1" onClick={() => { setSelectedLockUnits({}); setLockDialogOpen(true); }}>
                <Warehouse className="size-3.5" /> Kunci barang
              </Button>
            ) : null}
            {canPrepareCheckout ? (
              <Button asChild size="sm" className="col-span-2 h-9 gap-1.5 text-xs sm:col-span-1">
                <Link to={paths.penyewaan + "/walk-in?smart_booking_id=" + encodeURIComponent(detail.smart_booking_id)}>
                  <ExternalLink className="size-3.5" /> Siapkan transaksi
                </Link>
              </Button>
            ) : null}
          </div>
        </div>
        {detail.workflow_status === "ready_for_checkout" ? (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.045] px-3 py-2 text-[10px] leading-4 text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
            {detail.stock_lock_status === "locked"
              ? "Unit fisik sudah dipisahkan untuk booking ini."
              : "Unit fisik diperiksa kembali saat transaksi disiapkan."}
          </div>
        ) : null}
      </header>

      {actionError ? (
        <Alert variant="destructive" className="py-2">
          <AlertCircle className="size-4" /><AlertTitle className="text-xs">Aksi belum berhasil</AlertTitle>
          <AlertDescription className="text-xs">{actionError}</AlertDescription>
        </Alert>
      ) : null}
      {actionMessage ? (
        <Alert className="border-emerald-500/25 bg-emerald-500/[0.04] py-2">
          <CheckCircle2 className="size-4 text-emerald-600" /><AlertTitle className="text-xs">Informasi</AlertTitle>
          <AlertDescription className="text-xs">{actionMessage}</AlertDescription>
        </Alert>
      ) : null}
      {permissions.isSuccess && !canReview ? (
        <Alert className="border-amber-500/25 bg-amber-500/[0.04] py-2">
          <ShieldAlert className="size-4 text-amber-600" /><AlertTitle className="text-xs">Mode lihat saja</AlertTitle>
          <AlertDescription className="text-xs">Akun ini dapat melihat reservasi, tetapi tidak memiliki hak untuk mengubah status atau meninjau permintaan.</AlertDescription>
        </Alert>
      ) : null}
      {permissions.isError ? (
        <Alert variant="destructive" className="py-2"><AlertTitle className="text-xs">Hak akses belum dapat diperiksa</AlertTitle><AlertDescription className="text-xs">{permissions.error.message}. Tindakan admin dinonaktifkan.</AlertDescription></Alert>
      ) : null}

      <Tabs defaultValue="detail" className="w-full" data-testid="booking-detail-tabs">
        <TabsList className="grid h-10 w-full grid-cols-3 rounded-xl p-1">
          <TabsTrigger value="detail" className="gap-1.5 text-xs"><UserRound className="size-3.5" /> Detail</TabsTrigger>
          <TabsTrigger value="requests" className="gap-1.5 text-xs">
            <FileClock className="size-3.5" /> Permintaan
            {pendingChanges.length > 0 ? <span className="ml-0.5 rounded-full bg-primary px-1.5 py-0.5 text-[9px] text-primary-foreground">{pendingChanges.length}</span> : null}
          </TabsTrigger>
          <TabsTrigger value="access" className="gap-1.5 text-xs"><KeyRound className="size-3.5" /> Akses</TabsTrigger>
        </TabsList>

        <TabsContent value="detail" className="mt-3 space-y-3">
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_248px]">
            <div className="min-w-0 space-y-3">
              <Card className="border-border/70 shadow-none">
                <CardHeader className="pb-2 pt-3"><CardTitle className="flex items-center gap-2 text-sm"><UserRound className="size-4 text-primary" /> Pelanggan & periode</CardTitle></CardHeader>
                <CardContent className="grid grid-cols-2 gap-2 p-3 pt-1 sm:grid-cols-3">
                  <Metric label="Nama pelanggan" value={detail.customer_name} />
                  <Metric label="Nomor WhatsApp" value={detail.customer_phone} />
                  <Metric label="Pengambilan" value={formatDate(detail.requested_pickup_date, businessTimezone)} />
                  <Metric label="Pengembalian" value={formatDate(detail.requested_return_date, businessTimezone)} />
                  <Metric label="Durasi" value={requestedStayLabel ?? (detail.lines.some((line) => line.kind === "rental") ? "Belum ditentukan" : "—")} />
                  <Metric label="Estimasi total" value={bookingTariffs.isLoading && rentalTariffIds.length > 0 ? "Menghitung…" : formatCurrency(estimatedBookingTotal, detail.currency_code)} detail="Estimasi sewa + beli" />
                </CardContent>
              </Card>

              <Card className="border-border/70 shadow-none">
                <CardHeader className="flex-row items-center justify-between space-y-0 pb-2 pt-3">
                  <CardTitle className="flex items-center gap-2 text-sm"><Package className="size-4 text-primary" /> Barang reservasi</CardTitle>
                  <Badge variant="secondary" className="text-[10px]">{detail.lines.length} jenis</Badge>
                </CardHeader>
                <CardContent className="p-3 pt-0">
                  {estimatedLines.length === 0 ? (
                    <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">Belum ada barang pada reservasi ini.</p>
                  ) : (
                    <div className="divide-y divide-border/60">
                      {estimatedLines.map(({ line, periods, estimatedPeriods, estimatedSubtotal, normalSubtotal }) => (
                        <article key={line.line_id} data-testid="booking-line-item" className="flex min-w-0 gap-2.5 py-3 first:pt-1 last:pb-1">
                          <BookingItemImage src={bookingImages.data?.get(line.line_id)?.imageUrl} name={bookingImages.data?.get(line.line_id)?.name ?? line.name} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-semibold leading-4">{bookingImages.data?.get(line.line_id)?.name ?? line.name}</p>
                                {(bookingImages.data?.get(line.line_id)?.variant ?? line.variant) ? <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{bookingImages.data?.get(line.line_id)?.variant ?? line.variant}</p> : null}
                                <div className="mt-1 flex flex-wrap items-center gap-1">
                                  <Badge variant="outline" className="h-5 px-1.5 text-[9px]">{line.kind === "rental" ? "Sewa" : "Beli"}</Badge>
                                  <span className="text-[10px] text-muted-foreground">{line.quantity} unit</span>
                                  {line.kind === "rental" ? <span className="text-[10px] text-muted-foreground">· {periods === null ? "Durasi belum pasti" : estimatedPeriods + " periode"}</span> : null}
                                </div>
                              </div>
                              <div className="shrink-0 text-right">
                                {line.discount_percent > 0 ? <p className="text-[9px] text-muted-foreground line-through">{formatCurrency(normalSubtotal, line.currency_code)}</p> : null}
                                <p className="text-xs font-bold tabular-nums">{formatCurrency(estimatedSubtotal, line.currency_code)}</p>
                              </div>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[9px] text-muted-foreground">
                              <span>{formatCurrency(line.unit_price, line.currency_code)} / unit</span>
                              {line.kind === "rental" ? <span>· {line.quantity} × {periods === null ? "1" : estimatedPeriods} periode</span> : null}
                              {line.discount_percent > 0 ? <span className="font-medium text-emerald-700 dark:text-emerald-300">· Promo {line.discount_percent}%</span> : null}
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                  {bookingTariffs.isError || unresolvedEstimateLineCount > 0 ? (
                    <Alert className="mt-2 border-amber-500/25 bg-amber-500/[0.04] py-2">
                      <ShieldAlert className="size-3.5 text-amber-600" />
                      <AlertTitle className="text-[11px]">Sebagian durasi belum dapat dihitung</AlertTitle>
                      <AlertDescription className="text-[10px]">Estimasi memakai satu periode dasar untuk item terkait. Periksa tarif dan jam serah-terima saat membuat transaksi.</AlertDescription>
                    </Alert>
                  ) : null}
                  <div className="mt-2 flex items-end justify-between gap-3 border-t border-border/60 pt-2">
                    <div><p className="text-[10px] text-muted-foreground">Perkiraan total</p><p className="text-[9px] text-muted-foreground">Harga akhir dihitung saat transaksi</p></div>
                    <p className="text-base font-bold tracking-tight tabular-nums">{formatCurrency(estimatedBookingTotal, detail.currency_code)}</p>
                  </div>
                  <p className="mt-2 text-[9px] leading-4 text-muted-foreground">Estimasi durasi mengasumsikan jam pengambilan dan pengembalian setara; admin menghitung ulang memakai jam serah-terima aktual.</p>
                </CardContent>
              </Card>

              <Card className="border-border/70 shadow-none">
                <CardHeader className="flex-row items-center justify-between space-y-0 gap-2 pb-2 pt-3">
                  <CardTitle className="flex items-center gap-2 text-sm"><Warehouse className="size-4 text-primary" /> Ketersediaan saat ini</CardTitle>
                  <Badge variant="outline" className="text-[9px]">
                    {detail.stock_lock_status === "locked" ? "Unit fisik terkunci" : "Bukan jaminan stok"}
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-2.5 p-3 pt-0">
                  {availability.isLoading ? <Skeleton className="h-16 rounded-lg" /> : availability.error ? (
                    <Alert variant="destructive" className="py-2"><AlertDescription className="text-xs">{availability.error.message}</AlertDescription></Alert>
                  ) : availability.data ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[9px] text-muted-foreground">
                        <span>Diperiksa {formatDateTime(availability.data.checked_at, businessTimezone)}</span>
                        <span>Toleransi pengembalian {availability.data.return_tolerance_hours} jam</span>
                      </div>
                      {Date.now() - new Date(availability.data.checked_at).getTime() > 180_000 ? (
                        <Alert className="border-amber-500/25 bg-amber-500/[0.04] py-2">
                          <ShieldAlert className="size-3.5 text-amber-600" />
                          <AlertTitle className="text-[11px]">Perlu perbarui informasi stok</AlertTitle>
                          <AlertDescription className="text-[10px]">Pemeriksaan terakhir lebih dari tiga menit.</AlertDescription>
                        </Alert>
                      ) : null}
                      <div className="space-y-2">
                        {availability.data.lines.map((line) => (
                          <article key={line.line_id} className="rounded-lg border border-border/70 p-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-semibold leading-4">{line.item_name}</p>
                                {line.variant_name ? <p className="mt-0.5 text-[10px] text-muted-foreground">{line.variant_name}</p> : null}
                                <p className="mt-1 text-[9px] text-muted-foreground">{line.kind === "rental" ? "Sewa" : "Beli"} · Diminta {line.requested_quantity}</p>
                              </div>
                              <Badge variant="outline" className={cn("shrink-0 text-[9px]", availabilityBadgeClasses(line.status))}>{availabilityLabel(line.status)}</Badge>
                            </div>
                            {line.components.map((component, index) => {
                              const projection = component.availability ?? component;
                              const ready = projection.ready_now_requested_variant ?? projection.ready_now_across_variants;
                              const potential = projection.potential_returns_before_pickup_requested_variant ?? projection.potential_returns_before_pickup_across_variants;
                              const total = projection.total_serialized_units;
                              const currentStock = line.kind === "sale"
                                ? projection.available_now_requested_variant ?? projection.available_now_across_variants
                                : null;
                              return (
                                <div key={component.component_name ?? index} className="mt-2 border-t border-border/60 pt-2">
                                  <div className="flex flex-wrap items-center justify-between gap-1">
                                    <p className="text-[10px] font-medium">{component.component_name ?? projection.product_name ?? line.item_name}</p>
                                    {component.requested_variant ? <span className="text-[9px] text-muted-foreground">{component.requested_variant}</span> : null}
                                  </div>
                                  <div className="mt-1 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                                    {availabilityCount(line.kind === "sale" ? "Tersedia sekarang" : "Siap disewakan", line.kind === "sale" ? currentStock : ready)}
                                    {availabilityCount("Akan kembali", potential)}
                                    {availabilityCount(line.kind === "sale" ? "Total stok" : "Total unit aktif", total)}
                                    {availabilityCount("Diminta", component.required_quantity ?? line.requested_quantity)}
                                  </div>
                                </div>
                              );
                            })}
                          </article>
                        ))}
                      </div>
                      <p className="text-[9px] leading-4 text-muted-foreground">Unit yang masih disewa atau menunggu pemeriksaan belum dihitung siap. Ketersediaan final diperiksa ulang saat checkout.</p>
                    </>
                  ) : <p className="text-xs text-muted-foreground">Informasi ketersediaan belum tersedia.</p>}
                </CardContent>
              </Card>
            </div>

            <aside className="min-w-0">
              <Card className="border-border/70 shadow-none">
                <CardHeader className="flex-row items-center justify-between space-y-0 gap-2 pb-2 pt-3">
                  <CardTitle className="flex items-center gap-1.5 text-sm"><ShieldCheck className="size-4 text-primary" /> Uang muka (DP)</CardTitle>
                  {recordedDp === null ? <Badge variant="outline" className="text-[9px]">Belum dicatat</Badge> : recordedDp > 0 ? <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-[9px] text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/35 dark:text-emerald-200">Diterima</Badge> : <Badge variant="outline" className="text-[9px]">Tanpa DP</Badge>}
                </CardHeader>
                <CardContent className="space-y-2 p-3 pt-0">
                  <div className="flex items-end justify-between gap-2">
                    <div><p className="text-[10px] text-muted-foreground">DP tercatat</p><p className="mt-0.5 text-lg font-bold tracking-tight">{recordedDp === null ? "—" : formatCurrency(recordedDp, detail.currency_code)}</p></div>
                    <p className="text-xs font-semibold text-muted-foreground">{bookingDpPercentLabel ?? "—"}</p>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Persentase DP dari total booking" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.max(0, recordedDpPercent ?? 0))}>
                    <div className="h-full rounded-full bg-primary transition-all" style={{ width: Math.min(100, Math.max(0, recordedDpPercent ?? 0)) + "%" }} />
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2 text-[10px]">
                    <span className="text-muted-foreground">Total booking</span>
                    <span className="font-semibold">{formatCurrency(detail.quote_total, detail.currency_code)}</span>
                  </div>
                  <p className="text-[9px] leading-4 text-muted-foreground">
                    {recordedDp === null ? "DP belum dicatat." : recordedDp > 0 ? "DP hanya catatan booking, bukan pembayaran atau saldo kas." : "Booking dikonfirmasi tanpa DP."}
                  </p>
                </CardContent>
              </Card>
              {detail.workflow_status !== "fulfilled" ? (
              <Card className="mt-3 border-border/70 shadow-none">
                <CardHeader className="flex-row items-center justify-between space-y-0 pb-2 pt-3">
                  <CardTitle className="flex items-center gap-1.5 text-sm"><Warehouse className="size-4 text-primary" /> Barang booking</CardTitle>
                  <Badge variant={detail.stock_lock_status === "locked" ? "default" : "secondary"} className="text-[9px]">
                    {detail.stock_lock_status === "locked" ? "Terkunci" : "Belum dikunci"}
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-2 p-3 pt-0">
                  {detail.stock_lock_status === "locked" ? (
                    <>
                      <p className="text-[10px] text-muted-foreground">{detail.locked_units?.length ?? 0} unit fisik dipisahkan untuk booking ini.</p>
                      <div className="flex flex-wrap gap-1.5">
                        {(detail.locked_units ?? []).map((unit) => (
                          <Badge key={unit.unit_barang_id} variant="outline" className="font-mono text-[9px]">{unit.kode_unit}</Badge>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="text-[10px] leading-4 text-muted-foreground">Unit belum dipisahkan dari stok siap sewa.</p>
                  )}
                </CardContent>
              </Card>
              ) : null}
            </aside>
          </div>
        </TabsContent>

        <TabsContent value="requests" className="mt-3 space-y-3">
          <div className="grid gap-3 xl:grid-cols-2">
            <Card className="border-border/70 shadow-none">
              <CardHeader className="pb-2 pt-3">
                <CardTitle className="flex items-center gap-2 text-sm"><FileClock className="size-4 text-primary" /> Permintaan perubahan</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5 p-3 pt-0">
                {pendingChanges.length === 0 ? (
                  <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">Tidak ada permintaan yang menunggu pemeriksaan.</p>
                ) : pendingChanges.map((change) => {
                  const items = getProposalItems(change.payload);
                  return (
                    <article key={change.id} className="rounded-lg border border-border/70 p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold">{changeTypeLabel(change.type)}</p>
                        <Badge variant="outline" className={cn("text-[9px]", changeStatusClasses(change.status))}>{changeStatusLabel(change.status)}</Badge>
                      </div>
                      {change.reason ? <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">{change.reason}</p> : null}
                      {change.type === "schedule_change" ? (
                        <div className="mt-2 grid grid-cols-2 gap-1.5">
                          <Metric label="Tanggal pengambilan" value={formatDate(typeof change.payload.requested_pickup_date === "string" ? change.payload.requested_pickup_date : null, businessTimezone)} />
                          <Metric label="Tanggal pengembalian" value={formatDate(typeof change.payload.requested_return_date === "string" ? change.payload.requested_return_date : null, businessTimezone)} />
                        </div>
                      ) : null}
                      {items.length > 0 ? (
                        <div className="mt-2 space-y-1">
                          {items.map((item, index) => {
                            const target = targetName(item, proposedCatalog);
                            return (
                              <div key={index} className="flex items-start justify-between gap-2 rounded-md bg-muted/40 px-2 py-1.5">
                                <div className="min-w-0"><p className="text-[11px] font-medium">{target.label}</p><p className="text-[9px] text-muted-foreground">Diminta {target.quantity}{target.category ? " · " + target.category : ""}</p></div>
                                {target.price !== null ? <span className="shrink-0 text-[9px] font-semibold">{formatCurrency(target.price)}{target.duration ? " / " + target.duration : ""}</span> : null}
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                      {change.type === "alternative_interest" ? <p className="mt-1.5 text-[9px] text-muted-foreground">Persetujuan mengganti satu item sumber; item lain tetap dipertahankan.</p> : null}
                      <div className="mt-2 grid grid-cols-2 gap-1.5">
                        <Button size="sm" className="h-8 text-[10px]" disabled={!canReview || changeMutation.isPending || targetCatalog.isLoading} onClick={() => changeMutation.mutate({ change, decision: "approved" })}>
                          {changeMutation.isPending ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}
                          {change.type === "item_change" || change.type === "variant_change" || change.type === "quantity_change" || change.type === "alternative_interest" ? "Terapkan" : "Setujui"}
                        </Button>
                        <Button size="sm" variant="outline" className="h-8 text-[10px]" disabled={!canReview || changeMutation.isPending} onClick={() => changeMutation.mutate({ change, decision: "rejected" })}>
                          <X className="size-3" /> Tolak
                        </Button>
                      </div>
                    </article>
                  );
                })}
                {targetCatalog.error ? <p className="text-[10px] text-amber-700">Nama barang usulan tidak dapat dibaca dari katalog. Ketersediaan akan diperiksa ulang sebelum diterapkan.</p> : null}
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="space-y-1 text-[10px] font-medium">Catatan internal
                    <Textarea value={resolutionNote} onChange={(event) => setResolutionNote(event.target.value)} maxLength={500} rows={2} placeholder="Opsional untuk audit internal" className="min-h-16 text-xs" />
                  </label>
                  <label className="space-y-1 text-[10px] font-medium">Pesan untuk pelanggan
                    <Textarea value={publicResolutionNote} onChange={(event) => setPublicResolutionNote(event.target.value)} maxLength={500} rows={2} placeholder="Pesan yang akan diterima pelanggan" className="min-h-16 text-xs" />
                  </label>
                </div>
                {!canReview ? <p className="text-[9px] text-muted-foreground">Peninjauan membutuhkan hak akses mengubah reservasi.</p> : null}
              </CardContent>
            </Card>

            <Card className="border-border/70 shadow-none">
              <CardHeader className="pb-2 pt-3"><CardTitle className="flex items-center gap-2 text-sm"><Clock3 className="size-4 text-primary" /> Riwayat pelanggan</CardTitle></CardHeader>
              <CardContent className="p-3 pt-0">
                {detail.timeline.length === 0 ? <p className="text-xs text-muted-foreground">Belum ada aktivitas.</p> : (
                  <div className="space-y-0">
                    {detail.timeline.map((event, index) => (
                      <div key={index} className="relative border-l border-border pb-3 pl-3 last:border-0 last:pb-0">
                        <span className="absolute -left-[4px] top-1 size-1.5 rounded-full bg-primary" />
                        <p className="text-[11px] font-semibold">{event.public_message ?? timelineLabel(event.type)}</p>
                        <p className="mt-0.5 text-[9px] text-muted-foreground">{formatDateTime(event.created_at, businessTimezone)} · {actorLabel(event.actor_type)}</p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="access" className="mt-3 space-y-3">
          <div className="grid gap-3 xl:grid-cols-2">
            {conversion.data ? (
              <Card className="border-emerald-500/25 shadow-none">
                <CardHeader className="pb-2 pt-3"><CardTitle className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="size-4" /> Transaksi sudah dibuat</CardTitle></CardHeader>
                <CardContent className="grid grid-cols-2 gap-2 p-3 pt-0">
                  {conversion.data.checkout_number ? <Metric label="Nomor transaksi" value={conversion.data.checkout_number} /> : null}
                  {conversion.data.rental_number ? <Metric label="Nomor penyewaan" value={conversion.data.rental_number} /> : null}
                  {conversion.data.sale_number ? <Metric label="Nomor penjualan" value={conversion.data.sale_number} /> : null}
                  <Metric label="Tanggal transaksi" value={formatDateTime(conversion.data.converted_at, businessTimezone)} />
                  <p className="col-span-2 text-[9px] leading-4 text-muted-foreground">Penetapan unit dan serah-terima dikelola dari halaman Penyewaan.</p>
                </CardContent>
              </Card>
            ) : conversion.isError ? (
              <Alert variant="destructive"><AlertTitle>Referensi transaksi belum dapat dimuat</AlertTitle><AlertDescription className="text-xs">{conversion.error.message}</AlertDescription></Alert>
            ) : null}

            <Card className="border-border/70 shadow-none">
              <CardHeader className="pb-2 pt-3"><CardTitle className="flex items-center gap-2 text-sm"><KeyRound className="size-4 text-primary" /> Akses pelanggan</CardTitle></CardHeader>
              <CardContent className="space-y-2 p-3 pt-0">
                <p className="text-[10px] leading-4 text-muted-foreground">Terbitkan ulang kode dan tautan pribadi jika pelanggan kehilangan akses. Kode lama akan dinonaktifkan.</p>
                <Button className="h-8 w-full text-[10px]" variant="outline" disabled={!canRotateAccess || accessMutation.isPending} onClick={() => void handleRotateAccess()}>
                  {accessMutation.isPending ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />} Buat kode & tautan baru
                </Button>
                {permissions.isSuccess && !canRotateAccess ? <p className="text-[9px] text-muted-foreground">Akun ini tidak memiliki hak mengelola akses pelanggan.</p> : null}
                {rotatedAccess ? (
                  <div className="space-y-2 rounded-lg border border-primary/25 bg-primary/[0.04] p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0"><p className="text-[9px] text-muted-foreground">Kode akses baru</p><code className="text-base font-bold tracking-widest text-primary">{rotatedAccess.accessCode}</code></div>
                      <Button type="button" variant="ghost" size="icon" className="size-8" onClick={() => void copyValue("code", rotatedAccess.accessCode)} aria-label="Salin kode akses">{copied === "code" ? <Check className="size-4" /> : <Copy className="size-4" />}</Button>
                    </div>
                    {rotatedAccess.portalLinkUrl ? (
                      <div><p className="text-[9px] text-muted-foreground">Tautan pribadi</p><p className="mt-0.5 break-all text-[10px] text-primary">{rotatedAccess.portalLinkUrl}</p><Button type="button" variant="outline" size="sm" className="mt-1.5 h-7 w-full text-[10px]" onClick={() => void copyValue("link", rotatedAccess.portalLinkUrl as string)}>{copied === "link" ? <Check className="size-3" /> : <Copy className="size-3" />} Salin tautan</Button></div>
                    ) : null}
                    <p className="text-[9px] text-muted-foreground">Berlaku sampai {formatDateTime(rotatedAccess.expiresAt, businessTimezone)}.</p>
                  </div>
                ) : null}
              </CardContent>
            </Card>

            <Card className="border-border/70 shadow-none">
              <CardHeader className="pb-2 pt-3"><CardTitle className="flex items-center gap-2 text-sm"><Clipboard className="size-4 text-primary" /> QR admin</CardTitle></CardHeader>
              <CardContent className="flex items-center gap-3 p-3 pt-0">
                {qrUrl ? (
                  <div className="grid size-24 shrink-0 place-items-center rounded-lg border bg-white p-1.5"><img src={qrUrl} alt={"QR admin reservasi " + detail.reference_code} className="size-full object-contain" /></div>
                ) : <div className="grid size-24 shrink-0 place-items-center rounded-lg border border-dashed text-[9px] text-muted-foreground">Menyiapkan QR</div>}
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] leading-4 text-muted-foreground">QR hanya dapat dibuka admin setelah masuk ke akun.</p>
                  <Button type="button" variant="outline" size="sm" className="mt-2 h-8 w-full text-[10px]" disabled={!adminUrl} onClick={() => void copyValue("admin-url", adminUrl)}>{copied === "admin-url" ? <Check className="size-3" /> : <Copy className="size-3" />} Salin tautan admin</Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={lockDialogOpen} onOpenChange={(open) => { setLockDialogOpen(open); if (!open) { setSelectedLockUnits({}); lockUnitsMutation.reset(); } }}>
        <DialogContent className="max-h-[92dvh] w-[calc(100%-1rem)] max-w-2xl overflow-y-auto rounded-2xl p-4 sm:p-5">
          <DialogHeader className="space-y-1.5 text-left">
            <DialogTitle className="text-base">Pilih unit fisik booking</DialogTitle>
            <DialogDescription className="text-xs">Pilih unit siap disewakan sesuai jumlah setiap barang.</DialogDescription>
          </DialogHeader>
          {lockRequirementsQuery.isLoading ? (
            <div className="space-y-2"><Skeleton className="h-20 rounded-xl" /><Skeleton className="h-20 rounded-xl" /></div>
          ) : lockRequirementsQuery.isError ? (
            <Alert variant="destructive" className="py-2"><AlertDescription className="text-xs">{lockRequirementsQuery.error.message}</AlertDescription></Alert>
          ) : lockRequirementsQuery.data?.length ? (
            <div className="space-y-3">
              {lockRequirementsQuery.data.map((requirement) => {
                const key = lockRequirementKey(requirement);
                const selected = selectedLockUnits[key] ?? [];
                const unsupported = "unsupported" in requirement && requirement.unsupported;
                return (
                  <section key={key} className="rounded-xl border border-border/70 p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <BookingItemImage
                          src={requirement.image_url ?? bookingImages.data?.get(requirement.line_id)?.imageUrl}
                          name={requirement.item_name}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold">{requirement.item_name}{requirement.variant_name ? " · " + requirement.variant_name : ""}</p>
                          <p className="mt-0.5 text-[10px] text-muted-foreground">Pilih {requirement.required_quantity} unit fisik · {requirement.units?.length ?? 0} siap</p>
                        </div>
                      </div>
                      <Badge variant={selected.length === Number(requirement.required_quantity) ? "default" : "secondary"} className="shrink-0 text-[9px]">
                        {selected.length}/{requirement.required_quantity}
                      </Badge>
                    </div>
                    {unsupported ? (
                      <p className="rounded-lg bg-amber-500/10 p-2 text-[10px] leading-4 text-amber-800 dark:text-amber-200">Barang ini tidak menggunakan unit fisik satuan sehingga tidak dapat dikunci melalui Inventaris.</p>
                    ) : requirement.units.length === 0 ? (
                      <p className="rounded-lg bg-amber-500/10 p-2 text-[10px] leading-4 text-amber-800 dark:text-amber-200">Tidak ada unit siap disewakan yang tersedia untuk periode ini.</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                        {requirement.units.map((unit) => {
                          const checked = selected.includes(unit.unit_barang_id);
                          const usedElsewhere = Object.entries(selectedLockUnits).some(([otherKey, ids]) => otherKey !== key && ids.includes(unit.unit_barang_id));
                          const disabled = usedElsewhere || (!checked && selected.length >= Number(requirement.required_quantity));
                          return (
                            <button
                              key={unit.unit_barang_id}
                              type="button"
                              disabled={disabled}
                              onClick={() => setSelectedLockUnits((current) => {
                                const next = new Set(current[key] ?? []);
                                if (next.has(unit.unit_barang_id)) next.delete(unit.unit_barang_id);
                                else if (!usedElsewhere && next.size < Number(requirement.required_quantity)) next.add(unit.unit_barang_id);
                                return { ...current, [key]: Array.from(next) };
                              })}
                              className={cn(
                                "min-h-14 rounded-lg border px-2.5 py-2 text-left transition",
                                checked ? "border-primary bg-primary/[0.07] ring-1 ring-primary/30" : "border-border/70 hover:bg-muted/50",
                                disabled && "cursor-not-allowed opacity-40",
                              )}
                            >
                              <span className="flex items-center justify-between gap-1">
                                <span className="font-mono text-xs font-semibold">{unit.unit_code}</span>
                                {checked ? <CheckCircle2 className="size-3.5 text-primary" /> : null}
                              </span>
                              <span className="mt-1 block truncate text-[9px] text-muted-foreground">{unit.lokasi_nama ?? "Lokasi belum diatur"}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">Tidak ada kebutuhan unit fisik pada booking ini.</p>
          )}
          {lockUnitsMutation.isError ? <Alert variant="destructive" className="py-2"><AlertDescription className="text-xs">{lockUnitsMutation.error instanceof Error ? lockUnitsMutation.error.message : "Penguncian unit gagal."}</AlertDescription></Alert> : null}
          <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-3">
            <p className="text-[10px] text-muted-foreground">{selectedLockTotal} unit dipilih</p>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" className="h-9 text-xs" onClick={() => setLockDialogOpen(false)} disabled={lockUnitsMutation.isPending}>Batal</Button>
              <Button type="button" size="sm" className="h-9 text-xs" disabled={!lockRequirementsComplete || lockUnitsMutation.isPending} onClick={() => lockUnitsMutation.mutate()}>
                {lockUnitsMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Warehouse className="size-3.5" />}
                Kunci {selectedLockTotal} unit
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDialogOpen} onOpenChange={setConfirmDialogOpen}>
        <DialogContent className="w-[calc(100%-1rem)] max-w-md rounded-2xl p-4 sm:p-5">
          <DialogHeader className="space-y-1.5 text-left">
            <DialogTitle className="text-base">Konfirmasi booking</DialogTitle>
            <DialogDescription className="text-xs leading-5">
              Pilih apakah pelanggan sudah memberikan DP. Booking tetap dapat dikonfirmasi meski belum ada DP.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="rounded-lg bg-muted/40 p-3">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-muted-foreground">Total booking</span>
                <span className="font-semibold">{formatCurrency(detail.quote_total, detail.currency_code)}</span>
              </div>
            </div>
            <RadioGroup
              value={dpChoice}
              onValueChange={(value) => setDpChoice(value as "none" | "received")}
              className="gap-2"
            >
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3">
                <RadioGroupItem value="none" className="mt-0.5" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold">Belum menerima DP</span>
                  <span className="mt-0.5 block text-[10px] text-muted-foreground">Konfirmasi booking tanpa uang muka.</span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3">
                <RadioGroupItem value="received" className="mt-0.5" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold">Sudah menerima DP</span>
                  <span className="mt-0.5 block text-[10px] text-muted-foreground">Catat nominal yang sudah diterima dari pelanggan.</span>
                </span>
              </label>
            </RadioGroup>

            {dpChoice === "received" ? (
              <>
              <div className="space-y-2 rounded-xl border border-primary/20 bg-primary/[0.03] p-3">
                <label htmlFor="booking-dp-amount" className="block text-xs font-semibold">Nominal DP (Rp)</label>
                <Input
                  id="booking-dp-amount"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  max={detail.quote_total}
                  value={dpInput}
                  onChange={(event) => setDpInput(event.target.value)}
                  placeholder="Contoh: 100000"
                  className="h-10 rounded-lg text-sm"
                />
                {dpInputAmount !== null && dpInputPercent !== null && dpInputValid ? (
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="text-muted-foreground">Persentase dari total booking</span>
                    <span className="font-semibold text-primary">
                      {dpInputPercent.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%
                    </span>
                  </div>
                ) : (
                  <p className="text-[10px] leading-4 text-muted-foreground">
                    Isi nominal rupiah bulat, minimal Rp1 dan maksimal sebesar total booking.
                  </p>
                )}
                {dpInputAmount !== null && dpInputAmount > detail.quote_total ? (
                  <p className="text-[10px] text-destructive">Nominal DP tidak boleh melebihi total booking.</p>
                ) : null}
              </div>
              <div className="space-y-2 rounded-xl border border-border/70 p-3">
                <p className="text-xs font-semibold">Penguncian barang</p>
                <RadioGroup value={lockChoice} onValueChange={(value) => setLockChoice(value as "lock" | "no_lock")} className="grid grid-cols-2 gap-2">
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border p-2.5">
                    <RadioGroupItem value="lock" />
                    <span className="text-xs font-medium">Kunci barang</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border p-2.5">
                    <RadioGroupItem value="no_lock" />
                    <span className="text-xs font-medium">Tidak kunci barang</span>
                  </label>
                </RadioGroup>
                {lockChoice ? <p className="text-[10px] leading-4 text-muted-foreground">{lockChoice === "lock" ? pickupLockHint + " Unit dipilih manual setelah konfirmasi." : pickupNoLockHint}</p> : <p className="text-[10px] text-muted-foreground">Pilih kebijakan stok untuk booking ini.</p>}
              </div>
              </>
            ) : null}
            <p className="text-[10px] leading-4 text-muted-foreground">
              DP hanya dicatat pada booking dan tidak masuk transaksi keuangan.
            </p>
            {confirmationMutation.isError ? (
              <Alert variant="destructive" className="py-2">
                <AlertTitle className="text-xs">Konfirmasi belum berhasil</AlertTitle>
                <AlertDescription className="text-[10px]">
                  {confirmationMutation.error instanceof Error ? confirmationMutation.error.message : "Periksa kembali data booking lalu coba lagi."}
                </AlertDescription>
              </Alert>
            ) : null}
          </div>

          <DialogFooter className="flex-row gap-2 sm:justify-end">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 flex-1 text-xs sm:flex-none"
              onClick={() => setConfirmDialogOpen(false)}
              disabled={confirmationMutation.isPending}
            >
              Batal
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9 flex-1 text-xs sm:flex-none"
              onClick={handleConfirmBooking}
              disabled={!dpChoice || !dpInputValid || (dpChoice === "received" && !lockChoice) || confirmationMutation.isPending}
            >
              {confirmationMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
              Konfirmasi & siapkan checkout
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmationSuccessOpen}
        onOpenChange={(open) => {
          setConfirmationSuccessOpen(open);
          if (!open) setConfirmationSuccess(null);
        }}
      >
        <DialogContent className="w-[calc(100%-1rem)] max-w-sm rounded-2xl p-4 sm:p-5">
          <DialogHeader className="items-center space-y-2 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600">
              <CheckCircle2 className="size-6" />
            </div>
            <DialogTitle className="text-base">Booking berhasil dikonfirmasi</DialogTitle>
            <DialogDescription className="text-xs leading-5">
              Status booking sudah diperbarui dan tersimpan.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 rounded-xl border bg-muted/20 p-3 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">{confirmationSuccess?.dpAmount ? "DP diterima" : "Status DP"}</span>
              <strong>{confirmationSuccess?.dpAmount
                ? formatCurrency(confirmationSuccess.dpAmount, detail?.currency_code)
                : "Belum dibayar"}</strong>
            </div>
            {confirmationSuccess?.dpAmount ? (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Persentase DP</span>
                <strong>{confirmationSuccess.dpPercent.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%</strong>
              </div>
            ) : null}
            <p className="border-t pt-2 text-[10px] leading-4 text-muted-foreground">
              {confirmationSuccess?.dpAmount
                ? "DP tersimpan pada booking. Pencatatan ini belum membuat transaksi keuangan."
                : "Booking dikonfirmasi tanpa DP. Unit fisik belum dikunci dan tetap tersedia untuk penyewaan lain."}
            </p>
          </div>
          <DialogFooter className="flex-row gap-2 sm:justify-end">
            {confirmationSuccess?.lockAfterConfirm ? (
              <Button
                type="button"
                size="sm"
                className="h-9 flex-1 text-xs sm:flex-none"
                onClick={() => {
                  setConfirmationSuccessOpen(false);
                  setConfirmationSuccess(null);
                  setSelectedLockUnits({});
                  setLockDialogOpen(true);
                }}
              >
                <Warehouse className="size-3.5" /> Pilih unit
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant={confirmationSuccess?.lockAfterConfirm ? "outline" : "default"}
              className="h-9 flex-1 text-xs sm:flex-none"
              onClick={() => {
                setConfirmationSuccessOpen(false);
                setConfirmationSuccess(null);
              }}
            >
              Selesai
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
