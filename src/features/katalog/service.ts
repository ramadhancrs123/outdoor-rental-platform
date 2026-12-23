import { createClientId } from "@/lib/client-id";
import { supabase } from "@/app/providers/supabase/client";
import type { CatalogCategory, CatalogListFilters, CatalogPackageMedia, CatalogPackagePromo, CatalogPackageReference, CatalogProduct, CatalogProductDetail, CatalogRentalPromotion, CatalogSummary, CatalogStockSummary, CatalogTariff, CatalogVariant, CatalogVariantMedia, CatalogVariantOption } from "./types";
import { CATALOG_PRODUCT_MEDIA_BUCKET } from "./types";
import { resolvePackagePrice } from "./pricing";
import { isActiveCatalogTariff } from "./utils";

type MembershipRow = { usaha_id: string; status: string };

type CatalogRentalPromotionRow = CatalogRentalPromotion & {
  barang_id: string | null;
  varian_barang_id: string | null;
  started_at: string;
  created_at: string;
  ended_at: string | null;
};

async function loadActiveRentalPromotions(
  usahaId: string,
  productIds: string[],
  variantIds: string[],
) {
  const now = new Date();
  const nowIso = now.toISOString();
  const select = "promosi_katalog_id,barang_id,varian_barang_id,diskon_persen,started_at,created_at,valid_until,ended_at";
  const [productsResult, variantsResult] = await Promise.all([
    productIds.length
      ? supabase.from("promosi_katalog").select(select).eq("usaha_id", usahaId)
          .eq("channel", "rental").eq("status", "active").is("ended_at", null)
          .is("varian_barang_id", null).in("barang_id", productIds).lte("started_at", nowIso)
          .order("started_at", { ascending: false }).order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null } as const),
    variantIds.length
      ? supabase.from("promosi_katalog").select(select).eq("usaha_id", usahaId)
          .eq("channel", "rental").eq("status", "active").is("ended_at", null)
          .is("barang_id", null).in("varian_barang_id", variantIds).lte("started_at", nowIso)
          .order("started_at", { ascending: false }).order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null } as const),
  ]);
  if (productsResult.error) throw productsResult.error;
  if (variantsResult.error) throw variantsResult.error;

  const isCurrent = (row: CatalogRentalPromotionRow) =>
    row.started_at <= nowIso && (!row.valid_until || new Date(row.valid_until).getTime() > now.getTime()) && !row.ended_at;
  const byProduct = new Map<string, CatalogRentalPromotion>();
  const byVariant = new Map<string, CatalogRentalPromotion>();
  for (const row of (productsResult.data ?? []) as CatalogRentalPromotionRow[]) {
    if (row.barang_id && isCurrent(row) && !byProduct.has(row.barang_id)) {
      byProduct.set(row.barang_id, { promosi_katalog_id: row.promosi_katalog_id, diskon_persen: Number(row.diskon_persen), valid_until: row.valid_until });
    }
  }
  for (const row of (variantsResult.data ?? []) as CatalogRentalPromotionRow[]) {
    if (row.varian_barang_id && isCurrent(row) && !byVariant.has(row.varian_barang_id)) {
      byVariant.set(row.varian_barang_id, { promosi_katalog_id: row.promosi_katalog_id, diskon_persen: Number(row.diskon_persen), valid_until: row.valid_until });
    }
  }
  return { byProduct, byVariant };
}

async function resolveCurrentUsahaId(): Promise<string> {
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session?.user) throw new Error("Sesi admin tidak ditemukan.");
  const { data: admin, error: adminError } = await supabase.from("akun_admin").select("akun_admin_id").eq("auth_user_id", session.user.id).eq("status", "active").maybeSingle();
  if (adminError) throw adminError;
  if (!admin) throw new Error("Akun admin aktif tidak ditemukan.");
  const { data: memberships, error: membershipError } = await supabase.from("keanggotaan_usaha").select("usaha_id,status").eq("akun_admin_id", admin.akun_admin_id).eq("status", "active");
  if (membershipError) throw membershipError;
  const rows = (memberships ?? []) as MembershipRow[];
  if (rows.length === 0) throw new Error("Akun admin belum memiliki Usaha aktif.");
  if (rows.length > 1) throw new Error("Konteks Usaha belum ditentukan. Katalog membutuhkan satu Usaha aktif sebelum data dapat ditampilkan.");
  return rows[0].usaha_id;
}

export async function getCatalogContext() {
  const usahaId = await resolveCurrentUsahaId();
  const { data: usaha, error } = await supabase.from("usaha").select("usaha_id,nama,slug").eq("usaha_id", usahaId).maybeSingle();
  if (error) throw error;
  if (!usaha) throw new Error("Usaha aktif tidak ditemukan.");
  return { usahaId, usahaName: usaha.nama as string, usahaSlug: usaha.slug as string };
}

export async function getCatalogSummary(usahaId: string): Promise<CatalogSummary> {
  const [categoriesResult, productsResult, activeResult, inactiveResult] = await Promise.all([
    supabase.from("kategori_barang").select("kategori_barang_id", { count: "exact", head: true }).eq("usaha_id", usahaId),
    supabase.from("barang").select("barang_id", { count: "exact", head: true }).eq("usaha_id", usahaId),
    supabase.from("barang").select("barang_id", { count: "exact", head: true }).eq("usaha_id", usahaId).eq("status", "active"),
    supabase.from("barang").select("barang_id", { count: "exact", head: true }).eq("usaha_id", usahaId).eq("status", "inactive"),
  ]);

  for (const result of [categoriesResult, productsResult, activeResult, inactiveResult]) {
    if (result.error) throw result.error;
  }

  return {
    categoryCount: categoriesResult.count ?? 0,
    productCount: productsResult.count ?? 0,
    activeCount: activeResult.count ?? 0,
    inactiveCount: inactiveResult.count ?? 0,
  };
}

export async function listCatalogCategories(usahaId: string): Promise<CatalogCategory[]> {
  const { data, error } = await supabase.from("kategori_barang").select("kategori_barang_id,usaha_id,nama,deskripsi,urutan_tampilan,status,created_at,updated_at").eq("usaha_id", usahaId).order("nama", { ascending: true });
  if (error) throw error;
  return (data ?? []) as CatalogCategory[];
}

export async function listCatalogVariants(usahaId: string): Promise<CatalogVariantOption[]> {
  const { data, error } = await supabase
    .from("varian_barang")
    .select("varian_barang_id,barang_id,usaha_id,nama,kode_internal,deskripsi,atribut_pembeda,status,is_rentable,is_sellable,harga_jual,harga_beli,inventory_mode,updated_at,barang:barang!varian_barang_tenant_fk(barang_id,nama)")
    .eq("usaha_id", usahaId)
    .order("nama", { ascending: true });
  if (error) throw error;

  const rows = (data ?? []) as unknown as Array<CatalogVariant & { barang?: { nama?: string | null } | null }>;
  const ids = rows.map((variant) => variant.varian_barang_id);
  const mediaResult = ids.length
    ? await supabase.from("varian_barang_media")
        .select("varian_barang_media_id,usaha_id,varian_barang_id,storage_bucket,storage_path,media_type,urutan,is_cover,status")
        .eq("usaha_id", usahaId).in("varian_barang_id", ids).eq("status", "valid")
        .order("is_cover", { ascending: false }).order("urutan", { ascending: true })
    : { data: [], error: null } as const;
  if (mediaResult.error) throw mediaResult.error;

  const mediaByVariant = new Map<string, CatalogVariantMedia[]>();
  for (const row of (mediaResult.data ?? []) as CatalogVariantMedia[]) {
    const list = mediaByVariant.get(row.varian_barang_id) ?? [];
    list.push({ ...row, url: getCatalogMediaUrl(row.storage_bucket, row.storage_path) });
    mediaByVariant.set(row.varian_barang_id, list);
  }

  return rows.map((variant) => ({
    varian_barang_id: variant.varian_barang_id,
    barang_id: variant.barang_id,
    usaha_id: variant.usaha_id,
    nama: variant.nama,
    kode_internal: variant.kode_internal,
    deskripsi: variant.deskripsi,
    atribut_pembeda: variant.atribut_pembeda,
    status: variant.status,
    is_rentable: variant.is_rentable,
    is_sellable: variant.is_sellable,
    harga_jual: variant.harga_jual,
    harga_beli: variant.harga_beli,
    inventory_mode: variant.inventory_mode,
    updated_at: variant.updated_at,
    media: mediaByVariant.get(variant.varian_barang_id) ?? [],
    barang_nama: variant.barang?.nama ?? "Barang",
  }));
}

