import { createClientId } from "@/lib/client-id";
import { supabase } from "@/app/providers/supabase/client";
import type {
  ProcurementCapabilities,
  ProcurementTenantContext,
  ProcurementReconciliation,
  PurchaseMutationResult,
  PurchaseFinanceMutationResult,
  PurchaseCatalogOption,
  PurchaseVariantOption,
  SupplierOption,
  PurchaseDetail,
  PurchaseListFilters,
  PurchaseListItem,
  PurchaseLineItem,
  PurchaseReceivingSummary,
  SupplierDetail,
  SupplierListItem,
  CreateSupplierInput,
  UpdateSupplierInput,
  CreatePurchaseDraftInput,
  UpdatePurchaseDraftInput,
  ProcurementCommandOptions,
} from "./types";
import { sanitizeProcurementSearch } from "./utils";

type MembershipRow = { usaha_id: string; status: string; revoked_at: string | null };
type CountRow = { pemasok_id: string | null; tanggal_pembelian: string };
type PurchaseProgressLine = {
  detail_pembelian_id: string;
  pembelian_id: string;
  jumlah: string | number;
};

type PurchaseReceivingProgressRow = {
  pembelian_id: string;
  detail_pembelian_id: string;
  inventory_mode: "serialized" | "quantity" | "untracked";
  quantity_received: string | number;
};
type PurchaseUnitSourceRow = { sumber_pembelian_detail_id: string | null };
type PurchaseInventoryProgress = { registeredUnits: number; pendingUnits: number; quantityReviewCount: number };
type PurchaseLineInventoryProgress = { registered: number; remaining: number; needsReview: boolean };
type PurchaseHeaderRow = {
  pembelian_id: string;
  usaha_id: string;
  pemasok_id: string | null;
  nomor_pembelian: string;
  tanggal_pembelian: string;
  status: string;
  total_amount: string | number;
  currency_code: string;
  catatan: string | null;
  created_at: string;
  updated_at: string;
};

const SUPPLIER_SELECT =
  "pemasok_id,usaha_id,nama,nomor_telepon,email,alamat,status,catatan,created_at,updated_at";

const PURCHASE_SELECT =
  "pembelian_id,usaha_id,pemasok_id,nomor_pembelian,tanggal_pembelian,status,total_amount,currency_code,catatan,created_at,updated_at";

const PURCHASE_LINE_SELECT =
  "detail_pembelian_id,usaha_id,pembelian_id,barang_id,varian_barang_id,deskripsi,jumlah,unit_price,subtotal,created_at,updated_at";

export async function getPurchaseNumberPreview(usahaId: string, tanggalPembelian: string): Promise<string> {
  if (!usahaId.trim()) throw new Error("Usaha wajib ditentukan.");
  if (!tanggalPembelian.trim()) throw new Error("Tanggal pembelian wajib diisi.");
  const { data, error } = await supabase.rpc("purchase_number_preview", {
    p_usaha_id: usahaId,
    p_tanggal_pembelian: tanggalPembelian,
  });
  if (error) throw error;
  if (typeof data !== "string" || !data.trim()) {
    throw new Error("Nomor pembelian otomatis belum dapat disiapkan.");
  }
  return data;
}

export async function getPemasokContext(): Promise<ProcurementTenantContext> {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!userData.user) throw new Error("Sesi admin tidak ditemukan.");

  const { data: admin, error: adminError } = await supabase
    .from("akun_admin")
    .select("akun_admin_id")
    .eq("auth_user_id", userData.user.id)
    .eq("status", "active")
    .maybeSingle();
  if (adminError) throw adminError;
  if (!admin) throw new Error("Akun admin aktif tidak ditemukan.");

  const { data: memberships, error: membershipError } = await supabase
    .from("keanggotaan_usaha")
    .select("usaha_id,status,revoked_at")
    .eq("akun_admin_id", admin.akun_admin_id)
    .eq("status", "active")
    .is("revoked_at", null);
  if (membershipError) throw membershipError;

  const rows = (memberships ?? []) as MembershipRow[];
  if (rows.length === 0) throw new Error("Akun admin belum memiliki Usaha aktif.");
  if (rows.length > 1) {
    throw new Error("Konteks Usaha belum ditentukan karena ada lebih dari satu keanggotaan aktif.");
  }

  const { data: usaha, error: usahaError } = await supabase
    .from("usaha")
    .select("usaha_id,nama,status")
    .eq("usaha_id", rows[0].usaha_id)
    .eq("status", "active")
    .maybeSingle();
  if (usahaError) throw usahaError;
  if (!usaha) throw new Error("Usaha aktif tidak ditemukan.");

  return {
    akunAdminId: admin.akun_admin_id as string,
    usahaId: usaha.usaha_id as string,
    usahaNama: usaha.nama as string,
  };
}

