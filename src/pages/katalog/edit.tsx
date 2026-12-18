import { createClientId } from "@/lib/client-id";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowUp, CircleAlert, ImagePlus, Loader2, MoreVertical, Plus, RefreshCw, Save, ShieldAlert, Trash2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

import {
  createCatalogVariant,
  getCatalogContext,
  getCatalogMediaUrl,
  getCatalogProduct,
  listCatalogCategories,
  reconcileCatalogMutation,
  setCatalogVariantStatus,
  setCatalogTariffStatus,
  setCatalogProductSalesConfig,
  setCatalogVariantSalesConfig,
  setCatalogProductPurchaseCost,
  setCatalogVariantPurchaseCost,
  updateCatalogProduct,
  updateCatalogTariff,
  updateCatalogVariant,
  uploadCatalogMediaFile,
  removeCatalogMedia,
  reorderCatalogMedia,
  setCatalogMediaCover,
} from "@/features/katalog";
import { CATALOG_PRODUCT_MEDIA_BUCKET } from "@/features/katalog/types";
import type { CatalogMedia, CatalogTariff, CatalogVariant } from "@/features/katalog/types";
import { catalogErrorMessage, catalogStatusLabel, catalogVariantCapacity, catalogVariantColor, formatCatalogMoney, formatTariffDuration } from "@/features/katalog/utils";
import { paths } from "@/routes/paths";
import { VariantMediaManager } from "@/components/katalog/variant-media-manager";
import { adjustSaleStock, getSaleStockBalance } from "@/features/penjualan";

type UncertainCommand = {
  commandName: string;
  idempotencyKey: string;
  message: string;
};

type VariantDraft = {
  name: string;
  code: string;
  description: string;
  color: string;
  capacityLiters: string;
};

type VariantSalesDraft = {
  isRentable: "inherit" | "true" | "false";
  isSellable: "inherit" | "true" | "false";
  hargaJual: string;
  inventoryMode: "inherit" | "serialized" | "quantity" | "untracked";
};

function variantSalesDraftFrom(source: CatalogVariant): VariantSalesDraft {
  return {
    isRentable: source.is_rentable == null ? "inherit" : String(source.is_rentable) as "true" | "false",
    isSellable: source.is_sellable == null ? "inherit" : String(source.is_sellable) as "true" | "false",
    hargaJual: source.harga_jual == null ? "" : String(source.harga_jual),
    inventoryMode: source.inventory_mode ?? "inherit",
  };
}

function variantDraftFrom(source: CatalogVariant): VariantDraft {
  const attrs = source.atribut_pembeda ?? {};
  return {
    name: source.nama,
    code: source.kode_internal ?? "",
    description: source.deskripsi ?? "",
    color: catalogVariantColor(attrs),
    capacityLiters: catalogVariantCapacity(attrs),
  };
}

function buildVariantAttributes(base: Record<string, unknown> | null, draft: Pick<VariantDraft, "color" | "capacityLiters">) {
  const next = { ...(base ?? {}) };
  const color = draft.color.trim();
  const capacity = draft.capacityLiters.trim();

  if (color) next.warna = color;
  else delete next.warna;

  if (capacity) {
    const literMatch = /^([0-9]+(?:[.,][0-9]+)?)\s*(?:l|liter)$/i.exec(capacity);
    if (literMatch) {
      const numericCapacity = Number(literMatch[1].replace(",", "."));
      if (!Number.isFinite(numericCapacity) || numericCapacity < 0) throw new Error("Kapasitas harus berupa angka 0 atau lebih.");
      next.kapasitas_liter = numericCapacity;
      delete next.kapasitas;
    } else {
      next.kapasitas = capacity;
      delete next.kapasitas_liter;
    }
  } else {
    delete next.kapasitas;
    delete next.kapasitas_liter;
  }

  return Object.keys(next).length ? next : null;
}

function messageOf(error: unknown, fallback = "Perubahan Katalog gagal.") {
  return catalogErrorMessage(error, fallback);
}

function commandKey(prefix: string) {
  return prefix + "-" + createClientId();
}

function FunctionHint({ label, text }: { label: string; text: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
          aria-label={"Informasi: " + label}
          title={label}
        >
          <CircleAlert className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="bottom" className="w-[min(18rem,calc(100vw-2rem))] p-3">
        <p className="text-xs leading-5 text-popover-foreground">{text}</p>
      </PopoverContent>
    </Popover>
  );
}

function isUnknownOutcome(error: unknown) {
  return messageOf(error).startsWith("UNKNOWN_OUTCOME:");
}

function rememberCommand(commandRef: MutableRefObject<UncertainCommand | null>, commandName: string, idempotencyKey: string) {
  commandRef.current = { commandName, idempotencyKey, message: "" };
}