export function getCatalogMediaUrl(storageBucket: string, storagePath: string) {
  return supabase.storage.from(storageBucket).getPublicUrl(storagePath).data.publicUrl;
}

export async function uploadCatalogPackageMediaFile(
  usahaId: string,
  paketSewaId: string,
  file: File,
  options: { isCover?: boolean; urutan?: number; idempotencyKey?: string } = {},
) {
  if (!file.type.startsWith("image/")) throw new Error("Media paket harus berupa gambar.");
  if (file.size > 8 * 1024 * 1024) throw new Error("Ukuran gambar maksimal 8 MB.");

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "package-image";
  const mediaId = createClientId();
  const storagePath = usahaId + "/paket/" + paketSewaId + "/" + mediaId + "/" + safeName;

  const { error: uploadError } = await supabase.storage
    .from(CATALOG_PRODUCT_MEDIA_BUCKET)
    .upload(storagePath, file, { upsert: false, contentType: file.type });

  if (uploadError) throw uploadError;

  try {
    return await addCatalogPackageMedia(
      usahaId,
      {
        paketSewaId,
        storageBucket: CATALOG_PRODUCT_MEDIA_BUCKET,
        storagePath,
        mediaType: file.type,
        urutan: options.urutan ?? 1,
        isCover: options.isCover ?? false,
      },
      { idempotencyKey: options.idempotencyKey },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith("UNKNOWN_OUTCOME:")) throw new Error(message);
    throw new Error(
      "Upload berhasil tetapi pencatatan media paket belum dapat dipastikan. Jangan upload ulang file yang sama sebelum memeriksa state. " +
      message,
    );
  }
}

export async function uploadCatalogMediaFile(
  usahaId: string,
  barangId: string,
  file: File,
  options: { isCover?: boolean; urutan?: number; idempotencyKey?: string } = {},
) {
  if (!file.type.startsWith("image/")) throw new Error("Media katalog harus berupa gambar.");
  if (file.size > 8 * 1024 * 1024) throw new Error("Ukuran gambar maksimal 8 MB.");

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "product-image";
  const mediaId = createClientId();
  const storagePath = usahaId + "/" + barangId + "/" + mediaId + "/" + safeName;

  const { error: uploadError } = await supabase.storage
    .from(CATALOG_PRODUCT_MEDIA_BUCKET)
    .upload(storagePath, file, { upsert: false, contentType: file.type });

  if (uploadError) throw uploadError;

  try {
    return await addCatalogMedia(
      usahaId,
      {
        barangId,
        storageBucket: CATALOG_PRODUCT_MEDIA_BUCKET,
        storagePath,
        mediaType: file.type,
        urutan: options.urutan ?? 1,
        isCover: options.isCover ?? false,
      },
      { idempotencyKey: options.idempotencyKey },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith("UNKNOWN_OUTCOME:")) throw new Error(message);
    throw new Error(
      "Upload berhasil tetapi pencatatan media belum dapat dipastikan. Jangan upload ulang file yang sama sebelum memeriksa state. " +
      message,
    );
  }
}

export async function uploadCatalogVariantMediaFile(
  usahaId: string,
  variantId: string,
  file: File,
  options: { isCover?: boolean; urutan?: number; idempotencyKey?: string } = {},
): Promise<CatalogVariantMedia> {
  if (!file.type.startsWith("image/")) throw new Error("Foto varian harus berupa gambar.");
  if (file.size > 8 * 1024 * 1024) throw new Error("Ukuran gambar maksimal 8 MB.");

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "variant-image";
  const mediaId = createClientId();
  const storagePath = usahaId + "/varian/" + variantId + "/" + mediaId + "/" + safeName;
  const { error: uploadError } = await supabase.storage
    .from(CATALOG_PRODUCT_MEDIA_BUCKET)
    .upload(storagePath, file, { upsert: false, contentType: file.type });
  if (uploadError) throw uploadError;

  const idempotencyKey = options.idempotencyKey ?? "add-katalog-variant-media-" + mediaId;
  try {
    const row = await executeCatalogCommand<CatalogVariantMedia>(
      usahaId,
      "add_varian_barang_media",
      "command_add_varian_barang_media",
      {
        p_usaha_id: usahaId,
        p_varian_barang_id: variantId,
        p_storage_bucket: CATALOG_PRODUCT_MEDIA_BUCKET,
        p_storage_path: storagePath,
        p_media_type: file.type,
        p_urutan: options.urutan ?? 1,
        p_is_cover: options.isCover ?? true,
        p_idempotency_key: idempotencyKey,
        p_request_id: createClientId(),
      },
      "Penambahan foto varian",
      idempotencyKey,
    );
    return { ...row, url: getCatalogMediaUrl(row.storage_bucket, row.storage_path) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith("UNKNOWN_OUTCOME:")) throw new Error(message);
    throw new Error("Upload berhasil tetapi pencatatan foto varian belum dapat dipastikan. Jangan upload ulang file yang sama sebelum memeriksa status. " + message);
  }
}