async function getPurchaseCountsForSuppliers(usahaId: string, supplierIds: string[]) {
  if (supplierIds.length === 0) return new Map<string, { count: number; lastPurchaseAt: string | null }>();

  const { data, error } = await supabase
    .from("pembelian")
    .select("pemasok_id,tanggal_pembelian")
    .eq("usaha_id", usahaId)
    .in("pemasok_id", supplierIds)
    .order("tanggal_pembelian", { ascending: false });

  if (error) throw error;

  const result = new Map<string, { count: number; lastPurchaseAt: string | null }>();
  for (const row of (data ?? []) as CountRow[]) {
    if (!row.pemasok_id) continue;
    const current = result.get(row.pemasok_id) ?? { count: 0, lastPurchaseAt: null };
    current.count += 1;
    if (!current.lastPurchaseAt) {
      current.lastPurchaseAt = row.tanggal_pembelian;
    }
    result.set(row.pemasok_id, current);
  }
  return result;
}

export async function listSuppliers(
  usahaId: string,
  search: string,
  page = 1,
  pageSize = 20,
  status: "all" | "active" | "inactive" = "all",
) {
  const start = Math.max(0, page - 1) * pageSize;
  const end = start + pageSize - 1;
  let query = supabase
    .from("pemasok")
    .select(SUPPLIER_SELECT, { count: "exact" })
    .eq("usaha_id", usahaId);

  if (status !== "all") query = query.eq("status", status);
  query = query.order("nama", { ascending: true }).range(start, end);

  const term = sanitizeProcurementSearch(search);
  if (term) {
    const pattern = "*" + term + "*";
    query = query.or(
      "nama.ilike." + pattern + ",nomor_telepon.ilike." + pattern + ",email.ilike." + pattern,
    );
  }

  const { data, error, count } = await query;
  if (error) throw error;

  const suppliers = (data ?? []) as SupplierDetail[];
  const counts = await getPurchaseCountsForSuppliers(
    usahaId,
    suppliers.map((supplier) => supplier.pemasok_id),
  );

  const items: SupplierListItem[] = suppliers.map((supplier) => {
    const stats = counts.get(supplier.pemasok_id) ?? { count: 0, lastPurchaseAt: null };
    return { ...supplier, purchase_count: stats.count, last_purchase_at: stats.lastPurchaseAt };
  });

  return { suppliers: items, total: count ?? 0 };
}