export function CatalogEdit() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const commandRef = useRef<UncertainCommand | null>(null);
  const [uncertainCommand, setUncertainCommand] = useState<UncertainCommand | null>(null);
  const [productDraft, setProductDraft] = useState({ categoryId: "", name: "", slug: "", description: "", publicSummary: "" });
  const [salesDraft, setSalesDraft] = useState({ isRentable: true, isSellable: false, hargaJual: "", hargaBeli: "", inventoryMode: "serialized" as "serialized" | "quantity" | "untracked" });
  const [stockQuantityDraft, setStockQuantityDraft] = useState("");
  const [stockReasonDraft, setStockReasonDraft] = useState("");
  const [variantDrafts, setVariantDrafts] = useState<Record<string, VariantDraft>>({});
  const [variantSalesDrafts, setVariantSalesDrafts] = useState<Record<string, VariantSalesDraft>>({});
  const [variantHppDrafts, setVariantHppDrafts] = useState<Record<string, string>>({});
  const [tariffDrafts, setTariffDrafts] = useState<Record<string, { name: string; durationValue: string; durationUnit: string; nominal: string }>>({});
  const [newVariant, setNewVariant] = useState({ name: "", code: "", description: "", color: "", capacityLiters: "" });
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreview, setMediaPreview] = useState("");
  const [mediaCover, setMediaCover] = useState(false);
  const [mediaError, setMediaError] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const context = useQuery({
    queryKey: ["katalog", "context"],
    queryFn: getCatalogContext,
    staleTime: 60_000,
  });

  const categories = useQuery({
    queryKey: ["katalog", "categories", context.data?.usahaId],
    queryFn: () => listCatalogCategories(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId),
    staleTime: 60_000,
  });

  const product = useQuery({
    queryKey: ["katalog", "product", context.data?.usahaId, id],
    queryFn: () => getCatalogProduct(context.data!.usahaId, id!),
    enabled: Boolean(context.data?.usahaId && id),
    staleTime: 5_000,
    retry: false,
  });
  const stockBalance = useQuery({
    queryKey: ["penjualan", "stock-balance", context.data?.usahaId, id],
    queryFn: () => getSaleStockBalance(context.data!.usahaId, id!),
    enabled: Boolean(context.data?.usahaId && id && product.data?.inventory_mode === "quantity"),
    staleTime: 5_000,
  });
  useEffect(() => {
    if (stockBalance.data) setStockQuantityDraft(String(stockBalance.data.jumlah));
  }, [stockBalance.data]);

  useEffect(() => {
    if (!product.data) return;
    setProductDraft({
      categoryId: product.data.kategori_barang_id,
      name: product.data.nama,
      slug: product.data.slug,
      description: product.data.deskripsi ?? "",
      publicSummary: product.data.ringkasan_publik ?? "",
    });
    setVariantDrafts(
      Object.fromEntries(product.data.variants.map((variant) => [variant.varian_barang_id, variantDraftFrom(variant)])),
    );
    setVariantSalesDrafts(
      Object.fromEntries(product.data.variants.map((variant) => [variant.varian_barang_id, variantSalesDraftFrom(variant)])),
    );
    setTariffDrafts(
      Object.fromEntries(
        product.data.tariffs.map((tariff) => [
          tariff.tarif_sewa_id,
          {
            name: tariff.nama,
            durationValue: String(tariff.durasi_nilai),
            durationUnit: tariff.durasi_unit,
            nominal: String(tariff.nominal),
          },
        ]),
      ),
    );
    setSalesDraft({
      isRentable: product.data.is_rentable,
      isSellable: product.data.is_sellable,
      hargaJual: product.data.harga_jual == null ? "" : String(product.data.harga_jual),
      hargaBeli: product.data.harga_beli == null ? "" : String(product.data.harga_beli),
      inventoryMode: product.data.inventory_mode,
    });
  }, [product.data]);

  useEffect(() => {
    if (!mediaFile) {
      setMediaPreview("");
      return;
    }
    const url = URL.createObjectURL(mediaFile);
    setMediaPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [mediaFile]);

  const current = product.data;
  const availableMedia = product.data?.media.filter((media) => media.status === "valid" && media.storage_bucket === CATALOG_PRODUCT_MEDIA_BUCKET) ?? [];
  const unavailableMedia = product.data?.media.filter((media) => media.status === "valid" && media.storage_bucket !== CATALOG_PRODUCT_MEDIA_BUCKET) ?? [];

  const refreshAll = async () => {
    await product.refetch();
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["katalog", "list"] }),
      queryClient.invalidateQueries({ queryKey: ["katalog", "product"] }),
      queryClient.invalidateQueries({ queryKey: ["katalog", "variants"] }),
    ]);
  };

  const saveProduct = useMutation({
    mutationFn: async () => {
      if (!context.data || !current) throw new Error("Konteks Katalog belum siap.");
      const key = commandKey("update-katalog-product");
      rememberCommand(commandRef, "update_barang", key);
      setBusyKey("product-save");
      setUncertainCommand(null);
      return {
        key,
        response: await updateCatalogProduct(
          context.data.usahaId,
          current.barang_id,
          {
            kategoriBarangId: productDraft.categoryId,
            nama: productDraft.name,
            slug: productDraft.slug,
            deskripsi: productDraft.description,
            ringkasanPublik: productDraft.publicSummary,
            status: current.status === "active" ? "active" : "inactive",
            isPublic: current.is_public,
            expectedUpdatedAt: current.updated_at,
          },
          { idempotencyKey: key },
        ),
      };
    },
    onSuccess: async () => {
      setBusyKey("");
      toast.success("Produk berhasil disimpan.");
      await refreshAll();
    },
    onError: (error) => {
      setBusyKey("");
      if (isUnknownOutcome(error)) {
        const ref = commandRef.current;
        setUncertainCommand(ref ? { ...ref, message: messageOf(error) } : { commandName: "update_barang", idempotencyKey: "", message: messageOf(error) });
      } else toast.error(messageOf(error));
    },
  });

  const variantSaveMutation = useMutation({
    mutationFn: async (variant: CatalogVariant) => {
      if (!context.data) throw new Error("Konteks Katalog belum siap.");
      const draft = variantDrafts[variant.varian_barang_id];
      if (!draft?.name.trim()) throw new Error("Nama varian wajib diisi.");
      const key = commandKey("update-katalog-variant");
      rememberCommand(commandRef, "update_varian_barang", key);
      setBusyKey("variant-" + variant.varian_barang_id);
      return {
        key,
        response: await updateCatalogVariant(
          context.data.usahaId,
          variant.varian_barang_id,
          {
            nama: draft.name,
            kodeInternal: draft.code || null,
            deskripsi: draft.description || null,
            atributPembeda: buildVariantAttributes(variant.atribut_pembeda, draft),
            status: variant.status === "active" ? "active" : "inactive",
            expectedUpdatedAt: variant.updated_at,
          },
          { idempotencyKey: key },
        ),
      };
    },
    onSuccess: async () => {
      setBusyKey("");
      toast.success("Varian berhasil disimpan.");
      await refreshAll();
    },
    onError: (error) => {
      setBusyKey("");
      if (isUnknownOutcome(error)) {
        const ref = commandRef.current;
        setUncertainCommand(ref ? { ...ref, message: messageOf(error) } : { commandName: "update_varian_barang", idempotencyKey: "", message: messageOf(error) });
      } else toast.error(messageOf(error));
    },
  });

  const variantStatusMutation = useMutation({
    mutationFn: async ({ variant, status }: { variant: CatalogVariant; status: "active" | "inactive" }) => {
      if (!context.data) throw new Error("Konteks Katalog belum siap.");
      const key = commandKey("set-katalog-variant-status");
      rememberCommand(commandRef, "set_varian_barang_status", key);
      setBusyKey("variant-status-" + variant.varian_barang_id);
      return setCatalogVariantStatus(context.data.usahaId, variant.varian_barang_id, status, variant.updated_at, { idempotencyKey: key });
    },
    onSuccess: async () => {
      setBusyKey("");
      toast.success("Status varian diperbarui.");
      await refreshAll();
    },
    onError: (error) => {
      setBusyKey("");
      if (isUnknownOutcome(error)) {
        const ref = commandRef.current;
        setUncertainCommand(ref ? { ...ref, message: messageOf(error) } : { commandName: "set_varian_barang_status", idempotencyKey: "", message: messageOf(error) });
      } else toast.error(messageOf(error));
    },
  });

  const tariffSaveMutation = useMutation({
    mutationFn: async (tariff: CatalogTariff) => {
      if (!context.data) throw new Error("Konteks Katalog belum siap.");
      const draft = tariffDrafts[tariff.tarif_sewa_id];
      const amount = Number(draft?.nominal);
      const durationValue = Number(draft?.durationValue);
      if (!draft?.name.trim() || !Number.isFinite(amount) || amount < 0 || !Number.isFinite(durationValue) || durationValue <= 0) {
        throw new Error("Nama, durasi, dan nominal tarif wajib valid.");
      }
      const key = commandKey("update-katalog-tariff");
      rememberCommand(commandRef, "update_tarif_sewa", key);
      setBusyKey("tariff-" + tariff.tarif_sewa_id);
      return updateCatalogTariff(
        context.data.usahaId,
        {
          tarifSewaId: tariff.tarif_sewa_id,
          nama: draft.name,
          durasiUnit: draft.durationUnit,
          durasiNilai: durationValue,
          nominal: amount,
          berlakuMulai: tariff.berlaku_mulai,
          berlakuSampai: tariff.berlaku_sampai,
          expectedUpdatedAt: tariff.updated_at,
        },
        { idempotencyKey: key },
      );
    },
    onSuccess: async () => {
      setBusyKey("");
      toast.success("Tarif berhasil disimpan.");
      await refreshAll();
    },
    onError: (error) => {
      setBusyKey("");
      if (isUnknownOutcome(error)) {
        const ref = commandRef.current;
        setUncertainCommand(ref ? { ...ref, message: messageOf(error) } : { commandName: "update_tarif_sewa", idempotencyKey: "", message: messageOf(error) });
      } else toast.error(messageOf(error));
    },
  });

  const tariffStatusMutation = useMutation({
    mutationFn: async ({ tariff, status }: { tariff: CatalogTariff; status: "active" | "inactive" }) => {
      if (!context.data) throw new Error("Konteks Katalog belum siap.");
      const key = commandKey("set-katalog-tariff-status");
      rememberCommand(commandRef, "set_tarif_sewa_status", key);
      setBusyKey("tariff-status-" + tariff.tarif_sewa_id);
      return setCatalogTariffStatus(context.data.usahaId, tariff.tarif_sewa_id, status, tariff.updated_at, { idempotencyKey: key });
    },
    onSuccess: async () => {
      setBusyKey("");
      toast.success("Status tarif diperbarui.");
      await refreshAll();
    },
    onError: (error) => {
      setBusyKey("");
      if (isUnknownOutcome(error)) {
        const ref = commandRef.current;
        setUncertainCommand(ref ? { ...ref, message: messageOf(error) } : { commandName: "set_tarif_sewa_status", idempotencyKey: "", message: messageOf(error) });
      } else toast.error(messageOf(error));
    },
  });

  const createVariantMutation = useMutation({
    mutationFn: async () => {
      if (!context.data || !current) throw new Error("Konteks Katalog belum siap.");
      if (!newVariant.name.trim()) throw new Error("Nama varian wajib diisi.");
      const key = commandKey("create-katalog-variant");
      rememberCommand(commandRef, "create_varian_barang", key);
      setBusyKey("variant-create");
      return createCatalogVariant(
        context.data.usahaId,
        {
          barangId: current.barang_id,
          nama: newVariant.name,
          kodeInternal: newVariant.code || null,
          deskripsi: newVariant.description || null,
          atributPembeda: buildVariantAttributes(null, newVariant),
          status: "active",
        },
        { idempotencyKey: key },
      );
    },
    onSuccess: async () => {
      setBusyKey("");
      setNewVariant({ name: "", code: "", description: "", color: "", capacityLiters: "" });
      toast.success("Varian berhasil ditambahkan.");
      await refreshAll();
    },
    onError: (error) => {
      setBusyKey("");
      if (isUnknownOutcome(error)) {
        const ref = commandRef.current;
        setUncertainCommand(ref ? { ...ref, message: messageOf(error) } : { commandName: "create_varian_barang", idempotencyKey: "", message: messageOf(error) });
      } else toast.error(messageOf(error));
    },
  });

  const mediaUploadMutation = useMutation({
    mutationFn: async () => {
      if (!context.data || !current || !mediaFile) throw new Error("Pilih gambar terlebih dahulu.");
      const key = commandKey("add-katalog-media");
      rememberCommand(commandRef, "add_barang_media", key);
      setBusyKey("media-upload");
      setMediaError("");
      return uploadCatalogMediaFile(context.data.usahaId, current.barang_id, mediaFile, {
        isCover: mediaCover,
        urutan: current.media.length + 1,
        idempotencyKey: key,
      });
    },
    onSuccess: async () => {
      setBusyKey("");
      setMediaFile(null);
      setMediaCover(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
      toast.success("Media berhasil ditambahkan.");
      await refreshAll();
    },
    onError: (error) => {
      setBusyKey("");
      const message = messageOf(error);
      setMediaError(message);
      if (isUnknownOutcome(error)) {
        const ref = commandRef.current;
        setUncertainCommand(ref ? { ...ref, message } : { commandName: "add_barang_media", idempotencyKey: "", message });
      } else toast.error(message);
    },
  });

  const mediaCoverMutation = useMutation({
    mutationFn: async (media: CatalogMedia) => {
      if (!context.data) throw new Error("Konteks Katalog belum siap.");
      const key = commandKey("set-katalog-media-cover");
      rememberCommand(commandRef, "set_barang_media_cover", key);
      setBusyKey("media-cover-" + media.barang_media_id);
      return setCatalogMediaCover(context.data.usahaId, media.barang_media_id, !media.is_cover, { idempotencyKey: key });
    },
    onSuccess: async () => {
      setBusyKey("");
      toast.success("Cover media diperbarui.");
      await refreshAll();
    },
    onError: (error) => {
      setBusyKey("");
      if (isUnknownOutcome(error)) {
        const ref = commandRef.current;
        setUncertainCommand(ref ? { ...ref, message: messageOf(error) } : { commandName: "set_barang_media_cover", idempotencyKey: "", message: messageOf(error) });
      } else toast.error(messageOf(error));
    },
  });

  const mediaRemoveMutation = useMutation({
    mutationFn: async (media: CatalogMedia) => {
      if (!context.data) throw new Error("Konteks Katalog belum siap.");
      const key = commandKey("remove-katalog-media");
      rememberCommand(commandRef, "remove_barang_media", key);
      setBusyKey("media-remove-" + media.barang_media_id);
      return removeCatalogMedia(context.data.usahaId, media.barang_media_id, { idempotencyKey: key });
    },
    onSuccess: async () => {
      setBusyKey("");
      toast.success("Media dihapus dari katalog.");
      await refreshAll();
    },
    onError: (error) => {
      setBusyKey("");
      if (isUnknownOutcome(error)) {
        const ref = commandRef.current;
        setUncertainCommand(ref ? { ...ref, message: messageOf(error) } : { commandName: "remove_barang_media", idempotencyKey: "", message: messageOf(error) });
      } else toast.error(messageOf(error));
    },
  });

  const mediaReorderMutation = useMutation({
    mutationFn: async (orders: Array<{ barang_media_id: string; urutan: number }>) => {
      if (!context.data || !current) throw new Error("Konteks Katalog belum siap.");
      const key = commandKey("reorder-katalog-media");
      rememberCommand(commandRef, "reorder_barang_media", key);
      setBusyKey("media-reorder");
      return reorderCatalogMedia(context.data.usahaId, current.barang_id, orders, { idempotencyKey: key });
    },
    onSuccess: async () => {
      setBusyKey("");
      toast.success("Urutan media diperbarui.");
      await refreshAll();
    },
    onError: (error) => {
      setBusyKey("");
      if (isUnknownOutcome(error)) {
        const ref = commandRef.current;
        setUncertainCommand(ref ? { ...ref, message: messageOf(error) } : { commandName: "reorder_barang_media", idempotencyKey: "", message: messageOf(error) });
      } else toast.error(messageOf(error));
    },
  });


  const variantPurchaseCostMutation = useMutation({
    mutationFn: async ({ variant, hargaBeli }: { variant: CatalogVariant; hargaBeli: number }) => {
      if (!context.data) throw new Error("Konteks Katalog belum siap.");
      const key=commandKey("set-katalog-variant-hpp");
      rememberCommand(commandRef,"set_varian_hpp",key);
      setBusyKey("variant-hpp-"+variant.varian_barang_id);
      return setCatalogVariantPurchaseCost(context.data.usahaId,variant.varian_barang_id,hargaBeli,variant.updated_at,{idempotencyKey:key});
    },
    onSuccess:async(_,variables)=>{
      setBusyKey("");
      toast.success("Harga pokok varian diperbarui untuk penjualan berikutnya.");
      setVariantHppDrafts(current=>{const copy={...current};delete copy[variables.variant.varian_barang_id];return copy;});
      await refreshAll();
    },
    onError:error=>{
      setBusyKey("");
      if(isUnknownOutcome(error)){
        const ref=commandRef.current;
        setUncertainCommand(ref?{...ref,message:messageOf(error)}:{commandName:"set_varian_hpp",idempotencyKey:"",message:messageOf(error)});
      } else toast.error(messageOf(error));
    },
  });

  const variantSalesConfigMutation = useMutation({
    mutationFn: async (variant: CatalogVariant) => {
      if (!context.data || !current) throw new Error("Konteks Katalog belum siap.");
      const draft = variantSalesDrafts[variant.varian_barang_id] ?? variantSalesDraftFrom(variant);
      const isRentable = draft.isRentable === "inherit" ? null : draft.isRentable === "true";
      const isSellable = draft.isSellable === "inherit" ? null : draft.isSellable === "true";
      const hargaJual = draft.hargaJual.trim() === "" ? null : Number(draft.hargaJual);
      const inventoryMode = draft.inventoryMode === "inherit" ? null : draft.inventoryMode;
      const effectiveRentable = isRentable ?? current.is_rentable;
      const effectiveSellable = isSellable ?? current.is_sellable;
      const effectiveMode = inventoryMode ?? current.inventory_mode;
      const effectivePrice = hargaJual ?? current.harga_jual;
      if (effectiveRentable && effectiveMode !== "serialized") throw new Error("Varian rental harus menggunakan unit fisik individual.");
      if (effectiveSellable && (effectivePrice == null || effectivePrice <= 0)) throw new Error("Harga jual varian atau produk induk wajib diisi sebelum varian dijual.");
      if (hargaJual != null && (!Number.isFinite(hargaJual) || hargaJual <= 0)) throw new Error("Harga jual varian harus lebih besar dari nol.");
      const key = commandKey("set-katalog-variant-sales-config");
      rememberCommand(commandRef, "set_varian_sales_config", key);
      setBusyKey("variant-sales-" + variant.varian_barang_id);
      return setCatalogVariantSalesConfig(context.data.usahaId, variant.varian_barang_id, {
        isRentable,
        isSellable,
        hargaJual,
        inventoryMode,
        expectedUpdatedAt: variant.updated_at,
      }, { idempotencyKey: key });
    },
    onSuccess: async () => {
      setBusyKey("");
      toast.success("Penggunaan dan harga jual varian diperbarui.");
      await refreshAll();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["inventaris"] }),
        queryClient.invalidateQueries({ queryKey: ["penjualan", "catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["keuangan"] }),
      ]);
    },
    onError: (error) => {
      setBusyKey("");
      if (isUnknownOutcome(error)) {
        const ref = commandRef.current;
        setUncertainCommand(ref ? { ...ref, message: messageOf(error) } : { commandName: "set_varian_sales_config", idempotencyKey: "", message: messageOf(error) });
      } else toast.error(messageOf(error));
    },
  });

  const salesConfigMutation = useMutation({
    mutationFn: async () => {
      if (!context.data || !current) throw new Error("Konteks Katalog belum siap.");
      const price = salesDraft.hargaJual.trim() === "" ? null : Number(salesDraft.hargaJual);
      if (price !== null && (!Number.isFinite(price) || price <= 0)) throw new Error("Harga jual harus lebih besar dari nol atau dikosongkan.");
      if (salesDraft.isRentable && salesDraft.inventoryMode !== "serialized") throw new Error("Barang yang dapat disewakan harus menggunakan unit fisik.");
      const key = commandKey("set-katalog-sales-config");
      rememberCommand(commandRef, "set_barang_sales_config", key);
      setBusyKey("sales-config");
      return setCatalogProductSalesConfig(context.data.usahaId,current.barang_id,{
        isRentable:salesDraft.isRentable,
        isSellable:salesDraft.isSellable,
        hargaJual:price,
        inventoryMode:salesDraft.inventoryMode,
        expectedUpdatedAt:current.updated_at,
      },{idempotencyKey:key});
    },
    onSuccess:async()=>{
      setBusyKey("");
      toast.success("Konfigurasi sewa dan penjualan disimpan.");
      await refreshAll();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["inventaris"] }),
        queryClient.invalidateQueries({ queryKey: ["penjualan", "catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["keuangan"] }),
      ]);
    },
    onError:error=>{
      setBusyKey("");
      if(isUnknownOutcome(error)){
        const ref=commandRef.current;
        setUncertainCommand(ref?{...ref,message:messageOf(error)}:{commandName:"set_barang_sales_config",idempotencyKey:"",message:messageOf(error)});
      } else toast.error(messageOf(error));
    },
  });

  const purchaseCostMutation = useMutation({
    mutationFn: async () => {
      if (!context.data || !current) throw new Error("Konteks Katalog belum siap.");
      const cost = Number(salesDraft.hargaBeli);
      if (salesDraft.hargaBeli.trim()==="" || !Number.isFinite(cost) || cost<0) throw new Error("Harga pokok wajib diisi nol atau lebih.");
      const key=commandKey("set-katalog-product-hpp");
      rememberCommand(commandRef,"set_barang_hpp",key);
      setBusyKey("purchase-cost");
      return setCatalogProductPurchaseCost(context.data.usahaId,current.barang_id,cost,current.updated_at,{idempotencyKey:key});
    },
    onSuccess:async()=>{
      setBusyKey("");
      toast.success("Harga pokok barang diperbarui. Penjualan berikutnya memakai nilai ini.");
      await refreshAll();
    },
    onError:error=>{
      setBusyKey("");
      if(isUnknownOutcome(error)){
        const ref=commandRef.current;
        setUncertainCommand(ref?{...ref,message:messageOf(error)}:{commandName:"set_barang_hpp",idempotencyKey:"",message:messageOf(error)});
      } else toast.error(messageOf(error));
    },
  });

  const saleStockMutation = useMutation({
    mutationFn:async()=>{
      if(!context.data||!current) throw new Error("Konteks Katalog belum siap.");
      const quantity=Number(stockQuantityDraft);
      if(!Number.isInteger(quantity)||quantity<0) throw new Error("Jumlah stok harus berupa bilangan bulat nol atau lebih.");
      if(stockReasonDraft.trim().length<5) throw new Error("Alasan penyesuaian minimal 5 karakter.");
      const key=commandKey("adjust-sale-stock");
      rememberCommand(commandRef,"adjust_sale_stock",key);
      setBusyKey("sale-stock");
      return adjustSaleStock(context.data.usahaId,{
        barangId:current.barang_id,
        jumlahBaru:quantity,
        alasan:stockReasonDraft,
        expectedUpdatedAt:stockBalance.data?.updated_at??null,
      },{idempotencyKey:key});
    },
    onSuccess:async()=>{
      setBusyKey("");
      setStockReasonDraft("");
      toast.success("Saldo stok diperbarui dan mutasinya tercatat.");
      await Promise.all([
        stockBalance.refetch(),
        queryClient.invalidateQueries({queryKey:["penjualan","catalog",context.data?.usahaId]}),
      ]);
    },
    onError:error=>{
      setBusyKey("");
      if(isUnknownOutcome(error)){
        const ref=commandRef.current;
        setUncertainCommand(ref?{...ref,message:messageOf(error)}:{commandName:"adjust_sale_stock",idempotencyKey:"",message:messageOf(error)});
      } else toast.error(messageOf(error));
    },
  });

  if (context.isPending || product.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-20 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-[520px] rounded-2xl" />
      </div>
    );
  }

  if (context.error || product.error || !current || !context.data) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Produk tidak dapat diedit</AlertTitle>
        <AlertDescription className="flex flex-col gap-3">
          <span>{messageOf(context.error ?? product.error, "Data produk tidak tersedia.")}</span>
          <Button variant="outline" size="sm" onClick={() => void product.refetch()}><RefreshCw />Muat ulang</Button>
        </AlertDescription>
      </Alert>
    );
  }

  const updateVariantDraft = (variantId: string, patch: Partial<VariantDraft>) => {
    setVariantDrafts((drafts) => ({ ...drafts, [variantId]: { ...drafts[variantId], ...patch } }));
  };

  const moveMedia = (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= current.media.length) return;
    const copy = [...current.media];
    [copy[index], copy[nextIndex]] = [copy[nextIndex], copy[index]];
    mediaReorderMutation.mutate(copy.map((media, position) => ({ barang_media_id: media.barang_media_id, urutan: position + 1 })));
  };

  const reconcile = async () => {
    if (!context.data || !uncertainCommand?.idempotencyKey) {
      setUncertainCommand(null);
      await product.refetch();
      return;
    }
    try {
      const result = await reconcileCatalogMutation(context.data.usahaId, uncertainCommand.commandName, uncertainCommand.idempotencyKey);
      if (result.state === "committed") {
        toast.success("Perubahan sudah disimpan. Data terbaru dimuat.");
        setUncertainCommand(null);
        await refreshAll();
      } else if (result.state === "not_found") {
        toast.info("Command tidak ditemukan. Muat ulang state sebelum mencoba kembali.");
        setUncertainCommand(null);
        await refreshAll();
      } else {
        toast.error("Hasil perubahan belum dapat dipastikan. Jangan mengulang perubahan sebelum status diperiksa.");
      }
    } catch (error) {
      toast.error(messageOf(error, "Rekonsiliasi gagal."));
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 pb-24 lg:pb-10">
      <header className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          <Button asChild variant="ghost" size="icon" className="-ml-2 rounded-xl" aria-label="Kembali ke detail katalog"><Link to={paths.katalog + "/show/" + current.barang_id}><ArrowLeft /></Link></Button>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Katalog · Ubah Barang</p>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight">{current.nama}</h1>
              <Badge variant={current.status === "active" ? "default" : "secondary"} className="rounded-full">{catalogStatusLabel(current.status)}</Badge>
              <Badge variant="outline" className="rounded-full">{current.is_public ? "Publik" : "Internal"}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">Atur informasi dan penawaran barang. Unit fisik dikelola melalui Inventaris.</p>
          </div>
        </div>
        <Button variant="ghost" size="icon" className="rounded-xl" aria-label="Menu produk"><MoreVertical /></Button>
      </header>

      {uncertainCommand ? (
        <Alert variant="destructive">
          <ShieldAlert className="size-4" />
          <AlertTitle>Permintaan belum dapat dipastikan</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>{uncertainCommand.message}</p>
            <Button variant="outline" size="sm" onClick={() => void reconcile()}><RefreshCw />Periksa Status Tindakan</Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <Tabs defaultValue="general" className="space-y-3">
        <TabsList className="sticky top-14 z-30 grid w-full grid-cols-3 gap-1 rounded-2xl border bg-background/95 p-1 shadow-sm backdrop-blur sm:grid-cols-6">
          <TabsTrigger className="h-9 min-w-0 rounded-xl px-1.5 text-[10px] sm:text-xs" value="general">Informasi</TabsTrigger>
          <TabsTrigger className="h-9 min-w-0 rounded-xl px-1.5 text-[10px] sm:text-xs" value="sales">Sewa & Jual</TabsTrigger>
          <TabsTrigger className="h-9 min-w-0 rounded-xl px-1.5 text-[10px] sm:text-xs" value="variants">Varian ({current.variants.length})</TabsTrigger>
          <TabsTrigger className="h-9 min-w-0 rounded-xl px-1.5 text-[10px] sm:text-xs" value="tariffs">Tarif ({current.tariffs.length})</TabsTrigger>
          <TabsTrigger className="h-9 min-w-0 rounded-xl px-1.5 text-[10px] sm:text-xs" value="media">Media ({current.media.length})</TabsTrigger>
          <TabsTrigger className="h-9 min-w-0 rounded-xl px-1.5 text-[10px] sm:text-xs" value="packages">Paket ({current.package_references.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="space-y-4">
          <Card className="rounded-2xl shadow-sm">
            <CardHeader><CardTitle className="text-base">Identitas Produk</CardTitle></CardHeader>
            <CardContent className="grid gap-5 lg:grid-cols-2">
              <label className="grid gap-2 text-sm font-medium">Kategori
                <Select value={productDraft.categoryId} onValueChange={(value) => setProductDraft((d) => ({ ...d, categoryId: value }))}>
                  <SelectTrigger className="h-11 rounded-xl"><SelectValue placeholder="Pilih kategori" /></SelectTrigger>
                  <SelectContent>{(categories.data ?? []).map((category) => <SelectItem key={category.kategori_barang_id} value={category.kategori_barang_id}>{category.nama}</SelectItem>)}</SelectContent>
                </Select>
              </label>
              <label className="grid gap-2 text-sm font-medium">Nama barang<Input className="h-11 rounded-xl" value={productDraft.name} onChange={(e) => setProductDraft((d) => ({ ...d, name: e.target.value }))} /></label>
              <label className="grid gap-2 text-sm font-medium">Nama tautan<input className="h-11 rounded-xl" value={productDraft.slug} onChange={(e) => setProductDraft((d) => ({ ...d, slug: e.target.value }))} /></label>
              <label className="lg:col-span-2 grid gap-2 text-sm font-medium">Deskripsi
                <Textarea rows={6} className="rounded-xl" value={productDraft.description} onChange={(e) => setProductDraft((d) => ({ ...d, description: e.target.value }))} placeholder="Jelaskan produk dengan bahasa yang dipahami admin dan calon penyewa." />
              </label>
              <label className="lg:col-span-2 grid gap-2 text-sm font-medium">Ringkasan publik
                <Textarea rows={4} className="rounded-xl" value={productDraft.publicSummary} onChange={(e) => setProductDraft((d) => ({ ...d, publicSummary: e.target.value }))} placeholder="Ringkasan singkat yang aman ditampilkan ke publik." />
              </label>
            </CardContent>
          </Card>

          <div className="sticky bottom-2 z-20 rounded-2xl border bg-background/95 p-2 shadow-lg backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none">
            <Button className="h-12 w-full rounded-xl sm:w-auto sm:min-w-52" disabled={busyKey === "product-save" || !productDraft.name.trim() || !productDraft.categoryId || !productDraft.slug.trim()} onClick={() => saveProduct.mutate()}>
              {busyKey === "product-save" ? <Loader2 className="animate-spin" /> : <Save />}Simpan Perubahan
            </Button>
          </div>
        </TabsContent>


        <TabsContent value="sales" className="space-y-4">
          <Card className="rounded-2xl shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-base">Penggunaan Barang</CardTitle>
              <FunctionHint label="Penggunaan barang" text="Barang dapat digunakan untuk sewa, penjualan, atau keduanya. Harga jual terpisah dari tarif sewa." />
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex items-center gap-3 rounded-xl border p-3">
                  <input id="sales-channel-rental" type="checkbox" checked={salesDraft.isRentable} onChange={e=>setSalesDraft(d=>({...d,isRentable:e.target.checked,inventoryMode:e.target.checked?"serialized":d.inventoryMode}))} className="size-4 accent-primary"/>
                  <label htmlFor="sales-channel-rental" className="min-w-0 flex-1 text-sm font-semibold">Dapat disewakan</label>
                  <FunctionHint label="Penggunaan untuk sewa" text="Barang sewa dicatat sebagai unit fisik dan menggunakan tarif sesuai lama penyewaan." />
                </div>
                <div className="flex items-center gap-3 rounded-xl border p-3">
                  <input id="sales-channel-sale" type="checkbox" checked={salesDraft.isSellable} onChange={e=>setSalesDraft(d=>({...d,isSellable:e.target.checked}))} className="size-4 accent-primary"/>
                  <label htmlFor="sales-channel-sale" className="min-w-0 flex-1 text-sm font-semibold">Dapat dijual</label>
                  <FunctionHint label="Penggunaan untuk jual" text="Barang tersedia pada transaksi penjualan dan dapat digabung dengan barang sewa." />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-2 text-sm font-medium">
                  <div className="flex items-center justify-between gap-2"><label htmlFor="sales-price">Harga jual (IDR)</label><FunctionHint label="Harga jual" text="Harga jual harus diisi sebelum barang dapat dijual." /></div>
                  <Input id="sales-price" className="h-11 rounded-xl" inputMode="decimal" value={salesDraft.hargaJual} onChange={e=>setSalesDraft(d=>({...d,hargaJual:e.target.value}))} placeholder="Contoh: 45000"/>
                </div>
                <div className="grid gap-2 text-sm font-medium">
                  <div className="flex items-center justify-between gap-2"><label htmlFor="sales-cost">Harga pokok / beli (IDR)</label><FunctionHint label="Harga pokok / beli" text={salesDraft.inventoryMode === "quantity" ? "Menjadi modal awal saat stok pertama kali dicatat. Pembelian berikutnya memperbarui harga pokok rata-rata." : "Dicatat sebagai harga pokok pada transaksi penjualan. Perubahan nilai ini tidak membuat pengeluaran kas baru."} /></div>
                  <Input id="sales-cost" className="h-11 rounded-xl" type="number" min="0" step="1" inputMode="decimal" value={salesDraft.hargaBeli} onChange={e=>setSalesDraft(d=>({...d,hargaBeli:e.target.value}))} placeholder="Modal per unit"/>
                </div>
                <div className="grid gap-2 text-sm font-medium">
                  <div className="flex items-center justify-between gap-2"><label htmlFor="sales-inventory-mode">Pencatatan stok</label><FunctionHint label="Pencatatan stok" text={salesDraft.inventoryMode==="serialized"?"Penjualan mengurangi unit fisik tertentu yang tercatat satu per satu.":salesDraft.inventoryMode==="quantity"?"Penjualan mengurangi jumlah stok yang tercatat.":"Barang dijual tanpa mengurangi jumlah stok, cocok untuk barang habis pakai."} /></div>
                  <Select value={salesDraft.inventoryMode} onValueChange={value=>setSalesDraft(d=>({...d,inventoryMode:value as "serialized"|"quantity"|"untracked"}))}>
                    <SelectTrigger id="sales-inventory-mode" className="h-11 rounded-xl"><SelectValue/></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="serialized">Unit fisik / serial</SelectItem>
                      <SelectItem value="quantity" disabled={salesDraft.isRentable}>Stok jumlah</SelectItem>
                      <SelectItem value="untracked" disabled={salesDraft.isRentable}>Tanpa pelacakan stok</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {salesDraft.isRentable&&salesDraft.inventoryMode==="quantity"?<Alert variant="destructive"><AlertTitle>Pencatatan stok tidak sesuai</AlertTitle><AlertDescription>Barang sewa harus dicatat per unit fisik.</AlertDescription></Alert>:null}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/40 px-3 py-2.5">
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="outline">{salesDraft.isRentable?"Sewa": "Bukan sewa"}</Badge>
                  <Badge variant={salesDraft.isSellable?"default":"secondary"}>{salesDraft.isSellable?"Jual":"Tidak dijual"}</Badge>
                  <Badge variant="outline">{salesDraft.inventoryMode==="quantity"?"Stok jumlah":salesDraft.inventoryMode==="untracked"?"Tanpa stok":"Unit fisik"}</Badge>
                </div>
                <Button className="rounded-xl" disabled={busyKey==="sales-config"|| (salesDraft.isRentable&&salesDraft.inventoryMode!=="serialized")} onClick={()=>salesConfigMutation.mutate()}>
                  {busyKey==="sales-config"?<Loader2 className="animate-spin"/>:<Save/>}Simpan Penggunaan Barang
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-2xl shadow-sm">
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
              <div className="flex min-w-0 flex-1 items-center justify-between gap-2"><p className="text-sm font-semibold">Harga pokok untuk perhitungan laba</p><FunctionHint label="Harga Pokok Transaksi" text="Perubahan hanya berlaku untuk transaksi baru. Transaksi lama tetap menggunakan harga pokok saat dibuat." /></div>
              <Button className="rounded-xl" disabled={busyKey==="purchase-cost"||salesDraft.hargaBeli.trim()===""} onClick={()=>purchaseCostMutation.mutate()}>{busyKey==="purchase-cost"?<Loader2 className="animate-spin"/>:<Save/>}Simpan Harga Pokok</Button>
            </CardContent>
          </Card>

          {salesDraft.inventoryMode==="quantity"?(
            <Card className="rounded-2xl shadow-sm">
              <CardHeader className="flex flex-row items-center justify-between gap-2"><CardTitle className="text-base">Stok Penjualan</CardTitle><FunctionHint label="Saldo stok penjualan" text="Stok awal dapat diisi setelah pencatatan jumlah dipilih. Setiap perubahan jumlah akan tercatat." /></CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border bg-muted/20 p-3"><p className="text-xs text-muted-foreground">Stok saat ini</p><p className="mt-1 text-2xl font-black tabular-nums">{stockBalance.data?.jumlah??0}</p><p className="mt-1 text-[10px] text-muted-foreground">{stockBalance.isPending?"Memuat saldo…":stockBalance.error?"Saldo belum dapat dibaca":"Unit tersedia untuk dijual"}</p></div>
                <div className="space-y-2">
                  <label className="grid gap-1 text-xs font-semibold">Jumlah stok baru<Input className="h-10 rounded-xl" type="number" min={0} step={1} value={stockQuantityDraft} onChange={e=>setStockQuantityDraft(e.target.value)}/></label>
                  <label className="grid gap-1 text-xs font-semibold">Alasan perubahan<Input className="h-10 rounded-xl" value={stockReasonDraft} onChange={e=>setStockReasonDraft(e.target.value)} placeholder="Contoh: stok awal / hasil opname"/></label>
                  <Button className="w-full rounded-xl" disabled={busyKey==="sale-stock"||stockBalance.isPending||!stockReasonDraft.trim()} onClick={()=>saleStockMutation.mutate()}>{busyKey==="sale-stock"?<Loader2 className="animate-spin"/>:<Save/>}Simpan Mutasi Stok</Button>
                </div>
              </CardContent>
            </Card>
          ):null}

        </TabsContent>

        <TabsContent value="variants" className="space-y-4">
          <Card className="rounded-2xl shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-base">Tambah Varian</CardTitle>
              <FunctionHint label="Varian barang" text="Varian adalah pilihan seperti warna, ukuran, atau kapasitas. Jumlah unit fisik tetap dicatat di Inventaris." />
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className="grid gap-2 text-sm font-medium">Nama varian<Input className="h-11 rounded-xl" value={newVariant.name} onChange={(e) => setNewVariant((d) => ({ ...d, name: e.target.value }))} placeholder="Contoh: Hitam" /></label>
              <label className="grid gap-2 text-sm font-medium">Kode internal<Input className="h-11 rounded-xl" value={newVariant.code} onChange={(e) => setNewVariant((d) => ({ ...d, code: e.target.value }))} placeholder="Opsional" /></label>
              <label className="grid gap-2 text-sm font-medium">Warna<Input className="h-11 rounded-xl" value={newVariant.color} onChange={(e) => setNewVariant((d) => ({ ...d, color: e.target.value }))} placeholder="Contoh: hitam" /></label>
              <label className="grid gap-2 text-sm font-medium">Kapasitas<Input className="h-11 rounded-xl" value={newVariant.capacityLiters} onChange={(e) => setNewVariant((d) => ({ ...d, capacityLiters: e.target.value }))} placeholder="Contoh: 60 liter atau 4 orang" /></label>
              <label className="grid gap-2 text-sm font-medium sm:col-span-2">Deskripsi<Input className="h-11 rounded-xl" value={newVariant.description} onChange={(e) => setNewVariant((d) => ({ ...d, description: e.target.value }))} placeholder="Pembeda yang bermakna bagi produk" /></label>
              <Button className="self-end h-11 rounded-xl" disabled={!newVariant.name.trim() || busyKey === "variant-create"} onClick={() => createVariantMutation.mutate()}>{busyKey === "variant-create" ? <Loader2 className="animate-spin" /> : <Plus />}Tambah Varian</Button>
            </CardContent>
          </Card>

          {current.variants.length === 0 ? (
            <Card className="rounded-2xl"><CardContent className="flex min-h-48 items-center justify-center p-6 text-center"><div><p className="font-semibold">Belum ada varian</p><p className="mt-1 text-xs text-muted-foreground">Belum ada varian.</p></div></CardContent></Card>
          ) : current.variants.map((variant) => {
            const draft = variantDrafts[variant.varian_barang_id] ?? variantDraftFrom(variant);
            const salesDraft = variantSalesDrafts[variant.varian_barang_id] ?? variantSalesDraftFrom(variant);
            return (
              <Card key={variant.varian_barang_id} className="rounded-2xl shadow-sm">
                <details className="group">
                  <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                    <CardHeader className="flex flex-row items-center justify-between gap-3 py-3">
                      <div className="min-w-0"><CardTitle className="truncate text-sm">{variant.nama}</CardTitle><p className="mt-0.5 truncate text-[11px] text-muted-foreground">{variant.kode_internal || current.nama}</p></div>
                      <div className="flex shrink-0 items-center gap-2"><Badge variant={variant.status === "active" ? "default" : "secondary"} className="rounded-full">{catalogStatusLabel(variant.status)}</Badge><span className="text-[10px] font-semibold text-primary group-open:hidden">Kelola</span><span className="hidden text-[10px] font-semibold text-primary group-open:inline">Tutup</span></div>
                    </CardHeader>
                  </summary>
                <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="grid gap-2 text-sm font-medium">Nama<Input className="h-11 rounded-xl" value={draft.name} onChange={(e) => updateVariantDraft(variant.varian_barang_id, { name: e.target.value })} /></label>
                  <label className="grid gap-2 text-sm font-medium">Kode internal<Input className="h-11 rounded-xl" value={draft.code} onChange={(e) => updateVariantDraft(variant.varian_barang_id, { code: e.target.value })} /></label>
                  <label className="grid gap-2 text-sm font-medium">Deskripsi<Input className="h-11 rounded-xl" value={draft.description} onChange={(e) => updateVariantDraft(variant.varian_barang_id, { description: e.target.value })} /></label>
                  <label className="grid gap-2 text-sm font-medium">Warna<Input className="h-11 rounded-xl" value={draft.color} onChange={(e) => updateVariantDraft(variant.varian_barang_id, { color: e.target.value })} placeholder="Contoh: hitam" /></label>
                  <label className="grid gap-2 text-sm font-medium">Kapasitas<Input className="h-11 rounded-xl" value={draft.capacityLiters} onChange={(e) => updateVariantDraft(variant.varian_barang_id, { capacityLiters: e.target.value })} placeholder="Contoh: 60 liter atau 4 orang" /></label>
                  <div className="grid gap-2 text-sm font-medium">
                    <div className="flex items-center justify-between gap-2"><label htmlFor={"variant-hpp-" + variant.varian_barang_id}>Harga Pokok Varian (IDR)</label><FunctionHint label="Harga pokok varian" text="Kosongkan untuk menggunakan harga pokok barang utama." /></div>
                    <Input id={"variant-hpp-" + variant.varian_barang_id} className="h-11 rounded-xl" type="number" min="0" step="1" inputMode="decimal" value={variantHppDrafts[variant.varian_barang_id] ?? (variant.harga_beli == null ? "" : String(variant.harga_beli))} onChange={e=>setVariantHppDrafts(current=>({...current,[variant.varian_barang_id]:e.target.value}))} placeholder={current.harga_beli==null?"Ikuti harga pokok barang utama":"Harga pokok varian"}/>
                  </div>
                  <div className="lg:col-span-3 space-y-3 rounded-xl border bg-muted/15 p-3">
                    <div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold">Penggunaan & Harga Varian</p><FunctionHint label="Penggunaan varian" text="Penggunaan varian dapat mengikuti barang utama atau diatur terpisah. Foto varian tidak mengubah jumlah atau kondisi unit." /></div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="grid gap-1.5 text-xs font-semibold">Penggunaan untuk sewa
                        <Select value={salesDraft.isRentable} onValueChange={(value) => setVariantSalesDrafts((state) => ({ ...state, [variant.varian_barang_id]: { ...salesDraft, isRentable: value as VariantSalesDraft["isRentable"] } }))}>
                          <SelectTrigger className="h-10 rounded-xl"><SelectValue /></SelectTrigger>
                          <SelectContent><SelectItem value="inherit">Ikuti produk</SelectItem><SelectItem value="true">Dapat disewakan</SelectItem><SelectItem value="false">Tidak disewakan</SelectItem></SelectContent>
                        </Select>
                      </label>
                      <label className="grid gap-1.5 text-xs font-semibold">Penggunaan untuk jual
                        <Select value={salesDraft.isSellable} onValueChange={(value) => setVariantSalesDrafts((state) => ({ ...state, [variant.varian_barang_id]: { ...salesDraft, isSellable: value as VariantSalesDraft["isSellable"] } }))}>
                          <SelectTrigger className="h-10 rounded-xl"><SelectValue /></SelectTrigger>
                          <SelectContent><SelectItem value="inherit">Ikuti produk</SelectItem><SelectItem value="true">Dapat dijual</SelectItem><SelectItem value="false">Tidak dijual</SelectItem></SelectContent>
                        </Select>
                      </label>
                      <label className="grid gap-1.5 text-xs font-semibold">Mode stok
                        <Select value={salesDraft.inventoryMode} onValueChange={(value) => setVariantSalesDrafts((state) => ({ ...state, [variant.varian_barang_id]: { ...salesDraft, inventoryMode: value as VariantSalesDraft["inventoryMode"] } }))}>
                          <SelectTrigger className="h-10 rounded-xl"><SelectValue /></SelectTrigger>
                          <SelectContent><SelectItem value="inherit">Ikuti produk</SelectItem><SelectItem value="serialized">Unit fisik terlacak</SelectItem><SelectItem value="quantity">Stok jumlah</SelectItem><SelectItem value="untracked">Tidak mengurangi stok</SelectItem></SelectContent>
                        </Select>
                      </label>
                      <div className="grid gap-1.5 text-xs font-semibold">
                        <div className="flex items-center justify-between gap-1"><label htmlFor={"variant-sale-price-" + variant.varian_barang_id}>Harga jual varian</label><FunctionHint label="Harga jual varian" text="Kosongkan untuk mengikuti harga jual produk induk." /></div>
                        <Input id={"variant-sale-price-" + variant.varian_barang_id} className="h-10 rounded-xl" type="number" min="1" step="1" value={salesDraft.hargaJual} onChange={(e) => setVariantSalesDrafts((state) => ({ ...state, [variant.varian_barang_id]: { ...salesDraft, hargaJual: e.target.value } }))} placeholder={current.harga_jual == null ? "Wajib jika dijual" : "Ikuti " + formatCatalogMoney(current.harga_jual, "IDR")} />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <FunctionHint label="Pencatatan stok varian" text="Pilih cara pencatatan sesuai jenis barang. Barang habis pakai dapat dijual tanpa mengurangi stok; barang fisik perlu dicatat per unit." />
                      <Button size="sm" variant="outline" className="rounded-xl" disabled={busyKey === "variant-sales-" + variant.varian_barang_id} onClick={() => variantSalesConfigMutation.mutate(variant)}>{busyKey === "variant-sales-" + variant.varian_barang_id ? <Loader2 className="animate-spin" /> : <Save />}Simpan Pengaturan Varian</Button>
                    </div>
                  </div>
                  <div className="lg:col-span-3 flex flex-wrap gap-2 border-t pt-4">
                    <Button size="sm" className="rounded-xl" disabled={busyKey === "variant-" + variant.varian_barang_id} onClick={() => variantSaveMutation.mutate(variant)}>{busyKey === "variant-" + variant.varian_barang_id ? <Loader2 className="animate-spin" /> : <Save />}Simpan Varian</Button>
                    <Button size="sm" variant="outline" className="rounded-xl" disabled={busyKey === "variant-status-" + variant.varian_barang_id} onClick={() => variantStatusMutation.mutate({ variant, status: variant.status === "active" ? "inactive" : "active" })}>{variant.status === "active" ? "Nonaktifkan" : "Aktifkan"}</Button>
                    <Button size="sm" variant="outline" className="rounded-xl" disabled={busyKey === "variant-hpp-" + variant.varian_barang_id || (variantHppDrafts[variant.varian_barang_id] ?? (variant.harga_beli == null ? "" : String(variant.harga_beli)))==="" || Number(variantHppDrafts[variant.varian_barang_id] ?? variant.harga_beli)<0} onClick={()=>variantPurchaseCostMutation.mutate({variant,hargaBeli:Number(variantHppDrafts[variant.varian_barang_id] ?? variant.harga_beli)})}>{busyKey === "variant-hpp-" + variant.varian_barang_id ? <Loader2 className="animate-spin"/> : <Save/>}Simpan Harga Pokok</Button>
                  </div>
                  {context.data?.usahaId ? (
                    <div className="lg:col-span-3">
                      <VariantMediaManager
                        usahaId={context.data.usahaId}
                        variantId={variant.varian_barang_id}
                        media={variant.media ?? []}
                      />
                    </div>
                  ) : null}
                </CardContent>
                </details>
              </Card>
            );
          })}

          <div className="flex justify-end">
            <FunctionHint label="Dampak perubahan varian" text="Mengubah informasi varian tidak mengubah jumlah atau kondisi unit fisik. Pengelolaan unit tetap dilakukan melalui Inventaris." />
          </div>
        </TabsContent>

        <TabsContent value="tariffs" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">Tarif barang</p>
            <FunctionHint label="Tarif sewa" text="Tarif menentukan harga sewa untuk periode tertentu. Perubahan tarif tidak mengubah harga pada transaksi yang sudah dibuat." />
          </div>
          {current.tariffs.length === 0 ? (
            <Card className="rounded-2xl"><CardContent className="flex min-h-48 items-center justify-center p-6 text-center"><div><p className="font-semibold">Belum ada tarif</p><p className="mt-1 text-xs text-muted-foreground">Belum ada tarif untuk barang ini.</p></div></CardContent></Card>
          ) : current.tariffs.map((tariff) => {
            const draft = tariffDrafts[tariff.tarif_sewa_id] ?? { name: tariff.nama, durationValue: String(tariff.durasi_nilai), durationUnit: tariff.durasi_unit, nominal: String(tariff.nominal) };
            return (
              <Card key={tariff.tarif_sewa_id} className="rounded-2xl shadow-sm">
                <details className="group">
                  <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                    <CardHeader className="flex flex-row items-center justify-between gap-3 py-3">
                      <div className="min-w-0"><CardTitle className="truncate text-sm">{tariff.nama}</CardTitle><p className="mt-0.5 text-xs text-muted-foreground">{formatCatalogMoney(tariff.nominal, tariff.currency_code)} · {formatTariffDuration(tariff)}</p></div>
                      <div className="flex shrink-0 items-center gap-2"><Badge variant={tariff.status === "active" ? "default" : "secondary"} className="rounded-full">{catalogStatusLabel(tariff.status)}</Badge><span className="text-[10px] font-semibold text-primary group-open:hidden">Kelola</span><span className="hidden text-[10px] font-semibold text-primary group-open:inline">Tutup</span></div>
                    </CardHeader>
                  </summary>
                <CardContent className="grid gap-4 lg:grid-cols-4">
                  <label className="grid gap-2 text-sm font-medium">Nama<Input className="h-11 rounded-xl" value={draft.name} onChange={(e) => setTariffDrafts((d) => ({ ...d, [tariff.tarif_sewa_id]: { ...draft, name: e.target.value } }))} /></label>
                  <label className="grid gap-2 text-sm font-medium">Durasi<input className="h-11 rounded-xl border bg-background px-3" inputMode="numeric" value={draft.durationValue} onChange={(e) => setTariffDrafts((d) => ({ ...d, [tariff.tarif_sewa_id]: { ...draft, durationValue: e.target.value } }))} /></label>
                  <label className="grid gap-2 text-sm font-medium">Satuan<input className="h-11 rounded-xl border bg-background px-3" value={draft.durationUnit} onChange={(e) => setTariffDrafts((d) => ({ ...d, [tariff.tarif_sewa_id]: { ...draft, durationUnit: e.target.value } }))} /></label>
                  <label className="grid gap-2 text-sm font-medium">Nominal IDR<input className="h-11 rounded-xl border bg-background px-3" inputMode="decimal" value={draft.nominal} onChange={(e) => setTariffDrafts((d) => ({ ...d, [tariff.tarif_sewa_id]: { ...draft, nominal: e.target.value } }))} /></label>
                  <div className="lg:col-span-4 flex flex-wrap items-center gap-2 border-t pt-4">
                    <Button size="sm" className="rounded-xl" disabled={busyKey === "tariff-" + tariff.tarif_sewa_id} onClick={() => tariffSaveMutation.mutate(tariff)}>{busyKey === "tariff-" + tariff.tarif_sewa_id ? <Loader2 className="animate-spin" /> : <Save />}Simpan Tarif</Button>
                    <Button size="sm" variant="outline" className="rounded-xl" disabled={busyKey === "tariff-status-" + tariff.tarif_sewa_id} onClick={() => tariffStatusMutation.mutate({ tariff, status: tariff.status === "active" ? "inactive" : "active" })}>{tariff.status === "active" ? "Nonaktifkan" : "Aktifkan"}</Button>
                    <span className="ml-auto text-xs text-muted-foreground">Berlaku mulai {new Date(tariff.berlaku_mulai).toLocaleDateString("id-ID")}</span>
                  </div>
                </CardContent>
                </details>
              </Card>
            );
          })}
        </TabsContent>

        <TabsContent value="media" className="space-y-4">
          <Card className="rounded-2xl shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-base">Tambah Media Produk</CardTitle>
              <FunctionHint label="Media produk" text="Unggah foto barang yang layak ditampilkan pada katalog. Foto identitas penyewa dan bukti kondisi unit tidak ditempatkan di sini." />
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 lg:grid-cols-[1.1fr_.9fr]">
                <label className="flex min-h-44 cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed p-6 text-center focus-within:ring-2 focus-within:ring-ring">
                  <ImagePlus className="size-8 text-muted-foreground" />
                  <span className="mt-3 font-semibold">Pilih gambar</span>
                  <span className="mt-1 text-sm text-muted-foreground">JPG, PNG, WebP · maksimal 8 MB</span>
                  <input ref={fileInputRef} type="file" accept="image/*" className="sr-only" onChange={(e) => setMediaFile(e.target.files?.[0] ?? null)} />
                </label>
                <div className="rounded-2xl border p-4">
                  {mediaPreview ? <img src={mediaPreview} alt="Preview media baru" className="aspect-[4/3] w-full rounded-xl object-cover" /> : <div className="grid aspect-[4/3] place-items-center rounded-xl bg-muted text-sm text-muted-foreground">Preview muncul di sini</div>}
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <div className="min-w-0"><p className="truncate text-sm font-medium">{mediaFile?.name ?? "Belum memilih file"}</p><p className="text-xs text-muted-foreground">{mediaFile ? Math.round(mediaFile.size / 1024) + " KB" : "Belum ada upload"}</p></div>
                    <Button size="icon" variant="ghost" className="rounded-xl" disabled={!mediaFile} onClick={() => { setMediaFile(null); if (fileInputRef.current) fileInputRef.current.value = ""; }} aria-label="Hapus file terpilih"><X /></Button>
                  </div>
                </div>
              </div>
              <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={mediaCover} onChange={(e) => setMediaCover(e.target.checked)} /> Jadikan cover</label>
                <Button className="h-11 rounded-xl" disabled={!mediaFile || busyKey === "media-upload"} onClick={() => mediaUploadMutation.mutate()}>{busyKey === "media-upload" ? <Loader2 className="animate-spin" /> : <Upload />}Upload Media</Button>
              </div>
              {mediaError ? <Alert variant="destructive"><AlertTitle>Upload belum selesai</AlertTitle><AlertDescription>{mediaError}</AlertDescription></Alert> : null}
            </CardContent>
          </Card>

          {unavailableMedia.length > 0 ? (
            <Alert>
              <AlertTitle>Referensi media lama tidak tersedia</AlertTitle>
              <AlertDescription>
                {unavailableMedia.length} foto lama belum dapat ditampilkan. Periksa foto yang tersedia sebelum mengunggah ulang file yang sama.
              </AlertDescription>
            </Alert>
          ) : null}

          <Card className="rounded-2xl shadow-sm">
            <CardHeader><CardTitle className="text-base">Galeri Produk</CardTitle></CardHeader>
            <CardContent>
              {current.media.length === 0 ? <div className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">Belum ada media katalog.</div> : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {availableMedia.map((media, index) => {
                    const url = getCatalogMediaUrl(media.storage_bucket, media.storage_path);
                    return (
                      <div key={media.barang_media_id} className="overflow-hidden rounded-2xl border bg-card">
                        <div className="relative aspect-square bg-muted">
                          <img src={url} alt={media.is_cover ? "Cover produk" : "Media produk " + (index + 1)} className="size-full object-cover" onError={(event) => { event.currentTarget.style.display = "none"; }} />
                          <div className="absolute inset-x-2 top-2 flex justify-between gap-2">
                            {media.is_cover ? <Badge className="rounded-full">Cover</Badge> : <span />}
                            <Badge variant="outline" className="rounded-full bg-background/90">{index + 1}</Badge>
                          </div>
                        </div>
                        <div className="space-y-2 p-3">
                          <div className="flex flex-wrap gap-2">
                            <Button size="sm" variant="outline" className="rounded-xl" disabled={busyKey.startsWith("media-cover-")} onClick={() => mediaCoverMutation.mutate(media)}>{media.is_cover ? "Lepas Cover" : "Jadikan Cover"}</Button>
                            <Button size="icon" variant="outline" className="rounded-xl" disabled={index === 0 || busyKey === "media-reorder"} onClick={() => moveMedia(index, -1)} aria-label="Naikkan media"><ArrowUp /></Button>
                            <Button size="icon" variant="outline" className="rounded-xl" disabled={index === current.media.length - 1 || busyKey === "media-reorder"} onClick={() => moveMedia(index, 1)} aria-label="Turunkan media"><ArrowDown /></Button>
                            <Button size="icon" variant="outline" className="rounded-xl text-destructive" disabled={busyKey === "media-remove-" + media.barang_media_id} onClick={() => { if (window.confirm("Hapus media ini dari katalog?")) mediaRemoveMutation.mutate(media); }} aria-label="Hapus media"><Trash2 /></Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

        </TabsContent>

        <TabsContent value="packages" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">Paket yang menggunakan barang ini</p>
            <FunctionHint label="Isi paket" text="Daftar ini menunjukkan paket yang menggunakan barang atau variannya. Untuk mengubah isi paket, buka bagian Paket." />
          </div>
          {current.package_references.length === 0 ? (
            <Card className="rounded-2xl"><CardContent className="flex min-h-48 items-center justify-center p-6 text-center"><div><p className="font-semibold">Belum menjadi komponen paket</p><p className="mt-1 text-xs text-muted-foreground">Komposisi paket dikelola dari tab Paket.</p></div></CardContent></Card>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {current.package_references.map((reference) => (
            <Card key={reference.komponen_paket_id} className="rounded-xl shadow-none">
              <CardContent className="flex min-w-0 flex-col gap-1.5 p-3">
                <div><p className="font-semibold">{reference.paket?.nama ?? "Paket tidak ditemukan"}</p><p className="text-sm text-muted-foreground">Jumlah {reference.jumlah} · {reference.paket?.is_public ? "Publik" : "Internal"} · {reference.paket?.status === "active" ? "Aktif" : reference.paket?.status === "inactive" ? "Tidak Aktif" : "Draf"}</p></div>
                <Badge variant="outline" className="rounded-full">Digunakan dalam paket</Badge>
              </CardContent>
            </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

    </div>
  );
}