export async function removeCatalogVariantMedia(
  usahaId: string,
  mediaId: string,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("remove-katalog-variant-media", options);
  return executeCatalogCommand(
    usahaId,
    "remove_varian_barang_media",
    "command_remove_varian_barang_media",
    {
      p_usaha_id: usahaId,
      p_varian_barang_media_id: mediaId,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Penghapusan foto varian",
    idempotencyKey,
  );
}

export async function setCatalogVariantMediaCover(
  usahaId: string,
  mediaId: string,
  isCover: boolean,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-katalog-variant-media-cover", options);
  return executeCatalogCommand(
    usahaId,
    "set_varian_barang_media_cover",
    "command_set_varian_barang_media_cover",
    {
      p_usaha_id: usahaId,
      p_varian_barang_media_id: mediaId,
      p_is_cover: isCover,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Perubahan foto utama varian",
    idempotencyKey,
  );
}

export async function listCatalogProducts(usahaId: string, filters: CatalogListFilters) {
  const start = (filters.page - 1) * filters.pageSize;
  const end = start + filters.pageSize - 1;
  let query = supabase
    .from("barang")
    .select(
      "barang_id,usaha_id,kategori_barang_id,nama,slug,deskripsi,ringkasan_publik,status,is_public,is_rentable,is_sellable,harga_jual,inventory_mode,updated_at,kategori:kategori_barang!barang_kategori_tenant_fk(kategori_barang_id,nama,status)",
      { count: "exact" },
    )
    .eq("usaha_id", usahaId);

  if (filters.categoryId !== "all") query = query.eq("kategori_barang_id", filters.categoryId);
  if (filters.status !== "all") query = query.eq("status", filters.status);
  if (filters.visibility === "public") query = query.eq("is_public", true);
  if (filters.visibility === "private") query = query.eq("is_public", false);

  if (filters.search.trim()) {
    const term = filters.search.trim().replace(/[,()]/g, " ");
    const categorySearch = await supabase
      .from("kategori_barang")
      .select("kategori_barang_id")
      .eq("usaha_id", usahaId)
      .ilike("nama", "%" + term + "%");

    if (categorySearch.error) throw categorySearch.error;

    const categoryIds = (categorySearch.data ?? []).map((row) => row.kategori_barang_id);
    const categoryClause = categoryIds.length ? ",kategori_barang_id.in.(" + categoryIds.join(",") + ")" : "";
    query = query.or(
      "nama.ilike.%" + term + "%,slug.ilike.%" + term + "%,deskripsi.ilike.%" + term + "%,ringkasan_publik.ilike.%" + term + "%" +
        categoryClause,
    );
  }

  const ascending = filters.sort === "updated_asc" || filters.sort === "name_asc";
  const column = filters.sort.startsWith("name") ? "nama" : "updated_at";
  const { data, error, count } = await query.order(column, { ascending }).range(start, end);
  if (error) throw error;

  const products = (data ?? []) as unknown as CatalogProduct[];
  const productIds = products.map((product) => product.barang_id);
  if (!productIds.length) return { products: [], total: count ?? 0 };

  const { data: variantRows, error: variantsError } = await supabase
    .from("varian_barang")
    .select("varian_barang_id,barang_id,is_rentable,status")
    .eq("usaha_id", usahaId)
    .in("barang_id", productIds)
    .eq("status", "active");
  if (variantsError) throw variantsError;

  const parentByVariant = new Map<string, string>();
  const rentableVariantProducts = new Set<string>();
  for (const variant of variantRows ?? []) {
    parentByVariant.set(variant.varian_barang_id, variant.barang_id);
    const parent = products.find((product) => product.barang_id === variant.barang_id);
    if (parent && (variant.is_rentable ?? parent.is_rentable)) {
      rentableVariantProducts.add(variant.barang_id);
    }
  }

  const variantIds = (variantRows ?? []).map((variant) => variant.varian_barang_id);
  const rentalPromotions = await loadActiveRentalPromotions(usahaId, productIds, variantIds);
  const tariffSelect =
    "tarif_sewa_id,usaha_id,barang_id,varian_barang_id,paket_sewa_id,nama,durasi_unit,durasi_nilai,nominal,currency_code,berlaku_mulai,berlaku_sampai,status,updated_at";
  const nowIso = new Date().toISOString();
  const activeTariffQuery = (source: "barang_id" | "varian_barang_id", ids: string[]) =>
    ids.length
      ? supabase
          .from("tarif_sewa")
          .select(tariffSelect)
          .eq("usaha_id", usahaId)
          .in(source, ids)
          .eq("status", "active")
          .lte("berlaku_mulai", nowIso)
          .or("berlaku_sampai.is.null,berlaku_sampai.gt." + nowIso)
          .order("nominal", { ascending: true })
      : Promise.resolve({ data: [], error: null } as const);

  const [productTariffsResult, variantTariffsResult] = await Promise.all([
    activeTariffQuery("barang_id", productIds),
    activeTariffQuery("varian_barang_id", variantIds),
  ]);
  if (productTariffsResult.error) throw productTariffsResult.error;
  if (variantTariffsResult.error) throw variantTariffsResult.error;

  const now = new Date();
  const tariffs = [
    ...((productTariffsResult.data ?? []) as CatalogTariff[]),
    ...((variantTariffsResult.data ?? []) as CatalogTariff[]),
  ].sort((a, b) => Number(a.nominal) - Number(b.nominal));

  const firstTariffByProduct = new Map<string, CatalogTariff>();
  for (const tariff of tariffs) {
    const productId = tariff.barang_id ?? (tariff.varian_barang_id ? parentByVariant.get(tariff.varian_barang_id) : undefined);
    if (productId && isActiveCatalogTariff(tariff, now) && !firstTariffByProduct.has(productId)) {
      firstTariffByProduct.set(productId, tariff);
    }
  }

  return {
    products: products.map((product) => ({
      ...product,
      has_rentable_variants: rentableVariantProducts.has(product.barang_id),
      active_tariff: firstTariffByProduct.get(product.barang_id) ?? null,
      rental_promotion: rentalPromotions.byProduct.get(product.barang_id) ?? null,
      rental_variant_promotions: Object.fromEntries(
        variantIds
          .filter((variantId) => parentByVariant.get(variantId) === product.barang_id && rentalPromotions.byVariant.has(variantId))
          .map((variantId) => [variantId, rentalPromotions.byVariant.get(variantId)!]),
      ),
      has_variant_promotion: variantIds.some((variantId) => parentByVariant.get(variantId) === product.barang_id && rentalPromotions.byVariant.has(variantId)),
    })),
    total: count ?? 0,
  };
}

export async function getCatalogProduct(usahaId: string, productId: string): Promise<CatalogProductDetail> {
  const productResult = await supabase.from("barang").select("barang_id,usaha_id,kategori_barang_id,nama,slug,deskripsi,ringkasan_publik,status,is_public,is_rentable,is_sellable,harga_jual,harga_beli,satuan_jual,inventory_mode,updated_at,kategori:kategori_barang!barang_kategori_tenant_fk(kategori_barang_id,nama,status)").eq("usaha_id", usahaId).eq("barang_id", productId).maybeSingle();
  if (productResult.error) throw productResult.error;
  if (!productResult.data) throw new Error("Barang tidak ditemukan dalam Usaha aktif.");
  const variantsResult = await supabase.from("varian_barang").select("varian_barang_id,barang_id,usaha_id,nama,kode_internal,deskripsi,atribut_pembeda,status,is_rentable,is_sellable,harga_jual,harga_beli,inventory_mode,updated_at").eq("usaha_id", usahaId).eq("barang_id", productId).order("nama", { ascending: true });
  if (variantsResult.error) throw variantsResult.error;
  const variants = (variantsResult.data ?? []) as CatalogVariant[];
  const variantIds = variants.map((variant) => variant.varian_barang_id);
  const rentalPromotions = await loadActiveRentalPromotions(usahaId, [productId], variantIds);
  const tariffSelect = "tarif_sewa_id,usaha_id,barang_id,varian_barang_id,paket_sewa_id,nama,durasi_unit,durasi_nilai,nominal,currency_code,berlaku_mulai,berlaku_sampai,status,updated_at";
  const productTariffQuery = supabase.from("tarif_sewa").select(tariffSelect).eq("usaha_id", usahaId).eq("barang_id", productId).order("berlaku_mulai", { ascending: false });
  const variantTariffQuery = variantIds.length
    ? supabase.from("tarif_sewa").select(tariffSelect).eq("usaha_id", usahaId).in("varian_barang_id", variantIds).order("berlaku_mulai", { ascending: false })
    : Promise.resolve({ data: [], error: null } as const);

  const [productTariffsResult, variantTariffsResult, mediaResult, variantMediaResult, packageResult] = await Promise.all([
    productTariffQuery,
    variantTariffQuery,
    supabase.from("barang_media").select("barang_media_id,usaha_id,barang_id,storage_bucket,storage_path,media_type,urutan,is_cover,status").eq("usaha_id", usahaId).eq("barang_id", productId).order("urutan", { ascending: true }),
    variantIds.length
      ? supabase.from("varian_barang_media").select("varian_barang_media_id,usaha_id,varian_barang_id,storage_bucket,storage_path,media_type,urutan,is_cover,status").eq("usaha_id", usahaId).in("varian_barang_id", variantIds).eq("status", "valid").order("is_cover", { ascending: false }).order("urutan", { ascending: true })
      : Promise.resolve({ data: [], error: null } as const),
    supabase.from("komponen_paket").select("komponen_paket_id,paket_sewa_id,jumlah,paket:paket_sewa!komponen_paket_paket_sewa_id_fkey(paket_sewa_id,nama,status,is_public)").eq("usaha_id", usahaId).eq("barang_id", productId),
  ]);
  if (productTariffsResult.error) throw productTariffsResult.error;
  if (variantTariffsResult.error) throw variantTariffsResult.error;
  if (mediaResult.error) throw mediaResult.error;
  if (variantMediaResult.error) throw variantMediaResult.error;
  if (packageResult.error) throw packageResult.error;
  const variantMediaById = new Map<string, CatalogVariantMedia[]>();
  for (const media of (variantMediaResult.data ?? []) as CatalogVariantMedia[]) {
    const rows = variantMediaById.get(media.varian_barang_id) ?? [];
    rows.push({ ...media, url: getCatalogMediaUrl(media.storage_bucket, media.storage_path) });
    variantMediaById.set(media.varian_barang_id, rows);
  }
  const variantsWithMedia = variants.map((variant) => ({
    ...variant,
    media: variantMediaById.get(variant.varian_barang_id) ?? [],
    rental_promotion: rentalPromotions.byVariant.get(variant.varian_barang_id) ?? rentalPromotions.byProduct.get(productId) ?? null,
  }));
  const tariffs = [
    ...((productTariffsResult.data ?? []) as CatalogTariff[]),
    ...((variantTariffsResult.data ?? []) as CatalogTariff[]),
  ].sort((a, b) => b.berlaku_mulai.localeCompare(a.berlaku_mulai));
  return {
    ...(productResult.data as unknown as CatalogProduct),
    active_tariff: tariffs.find((tariff) => (tariff.barang_id === productId || (tariff.varian_barang_id !== null && variantIds.includes(tariff.varian_barang_id))) && isActiveCatalogTariff(tariff)) ?? null,
    rental_promotion: rentalPromotions.byProduct.get(productId) ?? null,
    rental_variant_promotions: Object.fromEntries(rentalPromotions.byVariant.entries()),
    has_variant_promotion: rentalPromotions.byVariant.size > 0,
    variants: variantsWithMedia,
    tariffs,
    media: (mediaResult.data ?? []) as CatalogProductDetail["media"],
    package_references: (packageResult.data ?? []) as unknown as CatalogPackageReference[],
  };
}


export type CatalogReadyStock = {
  byProduct: Record<string, number>;
  byVariant: Record<string, number>;
};

export type CatalogProductCover = {
  barang_id: string;
  url: string | null;
};

export async function listCatalogProductCovers(usahaId: string, productIds: string[]): Promise<CatalogProductCover[]> {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (!ids.length) return [];

  const { data, error } = await supabase
    .from("barang_media")
    .select("barang_id,storage_bucket,storage_path,is_cover,urutan,status")
    .eq("usaha_id", usahaId)
    .in("barang_id", ids)
    .eq("status", "valid")
    .order("is_cover", { ascending: false })
    .order("urutan", { ascending: true });

  if (error) throw error;

  const coverMap = new Map<string, string>();
  for (const row of (data ?? []) as Array<{
    barang_id: string;
    storage_bucket: string;
    storage_path: string;
  }>) {
    if (!coverMap.has(row.barang_id)) {
      coverMap.set(row.barang_id, getCatalogMediaUrl(row.storage_bucket, row.storage_path));
    }
  }

  return ids.map((barangId) => ({
    barang_id: barangId,
    url: coverMap.get(barangId) ?? null,
  }));
}

export async function listCatalogReadyStock(usahaId: string, productIds: string[]): Promise<CatalogStockSummary> {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (!ids.length) return { byProduct: {}, byProductTotal: {}, byVariant: {} };

  const { data, error } = await supabase
    .from("unit_barang")
    .select("barang_id,status,varian_barang_id")
    .eq("usaha_id", usahaId)
    .in("barang_id", ids);

  if (error) throw error;

  const byProduct: Record<string, number> = {};
  const byProductTotal: Record<string, number> = {};
  const byVariant: Record<string, number> = {};

  for (const row of (data ?? []) as Array<{ barang_id: string; status: string; varian_barang_id: string | null }>) {
    byProductTotal[row.barang_id] = (byProductTotal[row.barang_id] ?? 0) + 1;
    if (row.status === "ready") {
      byProduct[row.barang_id] = (byProduct[row.barang_id] ?? 0) + 1;
    }
    if (row.status === "ready" && row.varian_barang_id) {
      byVariant[row.varian_barang_id] = (byVariant[row.varian_barang_id] ?? 0) + 1;
    }
  }

  return { byProduct, byProductTotal, byVariant };
}

export type CatalogCommandOptions = {
  idempotencyKey?: string;
  requestId?: string;
};

export type CatalogCommandResponse = Record<string, unknown>;

export type CreateCatalogCategoryInput = {
  nama: string;
  deskripsi?: string | null;
  status?: "active" | "inactive";
};

export type UpdateCatalogCategoryInput = CreateCatalogCategoryInput & {
  expectedUpdatedAt?: string;
};

export type CreateCatalogProductInput = {
  kategoriBarangId: string;
  nama: string;
  slug: string;
  deskripsi?: string | null;
  ringkasanPublik?: string | null;
  status?: "active" | "inactive";
  isPublic?: boolean;
  metadata?: Record<string, unknown> | null;
  salesConfig?: {
    isRentable: boolean;
    isSellable: boolean;
    hargaJual: number | null;
    inventoryMode: "serialized" | "quantity" | "untracked";
  };
};

export type UpdateCatalogProductInput = CreateCatalogProductInput & {
  expectedUpdatedAt?: string;
};

export type CreateCatalogVariantInput = {
  barangId: string;
  nama: string;
  kodeInternal?: string | null;
  deskripsi?: string | null;
  atributPembeda?: Record<string, unknown> | null;
  status?: "active" | "inactive";
};

export type UpdateCatalogVariantInput = Omit<CreateCatalogVariantInput, "barangId"> & {
  expectedUpdatedAt?: string;
};

export type CreateCatalogPackageInput = {
  nama: string;
  slug: string;
  deskripsi?: string | null;
  hargaDasar?: number | null;
  currencyCode?: string;
  status?: "draft" | "active" | "inactive";
  isPublic?: boolean;
  metadata?: Record<string, unknown> | null;
};

export type UpdateCatalogPackageInput = CreateCatalogPackageInput & {
  expectedUpdatedAt?: string;
};

export type AddCatalogPackageComponentInput = {
  paketSewaId: string;
  barangId?: string | null;
  varianBarangId?: string | null;
  jumlah: number;
  catatan?: string | null;
};

export type CreateCatalogTariffInput = {
  barangId?: string | null;
  varianBarangId?: string | null;
  paketSewaId?: string | null;
  nama: string;
  durasiUnit: string;
  durasiNilai: number;
  nominal: number;
  currencyCode?: string;
  berlakuMulai?: string;
  berlakuSampai?: string | null;
  status?: "active" | "inactive";
  metadata?: Record<string, unknown> | null;
};

export type UpdateCatalogTariffInput = {
  tarifSewaId: string;
  nama: string;
  durasiUnit: string;
  durasiNilai: number;
  nominal: number;
  berlakuMulai: string;
  berlakuSampai?: string | null;
  metadata?: Record<string, unknown> | null;
  expectedUpdatedAt?: string;
};

export type AddCatalogMediaInput = {
  barangId: string;
  storageBucket: string;
  storagePath: string;
  mediaType?: string;
  urutan?: number;
  isCover?: boolean;
};

export type AddCatalogPackageMediaInput = {
  paketSewaId: string;
  storageBucket: string;
  storagePath: string;
  mediaType?: string;
  urutan?: number;
  isCover?: boolean;
};

function catalogCommandError(label: string, error: unknown) {
  if (error instanceof Error) return new Error(`${label}: ${error.message}`);

  const record = error && typeof error === "object" ? error as Record<string, unknown> : null;
  const message = typeof record?.message === "string" ? record.message : null;
  const hint = typeof record?.hint === "string" ? record.hint : null;
  const details = typeof record?.details === "string" ? record.details : null;
  const code = typeof record?.code === "string" ? record.code : null;
  const parts = [message, hint, details, code ? `kode ${code}` : null].filter(Boolean) as string[];

  return new Error(`${label}: ${parts.join(" · ") || "server mengembalikan error yang tidak dapat dibaca."}`);
}

async function executeCatalogCommand<T extends CatalogCommandResponse>(
  usahaId: string,
  commandName: string,
  rpcName: string,
  args: Record<string, unknown>,
  label: string,
  idempotencyKey: string,
): Promise<T> {
  const { data, error } = await supabase.rpc(rpcName, args);
  if (!error && data) return data as T;

  const reconciliation = await supabase.rpc("command_reconcile_catalog_mutation", {
    p_usaha_id: usahaId,
    p_command_name: commandName,
    p_idempotency_key: idempotencyKey,
  });

  if (!reconciliation.error && reconciliation.data?.state === "committed" && reconciliation.data.response) {
    return reconciliation.data.response as T;
  }

  if (!reconciliation.error && reconciliation.data?.state === "unknown") {
    throw new Error(
      `UNKNOWN_OUTCOME: hasil ${label.toLowerCase()} belum dapat dipastikan. Periksa status sebelum mencoba kembali.`,
    );
  }

  if (error) throw catalogCommandError(label, error);
  throw new Error(`${label}: server tidak mengembalikan hasil command.`);
}

function commandKey(prefix: string, options: CatalogCommandOptions) {
  return options.idempotencyKey ?? `${prefix}-${createClientId()}`;
}

export async function createCatalogCategory(
  usahaId: string,
  input: CreateCatalogCategoryInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("create-katalog-category", options);
  return executeCatalogCommand(
    usahaId,
    "create_kategori_barang",
    "command_create_kategori_barang",
    {
      p_usaha_id: usahaId,
      p_nama: input.nama.trim(),
      p_deskripsi: input.deskripsi?.trim() || null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembuatan kategori",
    idempotencyKey,
  );
}
export async function updateCatalogCategory(
  usahaId: string,
  kategoriBarangId: string,
  input: UpdateCatalogCategoryInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("update-katalog-category", options);
  return executeCatalogCommand(
    usahaId,
    "update_kategori_barang",
    "command_update_kategori_barang",
    {
      p_usaha_id: usahaId,
      p_kategori_barang_id: kategoriBarangId,
      p_nama: input.nama.trim(),
      p_deskripsi: input.deskripsi?.trim() || null,
      p_status: input.status ?? "active",
      p_expected_updated_at: input.expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembaruan kategori",
    idempotencyKey,
  );
}

export async function createCatalogProduct(
  usahaId: string,
  input: CreateCatalogProductInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("create-katalog-product", options);
  if (input.salesConfig) {
    return executeCatalogCommand(
      usahaId,
      "create_barang_with_channels",
      "command_create_barang_with_channels",
      {
        p_usaha_id: usahaId,
        p_kategori_barang_id: input.kategoriBarangId,
        p_nama: input.nama.trim(),
        p_slug: input.slug.trim().toLowerCase(),
        p_deskripsi: input.deskripsi?.trim() || null,
        p_ringkasan_publik: input.ringkasanPublik?.trim() || null,
        p_status: input.status ?? "active",
        p_is_public: input.isPublic ?? false,
        p_metadata: input.metadata ?? null,
        p_is_rentable: input.salesConfig.isRentable,
        p_is_sellable: input.salesConfig.isSellable,
        p_harga_jual: input.salesConfig.hargaJual,
        p_inventory_mode: input.salesConfig.inventoryMode,
        p_idempotency_key: idempotencyKey,
        p_request_id: options.requestId ?? createClientId(),
      },
      "Pembuatan barang dan channel",
      idempotencyKey,
    );
  }
  return executeCatalogCommand(
    usahaId,
    "create_barang",
    "command_create_barang",
    {
      p_usaha_id: usahaId,
      p_kategori_barang_id: input.kategoriBarangId,
      p_nama: input.nama.trim(),
      p_slug: input.slug.trim().toLowerCase(),
      p_deskripsi: input.deskripsi?.trim() || null,
      p_ringkasan_publik: input.ringkasanPublik?.trim() || null,
      p_status: input.status ?? "active",
      p_is_public: input.isPublic ?? false,
      p_metadata: input.metadata ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembuatan barang",
    idempotencyKey,
  );
}

export async function updateCatalogProduct(
  usahaId: string,
  barangId: string,
  input: UpdateCatalogProductInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("update-katalog-product", options);
  return executeCatalogCommand(
    usahaId,
    "update_barang",
    "command_update_barang",
    {
      p_usaha_id: usahaId,
      p_barang_id: barangId,
      p_kategori_barang_id: input.kategoriBarangId,
      p_nama: input.nama.trim(),
      p_slug: input.slug.trim().toLowerCase(),
      p_deskripsi: input.deskripsi?.trim() || null,
      p_ringkasan_publik: input.ringkasanPublik?.trim() || null,
      p_metadata: input.metadata ?? null,
      p_expected_updated_at: input.expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembaruan barang",
    idempotencyKey,
  );
}

export async function setCatalogProductVisibility(
  usahaId: string,
  barangId: string,
  isPublic: boolean,
  expectedUpdatedAt?: string,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-katalog-product-visibility", options);
  return executeCatalogCommand(
    usahaId,
    "set_barang_visibility",
    "command_set_barang_visibility",
    {
      p_usaha_id: usahaId,
      p_barang_id: barangId,
      p_is_public: isPublic,
      p_expected_updated_at: expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    isPublic ? "Publikasi barang" : "Menyembunyikan barang",
    idempotencyKey,
  );
}

export async function setCatalogProductStatus(
  usahaId: string,
  barangId: string,
  status: "active" | "inactive",
  expectedUpdatedAt?: string,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-katalog-product-status", options);
  return executeCatalogCommand(
    usahaId,
    "set_barang_status",
    "command_set_barang_status",
    {
      p_usaha_id: usahaId,
      p_barang_id: barangId,
      p_status: status,
      p_expected_updated_at: expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Perubahan status barang",
    idempotencyKey,
  );
}

export async function createCatalogVariant(
  usahaId: string,
  input: CreateCatalogVariantInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("create-katalog-variant", options);
  return executeCatalogCommand(
    usahaId,
    "create_varian_barang",
    "command_create_varian_barang",
    {
      p_usaha_id: usahaId,
      p_barang_id: input.barangId,
      p_nama: input.nama.trim(),
      p_kode_internal: input.kodeInternal?.trim() || null,
      p_deskripsi: input.deskripsi?.trim() || null,
      p_atribut_pembeda: input.atributPembeda ?? null,
      p_status: input.status ?? "active",
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembuatan varian",
    idempotencyKey,
  );
}

export async function updateCatalogVariant(
  usahaId: string,
  varianBarangId: string,
  input: UpdateCatalogVariantInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("update-katalog-variant", options);
  return executeCatalogCommand(
    usahaId,
    "update_varian_barang",
    "command_update_varian_barang",
    {
      p_usaha_id: usahaId,
      p_varian_barang_id: varianBarangId,
      p_nama: input.nama.trim(),
      p_kode_internal: input.kodeInternal?.trim() || null,
      p_deskripsi: input.deskripsi?.trim() || null,
      p_atribut_pembeda: input.atributPembeda ?? null,
      p_expected_updated_at: input.expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembaruan varian",
    idempotencyKey,
  );
}

export async function setCatalogVariantStatus(
  usahaId: string,
  varianBarangId: string,
  status: "active" | "inactive",
  expectedUpdatedAt?: string,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-katalog-variant-status", options);
  return executeCatalogCommand(
    usahaId,
    "set_varian_status",
    "command_set_varian_status",
    {
      p_usaha_id: usahaId,
      p_varian_barang_id: varianBarangId,
      p_status: status,
      p_expected_updated_at: expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Perubahan status varian",
    idempotencyKey,
  );
}

export async function createCatalogPackage(
  usahaId: string,
  input: CreateCatalogPackageInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("create-katalog-package", options);
  return executeCatalogCommand(
    usahaId,
    "create_paket_sewa",
    "command_create_paket_sewa",
    {
      p_usaha_id: usahaId,
      p_nama: input.nama.trim(),
      p_slug: input.slug.trim().toLowerCase(),
      p_deskripsi: input.deskripsi?.trim() || null,
      p_harga_dasar: input.hargaDasar ?? null,
      p_currency_code: (input.currencyCode ?? "IDR").toUpperCase(),
      p_status: input.status ?? "draft",
      p_is_public: input.isPublic ?? false,
      p_metadata: input.metadata ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembuatan paket",
    idempotencyKey,
  );
}

export async function updateCatalogPackage(
  usahaId: string,
  paketSewaId: string,
  input: UpdateCatalogPackageInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("update-katalog-package", options);
  return executeCatalogCommand(
    usahaId,
    "update_paket_sewa",
    "command_update_paket_sewa",
    {
      p_usaha_id: usahaId,
      p_paket_sewa_id: paketSewaId,
      p_nama: input.nama.trim(),
      p_slug: input.slug.trim().toLowerCase(),
      p_deskripsi: input.deskripsi?.trim() || null,
      p_harga_dasar: input.hargaDasar ?? null,
      p_currency_code: (input.currencyCode ?? "IDR").toUpperCase(),
      p_metadata: input.metadata ?? null,
      p_expected_updated_at: input.expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembaruan paket",
    idempotencyKey,
  );
}

export type SetCatalogPackagePromoInput = {
  paketSewaId: string;
  tarifSewaId: string;
  enabled: boolean;
  hargaPromo?: number | null;
  expectedUpdatedAt?: string | null;
};

export async function setCatalogPackagePromo(
  usahaId: string,
  input: SetCatalogPackagePromoInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-paket-promo", options);
  return executeCatalogCommand(
    usahaId,
    "set_paket_promo",
    "command_set_paket_promo",
    {
      p_usaha_id: usahaId,
      p_paket_sewa_id: input.paketSewaId,
      p_tarif_sewa_id: input.tarifSewaId,
      p_enabled: input.enabled,
      p_harga_promo: input.enabled ? input.hargaPromo ?? null : null,
      p_expected_updated_at: input.expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    input.enabled ? "Pengaktifan promo paket" : "Penonaktifan promo paket",
    idempotencyKey,
  );
}

export async function setCatalogPackageState(
  usahaId: string,
  paketSewaId: string,
  status: "draft" | "active" | "inactive",
  isPublic: boolean,
  expectedUpdatedAt?: string,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-katalog-package-state", options);
  return executeCatalogCommand(
    usahaId,
    "set_paket_state",
    "command_set_paket_state",
    {
      p_usaha_id: usahaId,
      p_paket_sewa_id: paketSewaId,
      p_status: status,
      p_is_public: isPublic,
      p_expected_updated_at: expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Perubahan state paket",
    idempotencyKey,
  );
}

export async function addCatalogPackageComponent(
  usahaId: string,
  input: AddCatalogPackageComponentInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("add-katalog-package-component", options);
  return executeCatalogCommand(
    usahaId,
    "add_komponen_paket",
    "command_add_komponen_paket",
    {
      p_usaha_id: usahaId,
      p_paket_sewa_id: input.paketSewaId,
      p_barang_id: input.barangId ?? null,
      p_varian_barang_id: input.varianBarangId ?? null,
      p_jumlah: input.jumlah,
      p_catatan: input.catatan?.trim() || null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Penambahan komponen paket",
    idempotencyKey,
  );
}

export async function removeCatalogPackageComponent(
  usahaId: string,
  komponenPaketId: string,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("remove-katalog-package-component", options);
  return executeCatalogCommand(
    usahaId,
    "remove_komponen_paket",
    "command_remove_komponen_paket",
    {
      p_usaha_id: usahaId,
      p_komponen_paket_id: komponenPaketId,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Penghapusan komponen paket",
    idempotencyKey,
  );
}

export async function createCatalogTariff(
  usahaId: string,
  input: CreateCatalogTariffInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("create-katalog-tariff", options);
  return executeCatalogCommand(
    usahaId,
    "create_tarif_sewa",
    "command_create_tarif_sewa",
    {
      p_usaha_id: usahaId,
      p_barang_id: input.barangId ?? null,
      p_varian_barang_id: input.varianBarangId ?? null,
      p_paket_sewa_id: input.paketSewaId ?? null,
      p_nama: input.nama.trim(),
      p_durasi_unit: input.durasiUnit.trim(),
      p_durasi_nilai: input.durasiNilai,
      p_nominal: input.nominal,
      p_currency_code: (input.currencyCode ?? "IDR").toUpperCase(),
      p_berlaku_mulai: input.berlakuMulai ?? new Date().toISOString(),
      p_berlaku_sampai: input.berlakuSampai ?? null,
      p_status: input.status ?? "active",
      p_metadata: input.metadata ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembuatan tarif",
    idempotencyKey,
  );
}

export async function updateCatalogTariff(
  usahaId: string,
  input: UpdateCatalogTariffInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("update-katalog-tariff", options);
  return executeCatalogCommand(
    usahaId,
    "update_tarif_sewa",
    "command_update_tarif_sewa",
    {
      p_usaha_id: usahaId,
      p_tarif_sewa_id: input.tarifSewaId,
      p_nama: input.nama.trim(),
      p_durasi_unit: input.durasiUnit.trim(),
      p_durasi_nilai: input.durasiNilai,
      p_nominal: input.nominal,
      p_berlaku_mulai: input.berlakuMulai,
      p_berlaku_sampai: input.berlakuSampai ?? null,
      p_metadata: input.metadata ?? null,
      p_expected_updated_at: input.expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembaruan tarif",
    idempotencyKey,
  );
}

export async function setCatalogTariffStatus(
  usahaId: string,
  tarifSewaId: string,
  status: "active" | "inactive",
  expectedUpdatedAt?: string,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-katalog-tariff-status", options);
  return executeCatalogCommand(
    usahaId,
    "set_tarif_status",
    "command_set_tarif_status",
    {
      p_usaha_id: usahaId,
      p_tarif_sewa_id: tarifSewaId,
      p_status: status,
      p_expected_updated_at: expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Perubahan status tarif",
    idempotencyKey,
  );
}

export async function addCatalogMedia(
  usahaId: string,
  input: AddCatalogMediaInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("add-katalog-media", options);
  return executeCatalogCommand(
    usahaId,
    "add_barang_media",
    "command_add_barang_media",
    {
      p_usaha_id: usahaId,
      p_barang_id: input.barangId,
      p_storage_bucket: input.storageBucket,
      p_storage_path: input.storagePath,
      p_media_type: input.mediaType ?? "image",
      p_urutan: input.urutan ?? 1,
      p_is_cover: input.isCover ?? false,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Penambahan media katalog",
    idempotencyKey,
  );
}

export async function removeCatalogMedia(
  usahaId: string,
  barangMediaId: string,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("remove-katalog-media", options);
  return executeCatalogCommand(
    usahaId,
    "remove_barang_media",
    "command_remove_barang_media",
    {
      p_usaha_id: usahaId,
      p_barang_media_id: barangMediaId,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Penghapusan media katalog",
    idempotencyKey,
  );
}

export async function setCatalogMediaCover(
  usahaId: string,
  barangMediaId: string,
  isCover: boolean,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-katalog-media-cover", options);
  return executeCatalogCommand(
    usahaId,
    "set_barang_media_cover",
    "command_set_barang_media_cover",
    {
      p_usaha_id: usahaId,
      p_barang_media_id: barangMediaId,
      p_is_cover: isCover,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Perubahan cover media",
    idempotencyKey,
  );
}

export async function reorderCatalogMedia(
  usahaId: string,
  barangId: string,
  orders: Array<{ barang_media_id: string; urutan: number }>,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("reorder-katalog-media", options);
  return executeCatalogCommand(
    usahaId,
    "reorder_barang_media",
    "command_reorder_barang_media",
    {
      p_usaha_id: usahaId,
      p_barang_id: barangId,
      p_orders: orders,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pengurutan media katalog",
    idempotencyKey,
  );
}

export async function addCatalogPackageMedia(
  usahaId: string,
  input: AddCatalogPackageMediaInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("add-katalog-package-media", options);
  return executeCatalogCommand(
    usahaId,
    "add_paket_media",
    "command_add_paket_media",
    {
      p_usaha_id: usahaId,
      p_paket_sewa_id: input.paketSewaId,
      p_storage_bucket: input.storageBucket,
      p_storage_path: input.storagePath,
      p_media_type: input.mediaType ?? "image",
      p_urutan: input.urutan ?? 1,
      p_is_cover: input.isCover ?? false,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Penambahan media paket",
    idempotencyKey,
  );
}

export async function removeCatalogPackageMedia(
  usahaId: string,
  paketMediaId: string,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("remove-katalog-package-media", options);
  return executeCatalogCommand(
    usahaId,
    "remove_paket_media",
    "command_remove_paket_media",
    {
      p_usaha_id: usahaId,
      p_paket_media_id: paketMediaId,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Penghapusan media paket",
    idempotencyKey,
  );
}

export async function setCatalogPackageMediaCover(
  usahaId: string,
  paketMediaId: string,
  isCover: boolean,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-katalog-package-media-cover", options);
  return executeCatalogCommand(
    usahaId,
    "set_paket_media_cover",
    "command_set_paket_media_cover",
    {
      p_usaha_id: usahaId,
      p_paket_media_id: paketMediaId,
      p_is_cover: isCover,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Perubahan cover media paket",
    idempotencyKey,
  );
}

export async function reorderCatalogPackageMedia(
  usahaId: string,
  paketSewaId: string,
  orders: Array<{ paket_media_id: string; urutan: number }>,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("reorder-katalog-package-media", options);
  return executeCatalogCommand(
    usahaId,
    "reorder_paket_media",
    "command_reorder_paket_media",
    {
      p_usaha_id: usahaId,
      p_paket_sewa_id: paketSewaId,
      p_orders: orders,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pengurutan media paket",
    idempotencyKey,
  );
}

export async function reconcileCatalogMutation(
  usahaId: string,
  commandName: string,
  idempotencyKey: string,
) {
  const { data, error } = await supabase.rpc("command_reconcile_catalog_mutation", {
    p_usaha_id: usahaId,
    p_command_name: commandName,
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw catalogCommandError("Rekonsiliasi katalog", error);
  if (!data) throw new Error("Rekonsiliasi katalog: server tidak mengembalikan hasil.");
  return data as { state: "committed" | "not_found" | "unknown"; response: CatalogCommandResponse | null };
}


export async function listCatalogPackages(
  usahaId: string,
  options: { status?: "active" | "inactive" | "all" } = {},
): Promise<import("./types").CatalogPackage[]> {
  let query = supabase
    .from("paket_sewa")
    .select("paket_sewa_id,usaha_id,nama,slug,deskripsi,harga_dasar,currency_code,status,is_public,metadata,updated_at")
    .eq("usaha_id", usahaId);
  if (options.status && options.status !== "all") query = query.eq("status", options.status);
  const { data, error } = await query.order("nama", { ascending: true });
  if (error) throw error;

  const packages = (data ?? []) as import("./types").CatalogPackage[];
  const packageIds = packages.map((pkg) => pkg.paket_sewa_id);
  if (!packageIds.length) return packages;

  const now = new Date();
  const nowIso = now.toISOString();
  const [tariffResult, mediaResult, promoResult] = await Promise.all([
    supabase
      .from("tarif_sewa")
      .select("tarif_sewa_id,usaha_id,barang_id,varian_barang_id,paket_sewa_id,nama,durasi_unit,durasi_nilai,nominal,currency_code,berlaku_mulai,berlaku_sampai,status,updated_at")
      .eq("usaha_id", usahaId)
      .in("paket_sewa_id", packageIds)
      .eq("status", "active")
      .lte("berlaku_mulai", nowIso)
      .or("berlaku_sampai.is.null,berlaku_sampai.gt." + nowIso)
      .order("berlaku_mulai", { ascending: false }),
    supabase
      .from("paket_media")
      .select("paket_media_id,usaha_id,paket_sewa_id,storage_bucket,storage_path,media_type,urutan,is_cover,status")
      .eq("usaha_id", usahaId)
      .in("paket_sewa_id", packageIds)
      .eq("status", "valid")
      .eq("is_cover", true)
      .order("urutan", { ascending: true }),
    supabase
      .from("promosi_paket_sewa")
      .select("promosi_paket_id,usaha_id,paket_sewa_id,tarif_sewa_id,harga_normal,harga_promo,status,started_at,ended_at,updated_at")
      .eq("usaha_id", usahaId)
      .in("paket_sewa_id", packageIds)
      .eq("status", "active")
      .lte("started_at", nowIso)
      .is("ended_at", null),
  ]);
  if (tariffResult.error) throw tariffResult.error;
  if (mediaResult.error) throw mediaResult.error;
  if (promoResult.error) throw promoResult.error;

  const activeTariffByPackage = new Map<string, CatalogTariff>();
  for (const tariff of (tariffResult.data ?? []) as CatalogTariff[]) {
    if (!tariff.paket_sewa_id || activeTariffByPackage.has(tariff.paket_sewa_id)) continue;
    if (isActiveCatalogTariff(tariff, now)) activeTariffByPackage.set(tariff.paket_sewa_id, tariff);
  }

  const promoByTariff = new Map<string, CatalogPackagePromo>();
  for (const promo of (promoResult.data ?? []) as CatalogPackagePromo[]) {
    if (!promoByTariff.has(promo.tarif_sewa_id)) promoByTariff.set(promo.tarif_sewa_id, promo);
  }

  const coverByPackage = new Map<string, CatalogPackageMedia>();
  for (const media of (mediaResult.data ?? []) as CatalogPackageMedia[]) {
    if (!coverByPackage.has(media.paket_sewa_id)) coverByPackage.set(media.paket_sewa_id, media);
  }

  return packages.map((pkg) => {
    const cover = coverByPackage.get(pkg.paket_sewa_id);
    const activeTariff = activeTariffByPackage.get(pkg.paket_sewa_id) ?? null;
    const activePromo = activeTariff ? promoByTariff.get(activeTariff.tarif_sewa_id) ?? null : null;
    const resolvedPrice = resolvePackagePrice(activeTariff, activePromo);
    return {
      ...pkg,
      active_tariff: activeTariff,
      active_promo: resolvedPrice.promo,
      cover_url: cover ? getCatalogMediaUrl(cover.storage_bucket, cover.storage_path) : null,
    };
  });
}

export async function listCatalogPackageComponents(usahaId: string, paketSewaId: string): Promise<import("./types").CatalogPackageComponent[]> {
  const { data, error } = await supabase
    .from("komponen_paket")
    .select("komponen_paket_id,usaha_id,paket_sewa_id,barang_id,varian_barang_id,jumlah,catatan,updated_at")
    .eq("usaha_id", usahaId)
    .eq("paket_sewa_id", paketSewaId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as import("./types").CatalogPackageComponent[];
}

export async function getCatalogPackageDetails(
  usahaId: string,
  paketSewaId: string,
): Promise<{
  package: import("./types").CatalogPackage;
  components: import("./types").CatalogPackageComponentDetail[];
  tariffs: import("./types").CatalogTariff[];
  media: CatalogPackageMedia[];
}> {
  const [packageResult, componentsResult, tariffsResult, mediaResult, promoResult] = await Promise.all([
    supabase
      .from("paket_sewa")
      .select("paket_sewa_id,usaha_id,nama,slug,deskripsi,harga_dasar,currency_code,status,is_public,metadata,updated_at")
      .eq("usaha_id", usahaId)
      .eq("paket_sewa_id", paketSewaId)
      .maybeSingle(),
    supabase
      .from("komponen_paket")
      .select("komponen_paket_id,usaha_id,paket_sewa_id,barang_id,varian_barang_id,jumlah,catatan,updated_at,barang:barang!komponen_barang_tenant_fk(barang_id,nama,slug),varian:varian_barang!komponen_varian_tenant_fk(varian_barang_id,nama,kode_internal)")
      .eq("usaha_id", usahaId)
      .eq("paket_sewa_id", paketSewaId)
      .order("created_at", { ascending: true }),
    supabase
      .from("tarif_sewa")
      .select("tarif_sewa_id,usaha_id,barang_id,varian_barang_id,paket_sewa_id,nama,durasi_unit,durasi_nilai,nominal,currency_code,berlaku_mulai,berlaku_sampai,status,updated_at")
      .eq("usaha_id", usahaId)
      .eq("paket_sewa_id", paketSewaId)
      .order("berlaku_mulai", { ascending: false }),
    supabase
      .from("paket_media")
      .select("paket_media_id,usaha_id,paket_sewa_id,storage_bucket,storage_path,media_type,urutan,is_cover,status")
      .eq("usaha_id", usahaId)
      .eq("paket_sewa_id", paketSewaId)
      .eq("status", "valid")
      .order("urutan", { ascending: true }),
    supabase
      .from("promosi_paket_sewa")
      .select("promosi_paket_id,usaha_id,paket_sewa_id,tarif_sewa_id,harga_normal,harga_promo,status,started_at,ended_at,updated_at")
      .eq("usaha_id", usahaId)
      .eq("paket_sewa_id", paketSewaId)
      .eq("status", "active")
      .lte("started_at", new Date().toISOString())
      .is("ended_at", null),
  ]);
  if (packageResult.error) throw packageResult.error;
  if (!packageResult.data) throw new Error("Paket sewa tidak ditemukan dalam Usaha aktif.");
  if (componentsResult.error) throw componentsResult.error;
  if (tariffsResult.error) throw tariffsResult.error;
  if (mediaResult.error) throw mediaResult.error;
  if (promoResult.error) throw promoResult.error;

  const tariffs = (tariffsResult.data ?? []) as CatalogTariff[];
  const activeTariff = tariffs.find((tariff) => isActiveCatalogTariff(tariff)) ?? null;
  const promoRows = (promoResult.data ?? []) as CatalogPackagePromo[];
  const activePromo = activeTariff
    ? promoRows.find((promo) => promo.tarif_sewa_id === activeTariff.tarif_sewa_id) ?? null
    : null;
  const activePackagePromo = resolvePackagePrice(activeTariff, activePromo).promo;
  const packageRow = {
    ...(packageResult.data as import("./types").CatalogPackage),
    active_tariff: activeTariff,
    active_promo: activePackagePromo,
  };

  return {
    package: packageRow,
    components: (componentsResult.data ?? []) as unknown as import("./types").CatalogPackageComponentDetail[],
    tariffs,
    media: (mediaResult.data ?? []) as CatalogPackageMedia[],
  };
}

export type CatalogSalesConfigInput = {
  isRentable: boolean;
  isSellable: boolean;
  hargaJual: number | null;
  inventoryMode: "serialized" | "quantity" | "untracked";
  expectedUpdatedAt?: string;
};

export async function setCatalogProductPurchaseCost(
  usahaId: string,
  barangId: string,
  hargaBeli: number,
  expectedUpdatedAt?: string,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-katalog-product-hpp", options);
  return executeCatalogCommand(
    usahaId, "set_barang_hpp", "command_set_barang_hpp",
    { p_usaha_id: usahaId, p_barang_id: barangId, p_harga_beli: hargaBeli,
      p_expected_updated_at: expectedUpdatedAt ?? null, p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId() },
    "Harga pokok produk", idempotencyKey,
  );
}

export async function setCatalogVariantPurchaseCost(
  usahaId: string,
  varianBarangId: string,
  hargaBeli: number,
  expectedUpdatedAt?: string,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-katalog-variant-hpp", options);
  return executeCatalogCommand(
    usahaId, "set_varian_hpp", "command_set_varian_hpp",
    { p_usaha_id: usahaId, p_varian_barang_id: varianBarangId, p_harga_beli: hargaBeli,
      p_expected_updated_at: expectedUpdatedAt ?? null, p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId() },
    "Harga pokok varian", idempotencyKey,
  );
}

export async function setCatalogProductSalesConfig(
  usahaId: string,
  barangId: string,
  input: CatalogSalesConfigInput,
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-katalog-sales-config", options);
  return executeCatalogCommand(
    usahaId,
    "set_barang_sales_config",
    "command_set_barang_sales_config",
    {
      p_usaha_id: usahaId,
      p_barang_id: barangId,
      p_is_rentable: input.isRentable,
      p_is_sellable: input.isSellable,
      p_harga_jual: input.hargaJual,
      p_inventory_mode: input.inventoryMode,
      p_expected_updated_at: input.expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Konfigurasi channel penjualan produk",
    idempotencyKey,
  );
}

export async function setCatalogVariantSalesConfig(
  usahaId: string,
  varianBarangId: string,
  input: {
    isRentable: boolean | null;
    isSellable: boolean | null;
    hargaJual: number | null;
    inventoryMode: "serialized" | "quantity" | "untracked" | null;
    expectedUpdatedAt?: string;
  },
  options: CatalogCommandOptions = {},
) {
  const idempotencyKey = commandKey("set-katalog-variant-sales-config", options);
  return executeCatalogCommand(
    usahaId,
    "set_varian_sales_config",
    "command_set_varian_sales_config",
    {
      p_usaha_id: usahaId,
      p_varian_barang_id: varianBarangId,
      p_is_rentable: input.isRentable,
      p_is_sellable: input.isSellable,
      p_harga_jual: input.hargaJual,
      p_inventory_mode: input.inventoryMode,
      p_expected_updated_at: input.expectedUpdatedAt ?? null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Konfigurasi channel penjualan varian",
    idempotencyKey,
  );
}