export async function getSupplier(usahaId: string, pemasokId: string) {
  const { data, error } = await supabase
    .from("pemasok")
    .select(SUPPLIER_SELECT)
    .eq("usaha_id", usahaId)
    .eq("pemasok_id", pemasokId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Pemasok tidak ditemukan dalam Usaha aktif.");
  return data as SupplierDetail;
}

export async function listSupplierPurchases(usahaId: string, pemasokId: string) {
  const { data, error } = await supabase
    .from("pembelian")
    .select(PURCHASE_SELECT)
    .eq("usaha_id", usahaId)
    .eq("pemasok_id", pemasokId)
    .order("tanggal_pembelian", { ascending: false })
    .limit(50);
  if (error) throw error;

  const purchases = (data ?? []) as PurchaseHeaderRow[];
  const purchaseIds = purchases.map((purchase) => purchase.pembelian_id);
  const lineCounts = await getLineCounts(usahaId, purchaseIds);

  return purchases.map(
    (purchase): PurchaseListItem => ({
      ...purchase,
      pemasok_nama: null,
      line_count: lineCounts.get(purchase.pembelian_id) ?? 0,
    }),
  );
}

async function resolveSupplierNames(usahaId: string, supplierIds: Array<string | null>) {
  const ids = Array.from(new Set(supplierIds.filter((id): id is string => Boolean(id))));
  if (ids.length === 0) return new Map<string, string>();

  const { data, error } = await supabase
    .from("pemasok")
    .select("pemasok_id,nama")
    .eq("usaha_id", usahaId)
    .in("pemasok_id", ids);
  if (error) throw error;
  return new Map((data ?? []).map((row) => [row.pemasok_id as string, row.nama as string]));
}

async function getLineCounts(usahaId: string, purchaseIds: string[]) {
  if (purchaseIds.length === 0) return new Map<string, number>();

  const { data, error } = await supabase
    .from("detail_pembelian")
    .select("pembelian_id")
    .eq("usaha_id", usahaId)
    .in("pembelian_id", purchaseIds);
  if (error) throw error;

  const counts = new Map<string, number>();
  for (const row of (data ?? []) as Array<{ pembelian_id: string }>) {
    counts.set(row.pembelian_id, (counts.get(row.pembelian_id) ?? 0) + 1);
  }
  return counts;
}

async function findSupplierIdsBySearch(usahaId: string, search: string) {
  const term = sanitizeProcurementSearch(search);
  if (!term) return [] as string[];
  const pattern = "*" + term + "*";
  const { data, error } = await supabase
    .from("pemasok")
    .select("pemasok_id")
    .eq("usaha_id", usahaId)
    .or("nama.ilike." + pattern + ",nomor_telepon.ilike." + pattern + ",email.ilike." + pattern)
    .limit(100);
  if (error) throw error;
  return (data ?? []).map((row) => row.pemasok_id as string);
}

async function getPurchaseLineInventoryProgress(
  usahaId: string,
  purchaseIds: string[],
): Promise<{
  byPurchase: Map<string, PurchaseInventoryProgress>;
  byLine: Map<string, PurchaseLineInventoryProgress>;
}> {
  const byPurchase = new Map<string, PurchaseInventoryProgress>();
  const byLine = new Map<string, PurchaseLineInventoryProgress>();
  if (!purchaseIds.length) return { byPurchase, byLine };

  const [{ data: lineRows, error: lineError }, { data: purchaseRows, error: purchaseError }, receivingResult] =
    await Promise.all([
      supabase
        .from("detail_pembelian")
        .select("detail_pembelian_id,pembelian_id,jumlah")
        .eq("usaha_id", usahaId)
        .in("pembelian_id", purchaseIds),
      supabase
        .from("pembelian")
        .select("pembelian_id,status")
        .eq("usaha_id", usahaId)
        .in("pembelian_id", purchaseIds),
      supabase.rpc("get_purchase_receiving_progress", {
        p_usaha_id: usahaId,
        p_pembelian_ids: purchaseIds,
      }),
    ]);
  if (lineError) throw lineError;
  if (purchaseError) throw purchaseError;
  if (receivingResult.error) throw receivingResult.error;

  const lines = (lineRows ?? []) as PurchaseProgressLine[];
  const purchaseStatus = new Map((purchaseRows ?? []).map((row) => [row.pembelian_id as string, row.status as string]));
  const receivingByLine = new Map(
    ((receivingResult.data ?? []) as PurchaseReceivingProgressRow[]).map((row) => [row.detail_pembelian_id, row]),
  );
  const lineIds = lines.map((line) => line.detail_pembelian_id);
  const registeredByLine = new Map<string, number>();
  if (lineIds.length) {
    const { data: unitRows, error: unitError } = await supabase
      .from("unit_barang")
      .select("sumber_pembelian_detail_id")
      .eq("usaha_id", usahaId)
      .in("sumber_pembelian_detail_id", lineIds);
    if (unitError) throw unitError;
    for (const unit of (unitRows ?? []) as PurchaseUnitSourceRow[]) {
      if (!unit.sumber_pembelian_detail_id) continue;
      registeredByLine.set(
        unit.sumber_pembelian_detail_id,
        (registeredByLine.get(unit.sumber_pembelian_detail_id) ?? 0) + 1,
      );
    }
  }

  for (const line of lines) {
    const rawQuantity = Number(line.jumlah);
    const quantity = Number.isFinite(rawQuantity) && rawQuantity > 0 ? rawQuantity : 0;
    const receipt = receivingByLine.get(line.detail_pembelian_id) ?? null;
    const mode = receipt?.inventory_mode ?? null;
    const received = Math.max(0, Number(receipt?.quantity_received ?? 0));
    const registered = registeredByLine.get(line.detail_pembelian_id) ?? 0;
    const legacyCompleted = mode === null && purchaseStatus.get(line.pembelian_id) === "completed";
    const needsReview = mode !== null
      ? (mode !== "untracked" && !Number.isInteger(received))
      : legacyCompleted && (!Number.isInteger(quantity) || registered > Math.floor(quantity));
    const remaining = mode === "serialized"
      ? Math.max(0, Math.floor(received) - registered)
      : mode === null && legacyCompleted
        ? Math.max(0, Math.floor(quantity) - registered)
        : 0;

    byLine.set(line.detail_pembelian_id, { registered, remaining, needsReview });
    const current = byPurchase.get(line.pembelian_id) ?? {
      registeredUnits: 0,
      pendingUnits: 0,
      quantityReviewCount: 0,
    };
    current.registeredUnits += registered;
    current.pendingUnits += remaining;
    if (needsReview) current.quantityReviewCount += 1;
    byPurchase.set(line.pembelian_id, current);
  }

  for (const purchaseId of purchaseIds) {
    if (!byPurchase.has(purchaseId)) {
      byPurchase.set(purchaseId, { registeredUnits: 0, pendingUnits: 0, quantityReviewCount: 0 });
    }
  }

  return { byPurchase, byLine };
}


export type PurchaseOverview = {
  total: number;
  draft: number;
  completed: number;
  pendingUnits: number;
};

/** Read-only procurement KPIs. Pending units use the same receiving reconciliation as purchase detail. */
export async function getPurchaseOverview(usahaId: string): Promise<PurchaseOverview> {
  const [totalResult, draftResult, completedResult] = await Promise.all([
    supabase.from("pembelian").select("pembelian_id", { count: "exact", head: true }).eq("usaha_id", usahaId),
    supabase.from("pembelian").select("pembelian_id", { count: "exact", head: true }).eq("usaha_id", usahaId).eq("status", "draft"),
    supabase.from("pembelian").select("pembelian_id", { count: "exact", head: true }).eq("usaha_id", usahaId).eq("status", "completed"),
  ]);
  if (totalResult.error) throw totalResult.error;
  if (draftResult.error) throw draftResult.error;
  if (completedResult.error) throw completedResult.error;

  const completedPurchaseIds: string[] = [];
  const pageSize = 500;
  let offset = 0;
  while (true) {
    const { data, error } = await supabase
      .from("pembelian")
      .select("pembelian_id")
      .eq("usaha_id", usahaId)
      .eq("status", "completed")
      .order("pembelian_id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;

    const rows = data ?? [];
    completedPurchaseIds.push(...rows.map((row) => row.pembelian_id as string));
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  const progress = await getPurchaseLineInventoryProgress(usahaId, completedPurchaseIds);
  const pendingUnits = Array.from(progress.byPurchase.values()).reduce(
    (sum, purchase) => sum + purchase.pendingUnits,
    0,
  );

  return {
    total: totalResult.count ?? 0,
    draft: draftResult.count ?? 0,
    completed: completedResult.count ?? 0,
    pendingUnits,
  };
}

export async function listPurchases(
  usahaId: string,
  filters: PurchaseListFilters,
) {
  const start = Math.max(0, filters.page - 1) * filters.pageSize;
  const end = start + filters.pageSize - 1;
  let query = supabase
    .from("pembelian")
    .select(PURCHASE_SELECT, { count: "exact" })
    .eq("usaha_id", usahaId);

  if (filters.status !== "all") query = query.eq("status", filters.status);

  const term = sanitizeProcurementSearch(filters.search);
  if (term) {
    const supplierIds = await findSupplierIdsBySearch(usahaId, term);
    const pattern = "*" + term + "*";
    const clauses = ["nomor_pembelian.ilike." + pattern];
    if (supplierIds.length) clauses.push("pemasok_id.in.(" + supplierIds.join(",") + ")");
    query = query.or(clauses.join(","));
  }

  query = query
    .order("tanggal_pembelian", { ascending: false })
    .order("nomor_pembelian", { ascending: false })
    .range(start, end);

  const { data, error, count } = await query;
  if (error) throw error;

  const purchases = (data ?? []) as PurchaseHeaderRow[];
  const [supplierNames, lineCounts, inventoryProgress] = await Promise.all([
    resolveSupplierNames(usahaId, purchases.map((purchase) => purchase.pemasok_id)),
    getLineCounts(usahaId, purchases.map((purchase) => purchase.pembelian_id)),
    getPurchaseLineInventoryProgress(usahaId, purchases.map((purchase) => purchase.pembelian_id)),
  ]);

  return {
    purchases: purchases.map(
      (purchase): PurchaseListItem => ({
        ...purchase,
        pemasok_nama: purchase.pemasok_id ? supplierNames.get(purchase.pemasok_id) ?? null : null,
        line_count: lineCounts.get(purchase.pembelian_id) ?? 0,
        inventory_registered_units: inventoryProgress.byPurchase.get(purchase.pembelian_id)?.registeredUnits ?? 0,
        inventory_pending_units: inventoryProgress.byPurchase.get(purchase.pembelian_id)?.pendingUnits ?? 0,
        inventory_quantity_review_count: inventoryProgress.byPurchase.get(purchase.pembelian_id)?.quantityReviewCount ?? 0,
      }),
    ),
    total: count ?? 0,
  };
}

export async function getPurchase(usahaId: string, pembelianId: string): Promise<PurchaseDetail> {
  const { data, error } = await supabase
    .from("pembelian")
    .select(PURCHASE_SELECT)
    .eq("usaha_id", usahaId)
    .eq("pembelian_id", pembelianId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Pembelian tidak ditemukan dalam Usaha aktif.");

  const purchase = data as PurchaseHeaderRow;
  const [
    { data: lineData, error: lineError },
    supplierNames,
    lineCounts,
    receivingResult,
  ] = await Promise.all([
    supabase
      .from("detail_pembelian")
      .select(PURCHASE_LINE_SELECT)
      .eq("usaha_id", usahaId)
      .eq("pembelian_id", pembelianId)
      .order("created_at", { ascending: true }),
    resolveSupplierNames(usahaId, [purchase.pemasok_id]),
    getLineCounts(usahaId, [purchase.pembelian_id]),
    supabase.rpc("get_purchase_receiving_summary", {
      p_usaha_id: usahaId,
      p_pembelian_id: pembelianId,
    }),
  ]);

  if (lineError) throw lineError;
  if (receivingResult.error) throw receivingResult.error;
  const receiving = (receivingResult.data ?? { state: "not_received" }) as PurchaseReceivingSummary;

  const receiptLinesByPurchaseLine = new Map(
    (receiving.details ?? []).map((detail) => [detail.detail_pembelian_id, detail]),
  );
  const lines = ((lineData ?? []) as Array<PurchaseLineItem>).map((line) => {
    const received = receiptLinesByPurchaseLine.get(line.detail_pembelian_id);
    return {
      ...line,
      inventory_mode_snapshot: received?.inventory_mode ?? null,
      received_quantity: received?.quantity_received ?? 0,
    };
  });
  const catalogIds = Array.from(
    new Set(lines.map((line) => line.barang_id).filter((id): id is string => Boolean(id))),
  );
  const variantIds = Array.from(
    new Set(lines.map((line) => line.varian_barang_id).filter((id): id is string => Boolean(id))),
  );

  const inventoryProgress = await getPurchaseLineInventoryProgress(
    usahaId,
    [purchase.pembelian_id],
  );

  const [catalogResult, variantResult] = await Promise.all([
    catalogIds.length
      ? supabase.from("barang").select("barang_id,nama").eq("usaha_id", usahaId).in("barang_id", catalogIds)
      : Promise.resolve({ data: [], error: null }),
    variantIds.length
      ? supabase.from("varian_barang").select("varian_barang_id,barang_id,nama").eq("usaha_id", usahaId).in("varian_barang_id", variantIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (catalogResult.error) throw catalogResult.error;
  if (variantResult.error) throw variantResult.error;

  const catalogNames = new Map((catalogResult.data ?? []).map((row) => [row.barang_id as string, row.nama as string]));
  const variantNames = new Map((variantResult.data ?? []).map((row) => [row.varian_barang_id as string, row.nama as string]));
  const variantProductIds = new Map(
    (variantResult.data ?? []).map((row) => [row.varian_barang_id as string, row.barang_id as string]),
  );

  return {
    ...purchase,
    receiving,
    pemasok_nama: purchase.pemasok_id ? supplierNames.get(purchase.pemasok_id) ?? null : null,
    line_count: lineCounts.get(purchase.pembelian_id) ?? 0,
    lines: lines.map((line) => ({
      ...line,
      // For variant-targeted purchase lines, resolve the parent product for
      // editing/presentation. The command adapter will omit it on mutation.
      barang_id:
        line.barang_id ??
        (line.varian_barang_id ? variantProductIds.get(line.varian_barang_id) ?? null : null),
      barang_nama:
        line.barang_id
          ? catalogNames.get(line.barang_id) ?? null
          : line.varian_barang_id
            ? catalogNames.get(variantProductIds.get(line.varian_barang_id) ?? "") ?? null
            : null,
      varian_nama: line.varian_barang_id ? variantNames.get(line.varian_barang_id) ?? null : null,
      registered_unit_count: inventoryProgress.byLine.get(line.detail_pembelian_id)?.registered ?? 0,
      remaining_unit_count: inventoryProgress.byLine.get(line.detail_pembelian_id)?.remaining ?? 0,
      quantity_needs_review: inventoryProgress.byLine.get(line.detail_pembelian_id)?.needsReview ?? false,
    })),
  };
}

export function getProcurementCapabilities(): ProcurementCapabilities {
  return {
    read: true,
    mutation: true,
    reason:
      "Pemasok dan Pembelian memiliki trusted command boundary dengan tenant authorization, idempotency, stale-write protection, audit, dan reconciliation.",
  };
}


type ProcurementCommandResponse = Record<string, unknown>;

function procurementCommandKey(prefix: string, options: ProcurementCommandOptions) {
  return options.idempotencyKey ?? `${prefix}-${createClientId()}`;
}

async function executeProcurementCommand<T extends ProcurementCommandResponse>(
  usahaId: string,
  commandName: string,
  rpcName: string,
  args: Record<string, unknown>,
  label: string,
  idempotencyKey: string,
): Promise<T> {
  const { data, error } = await supabase.rpc(rpcName, args);
  if (!error && data) return data as T;

  const reconciliation = await supabase.rpc("command_reconcile_procurement_mutation", {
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

  if (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${label}: ${message}`);
  }

  throw new Error(`${label}: server tidak mengembalikan hasil command.`);
}

function normalizePurchaseLines(input: CreatePurchaseDraftInput["lines"]) {
  return (input ?? []).map((line) => {
    const variantId = line.varianBarangId?.trim() || null;

    return {
      // The purchase line has exactly one canonical target.
      // A selected variant is itself the target; its parent product is
      // presentation/context only and must not be sent alongside it.
      barang_id: variantId ? null : line.barangId?.trim() || null,
      varian_barang_id: variantId,
      deskripsi: line.deskripsi?.trim() || null,
      jumlah: line.jumlah,
      unit_price: line.unitPrice,
    };
  });
}

export async function createSupplier(
  usahaId: string,
  input: CreateSupplierInput,
  options: ProcurementCommandOptions = {},
) {
  const idempotencyKey = procurementCommandKey("create-pemasok", options);
  return executeProcurementCommand<SupplierDetail>(
    usahaId,
    "create_supplier",
    "command_create_supplier",
    {
      p_usaha_id: usahaId,
      p_nama: input.nama.trim(),
      p_nomor_telepon: input.nomorTelepon?.trim() || null,
      p_email: input.email?.trim() || null,
      p_alamat: input.alamat?.trim() || null,
      p_catatan: input.catatan?.trim() || null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembuatan pemasok",
    idempotencyKey,
  );
}

export async function updateSupplier(
  usahaId: string,
  pemasokId: string,
  input: UpdateSupplierInput,
  options: ProcurementCommandOptions = {},
) {
  const idempotencyKey = procurementCommandKey("update-pemasok", options);
  return executeProcurementCommand<SupplierDetail>(
    usahaId,
    "update_supplier",
    "command_update_supplier",
    {
      p_usaha_id: usahaId,
      p_pemasok_id: pemasokId,
      p_nama: input.nama.trim(),
      p_nomor_telepon: input.nomorTelepon?.trim() || null,
      p_email: input.email?.trim() || null,
      p_alamat: input.alamat?.trim() || null,
      p_catatan: input.catatan?.trim() || null,
      p_expected_updated_at: input.expectedUpdatedAt,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembaruan pemasok",
    idempotencyKey,
  );
}

export async function setSupplierStatus(
  usahaId: string,
  pemasokId: string,
  status: "active" | "inactive",
  expectedUpdatedAt: string,
  options: ProcurementCommandOptions = {},
) {
  const idempotencyKey = procurementCommandKey("set-pemasok-status", options);
  return executeProcurementCommand<{ pemasok_id: string; usaha_id: string; status: string; updated_at: string }>(
    usahaId,
    "set_supplier_status",
    "command_set_supplier_status",
    {
      p_usaha_id: usahaId,
      p_pemasok_id: pemasokId,
      p_status: status,
      p_expected_updated_at: expectedUpdatedAt,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Perubahan status pemasok",
    idempotencyKey,
  );
}

export async function createPurchaseDraft(
  usahaId: string,
  input: CreatePurchaseDraftInput,
  options: ProcurementCommandOptions = {},
) {
  const idempotencyKey = procurementCommandKey("create-pembelian-draft", options);
  return executeProcurementCommand<PurchaseMutationResult>(
    usahaId,
    "create_purchase",
    "command_create_purchase",
    {
      p_usaha_id: usahaId,
      p_pemasok_id: input.pemasokId ?? null,
      p_nomor_pembelian: input.nomorPembelian.trim(),
      p_tanggal_pembelian: input.tanggalPembelian,
      p_lines: normalizePurchaseLines(input.lines),
      p_catatan: input.catatan?.trim() || null,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembuatan draft pembelian",
    idempotencyKey,
  );
}

export async function createPurchaseWithFinanceCashout(
  usahaId: string,
  input: CreatePurchaseDraftInput,
  allocations: Array<{ akunKeuanganId: string; amount: number }>,
  options: ProcurementCommandOptions = {},
): Promise<PurchaseFinanceMutationResult> {
  if (!usahaId.trim()) throw new Error("Usaha wajib ditentukan.");
  if (!input.tanggalPembelian.trim()) throw new Error("Tanggal pembelian wajib diisi.");
  if (!Array.isArray(allocations) || allocations.length === 0) {
    throw new Error("Pilih akun uang untuk menyelesaikan pembayaran pembelian.");
  }
  const idempotencyKey = procurementCommandKey("create-purchase-with-finance-cashout", options);
  return executeProcurementCommand<PurchaseFinanceMutationResult>(
    usahaId,
    "create_purchase_with_finance_cashout",
    "command_create_purchase_with_finance_cashout",
    {
      p_usaha_id: usahaId,
      p_pemasok_id: input.pemasokId ?? null,
      p_nomor_pembelian: input.nomorPembelian.trim(),
      p_tanggal_pembelian: input.tanggalPembelian,
      p_lines: normalizePurchaseLines(input.lines),
      p_catatan: input.catatan?.trim() || null,
      p_allocations: allocations.map((allocation) => ({
        akun_keuangan_id: allocation.akunKeuanganId,
        amount: allocation.amount,
      })),
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembuatan dan pembayaran pembelian",
    idempotencyKey,
  );
}

export async function updatePurchaseDraft(
  usahaId: string,
  pembelianId: string,
  input: UpdatePurchaseDraftInput,
  options: ProcurementCommandOptions = {},
) {
  const idempotencyKey = procurementCommandKey("update-pembelian-draft", options);
  return executeProcurementCommand<PurchaseMutationResult>(
    usahaId,
    "update_purchase_draft",
    "command_update_purchase_draft",
    {
      p_usaha_id: usahaId,
      p_pembelian_id: pembelianId,
      p_pemasok_id: input.pemasokId ?? null,
      p_nomor_pembelian: input.nomorPembelian.trim(),
      p_tanggal_pembelian: input.tanggalPembelian,
      p_lines: normalizePurchaseLines(input.lines),
      p_catatan: input.catatan?.trim() || null,
      p_expected_updated_at: input.expectedUpdatedAt,
      p_idempotency_key: idempotencyKey,
      p_request_id: options.requestId ?? createClientId(),
    },
    "Pembaruan draft pembelian",
    idempotencyKey,
  );
}


export async function listActiveSuppliers(usahaId: string, search = ""): Promise<SupplierOption[]> {
  let query = supabase
    .from("pemasok")
    .select("pemasok_id,nama,status")
    .eq("usaha_id", usahaId)
    .eq("status", "active")
    .order("nama", { ascending: true })
    .limit(100);

  const term = sanitizeProcurementSearch(search);
  if (term) {
    query = query.ilike("nama", "*" + term + "*");
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as SupplierOption[];
}

export async function listPurchaseCatalogOptions(
  usahaId: string,
): Promise<PurchaseCatalogOption[]> {
  const { data, error } = await supabase
    .from("barang")
    .select("barang_id,nama,status")
    .eq("usaha_id", usahaId)
    .eq("status", "active")
    .order("nama", { ascending: true })
    .limit(500);

  if (error) throw error;
  return (data ?? []) as PurchaseCatalogOption[];
}

export async function listPurchaseVariantOptions(
  usahaId: string,
): Promise<PurchaseVariantOption[]> {
  const { data, error } = await supabase
    .from("varian_barang")
    .select("varian_barang_id,barang_id,nama,status")
    .eq("usaha_id", usahaId)
    .eq("status", "active")
    .order("nama", { ascending: true })
    .limit(1000);

  if (error) throw error;
  return (data ?? []) as PurchaseVariantOption[];
}

export async function getSupplierForEdit(usahaId: string, pemasokId: string) {
  return getSupplier(usahaId, pemasokId);
}

export async function getPurchaseForEdit(usahaId: string, pembelianId: string) {
  return getPurchase(usahaId, pembelianId);
}


export async function reconcileProcurementMutation(
  usahaId: string,
  commandName:
    | "create_supplier"
    | "update_supplier"
    | "set_supplier_status"
    | "create_purchase"
    | "create_purchase_with_finance_cashout"
    | "update_purchase_draft",
  idempotencyKey: string,
): Promise<ProcurementReconciliation> {
  const { data, error } = await supabase.rpc("command_reconcile_procurement_mutation", {
    p_usaha_id: usahaId,
    p_command_name: commandName,
    p_idempotency_key: idempotencyKey,
  });

  if (error) throw error;
  return data as ProcurementReconciliation;
}
