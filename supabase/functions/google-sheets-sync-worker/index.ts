import { createClient } from "@supabase/supabase-js";
import { importPKCS8, SignJWT } from "jose";

type Json = Record<string, unknown>;
type QueueItem = {
  delivery_id: number;
  usaha_id: string;
  dataset: string;
  source_table: string;
  source_id: string;
  operation: "upsert" | "delete";
  source_version: string;
  attempt_count: number;
};
type ProjectedRow = { values: Array<string | number | boolean> };
type QueryResult = { data: Json[] | null; error: { message: string } | null };
type QueryBuilder = {
  select(columns: string): QueryBuilder;
  eq(column: string, value: unknown): QueryBuilder;
  in(column: string, values: string[]): Promise<QueryResult>;
};
type WorkerClient = {
  from(table: string): QueryBuilder;
  rpc(
    functionName: string,
    args?: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { message: string } | null }>;
};

const DATASET_WIDTH: Record<string, number> = {
  RENTALS: 19,
  RENTAL_DETAILS: 16,
  PAYMENTS: 13,
  RETAIL_PAYMENTS: 12,
  FINANCE_LEDGER: 11,
  FINANCE_ACCOUNTS: 13,
  FINANCE_ACCOUNT_MOVEMENTS: 15,
  INVENTORY_UNITS: 16,
  STOCK_SNAPSHOT: 9,
  STOCK_MOVEMENTS: 10,
  SMART_BOOKINGS: 20,
};
const GOOGLE_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
let tokenCache: { token: string; expiresAt: number } | null = null;

function json(body: Json, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

function safeMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : "unknown_error";
  return raw
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(
      /-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----/g,
      "[redacted]",
    )
    .replace(
      /(private_key|client_secret|access_token)\s*[:=]\s*[^,\s]+/gi,
      "$1=[redacted]",
    )
    .slice(0, 420);
}

function numberOrBlank(value: unknown): string | number {
  if (value === null || value === undefined || value === "") return "";
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : String(value);
}

function textOrBlank(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function uuidLike(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    .test(value);
}

function columnLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

async function fetchRows(
  supabase: WorkerClient,
  table: string,
  columns: string,
  idColumn: string,
  tenantId: string,
  ids: string[],
): Promise<Map<string, Json>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase
    .from(table)
    .select(columns)
    .eq("usaha_id", tenantId)
    .in(idColumn, ids);
  if (error) throw new Error(table + "_query_failed: " + error.message);
  return new Map((data ?? []).map((row: Json) => [String(row[idColumn]), row]));
}

async function loadProjections(
  supabase: WorkerClient,
  jobs: QueueItem[],
): Promise<Map<string, ProjectedRow>> {
  const result = new Map<string, ProjectedRow>();
  const grouped = new Map<string, QueueItem[]>();
  for (const job of jobs) {
    if (job.operation === "delete") continue;
    const key = job.dataset + ":" + job.usaha_id;
    grouped.set(key, [...(grouped.get(key) ?? []), job]);
  }

  for (const [groupKey, group] of grouped) {
    const dataset = group[0].dataset;
    const tenantId = group[0].usaha_id;
    const ids = [...new Set(group.map((job) => job.source_id))];

    if (dataset === "RENTALS") {
      const [view, base] = await Promise.all([
        fetchRows(
          supabase,
          "v_admin_rental_detail",
          "penyewaan_id,nomor_penyewaan,status,reservasi_id,penyewa_nama,jadwal_mulai,jadwal_kembali,tolerance_deadline,actual_pickup_at,actual_return_started_at,actual_return_completed_at,total_amount,currency_code,recorded_payment_total,assigned_unit_count,returned_unit_count,outstanding_unit_count",
          "penyewaan_id",
          tenantId,
          ids,
        ),
        fetchRows(
          supabase,
          "penyewaan",
          "penyewaan_id,subtotal_amount,discount_amount,updated_at",
          "penyewaan_id",
          tenantId,
          ids,
        ),
      ]);
      for (const id of ids) {
        const v = view.get(id);
        const b = base.get(id);
        if (!v || !b) continue;
        result.set(groupKey + ":" + id, {
          values: [
            textOrBlank(v.penyewaan_id),
            textOrBlank(v.nomor_penyewaan),
            textOrBlank(v.status),
            textOrBlank(v.jadwal_mulai),
            textOrBlank(v.jadwal_kembali),
            textOrBlank(v.tolerance_deadline),
            textOrBlank(v.actual_pickup_at),
            textOrBlank(v.actual_return_started_at),
            textOrBlank(v.actual_return_completed_at),
            numberOrBlank(b.subtotal_amount),
            numberOrBlank(b.discount_amount),
            numberOrBlank(v.total_amount),
            textOrBlank(v.currency_code),
            numberOrBlank(v.recorded_payment_total),
            numberOrBlank(v.assigned_unit_count),
            numberOrBlank(v.returned_unit_count),
            numberOrBlank(v.outstanding_unit_count),
            textOrBlank(b.updated_at),
            textOrBlank(v.penyewa_nama),
          ],
        });
      }
    } else if (dataset === "RENTAL_DETAILS") {
      const rows = await fetchRows(
        supabase,
        "detail_penyewaan",
        "detail_penyewaan_id,penyewaan_id,barang_id,varian_barang_id,paket_sewa_id,jumlah,unit_price,subtotal,currency_code,durasi_unit_snapshot,durasi_nilai_snapshot,updated_at",
        "detail_penyewaan_id",
        tenantId,
        ids,
      );
      const itemIds = [
        ...new Set(
          [...rows.values()].map((r) => String(r.barang_id ?? "")).filter(
            Boolean,
          ),
        ),
      ];
      const variantIds = [
        ...new Set(
          [...rows.values()].map((r) => String(r.varian_barang_id ?? ""))
            .filter(Boolean),
        ),
      ];
      const packageIds = [
        ...new Set(
          [...rows.values()].map((r) => String(r.paket_sewa_id ?? "")).filter(
            Boolean,
          ),
        ),
      ];
      const rentalIds = [
        ...new Set(
          [...rows.values()].map((r) => String(r.penyewaan_id ?? "")).filter(
            Boolean,
          ),
        ),
      ];
      const variants = await fetchRows(
        supabase,
        "varian_barang",
        "varian_barang_id,nama,barang_id",
        "varian_barang_id",
        tenantId,
        variantIds,
      );
      const variantItemIds = [
        ...new Set(
          [...variants.values()].map((r) => String(r.barang_id ?? ""))
            .filter(Boolean),
        ),
      ];
      const [items, variantItems, packages, rentals] = await Promise.all([
        fetchRows(
          supabase,
          "barang",
          "barang_id,nama",
          "barang_id",
          tenantId,
          itemIds,
        ),
        fetchRows(
          supabase,
          "barang",
          "barang_id,nama",
          "barang_id",
          tenantId,
          variantItemIds,
        ),
        fetchRows(
          supabase,
          "paket_sewa",
          "paket_sewa_id,nama",
          "paket_sewa_id",
          tenantId,
          packageIds,
        ),
        fetchRows(
          supabase,
          "penyewaan",
          "penyewaan_id,nomor_penyewaan",
          "penyewaan_id",
          tenantId,
          rentalIds,
        ),
      ]);
      for (const id of ids) {
        const r = rows.get(id);
        if (!r) continue;
        const variant = variants.get(String(r.varian_barang_id ?? ""));
        const item = items.get(String(r.barang_id ?? "")) ??
          variantItems.get(String(variant?.barang_id ?? ""));
        result.set(groupKey + ":" + id, {
          values: [
            textOrBlank(r.detail_penyewaan_id),
            textOrBlank(r.penyewaan_id),
            textOrBlank(r.barang_id),
            textOrBlank(r.varian_barang_id),
            textOrBlank(r.paket_sewa_id),
            numberOrBlank(r.jumlah),
            numberOrBlank(r.unit_price),
            numberOrBlank(r.subtotal),
            textOrBlank(r.currency_code),
            textOrBlank(r.durasi_unit_snapshot),
            numberOrBlank(r.durasi_nilai_snapshot),
            textOrBlank(r.updated_at),
            textOrBlank(item?.nama),
            textOrBlank(variant?.nama),
            textOrBlank(packages.get(String(r.paket_sewa_id ?? ""))?.nama),
            textOrBlank(
              rentals.get(String(r.penyewaan_id ?? ""))?.nomor_penyewaan,
            ),
          ],
        });
      }
    } else if (dataset === "PAYMENTS") {
      const [view, base] = await Promise.all([
        fetchRows(
          supabase,
          "v_admin_payment_detail",
          "pembayaran_id,nomor_pembayaran,status,amount,currency_code,metode,jenis,dibayar_at,penyewaan_id,reservasi_id,transaksi_keuangan_id",
          "pembayaran_id",
          tenantId,
          ids,
        ),
        fetchRows(
          supabase,
          "pembayaran",
          "pembayaran_id,updated_at",
          "pembayaran_id",
          tenantId,
          ids,
        ),
      ]);
      const rentalIds = [
        ...new Set(
          [...view.values()].map((r) => String(r.penyewaan_id ?? "")).filter(
            Boolean,
          ),
        ),
      ];
      const rentals = await fetchRows(
        supabase,
        "penyewaan",
        "penyewaan_id,nomor_penyewaan",
        "penyewaan_id",
        tenantId,
        rentalIds,
      );
      for (const id of ids) {
        const v = view.get(id);
        const b = base.get(id);
        if (!v || !b) continue;
        result.set(groupKey + ":" + id, {
          values: [
            textOrBlank(v.pembayaran_id),
            textOrBlank(v.nomor_pembayaran),
            textOrBlank(v.status),
            numberOrBlank(v.amount),
            textOrBlank(v.currency_code),
            textOrBlank(v.metode),
            textOrBlank(v.jenis),
            textOrBlank(v.dibayar_at),
            textOrBlank(v.penyewaan_id),
            textOrBlank(v.reservasi_id),
            textOrBlank(v.transaksi_keuangan_id),
            textOrBlank(b.updated_at),
            textOrBlank(
              rentals.get(String(v.penyewaan_id ?? ""))?.nomor_penyewaan,
            ),
          ],
        });
      }
    } else if (dataset === "FINANCE_LEDGER") {
      const rows = await fetchRows(
        supabase,
        "transaksi_keuangan",
        "transaksi_keuangan_id,nomor_transaksi,jenis,arah,tanggal_transaksi,amount,currency_code,sumber_type,sumber_id,status,updated_at",
        "transaksi_keuangan_id",
        tenantId,
        ids,
      );
      for (const id of ids) {
        const r = rows.get(id);
        if (!r) continue;
        result.set(groupKey + ":" + id, {
          values: [
            textOrBlank(r.transaksi_keuangan_id),
            textOrBlank(r.nomor_transaksi),
            textOrBlank(r.jenis),
            textOrBlank(r.arah),
            textOrBlank(r.tanggal_transaksi),
            numberOrBlank(r.amount),
            textOrBlank(r.currency_code),
            textOrBlank(r.sumber_type),
            textOrBlank(r.sumber_id),
            textOrBlank(r.status),
            textOrBlank(r.updated_at),
          ],
        });
      }
    } else if (dataset === "RETAIL_PAYMENTS") {
      const rows = await fetchRows(
        supabase,
        "penjualan_pembayaran",
        "penjualan_pembayaran_id,nomor_pembayaran,status,amount,currency_code,metode,jenis,dibayar_at,penjualan_id,transaksi_keuangan_id,updated_at",
        "penjualan_pembayaran_id",
        tenantId,
        ids,
      );
      const saleIds = [
        ...new Set(
          [...rows.values()].map((row) => String(row.penjualan_id ?? ""))
            .filter(Boolean),
        ),
      ];
      const sales = await fetchRows(
        supabase,
        "penjualan",
        "penjualan_id,nomor_penjualan",
        "penjualan_id",
        tenantId,
        saleIds,
      );
      for (const id of ids) {
        const row = rows.get(id);
        if (!row) continue;
        result.set(groupKey + ":" + id, {
          values: [
            textOrBlank(row.penjualan_pembayaran_id),
            textOrBlank(row.nomor_pembayaran),
            textOrBlank(row.status),
            numberOrBlank(row.amount),
            textOrBlank(row.currency_code),
            textOrBlank(row.metode),
            textOrBlank(row.jenis),
            textOrBlank(row.dibayar_at),
            textOrBlank(row.penjualan_id),
            textOrBlank(
              sales.get(String(row.penjualan_id ?? ""))?.nomor_penjualan,
            ),
            textOrBlank(row.transaksi_keuangan_id),
            textOrBlank(row.updated_at),
          ],
        });
      }
    } else if (dataset === "FINANCE_ACCOUNTS") {
      const accountRows = await fetchRows(
        supabase,
        "akun_keuangan",
        "akun_keuangan_id,kode_akun,nama_akun,jenis_akun,mata_uang,status,fungsi_akun,updated_at",
        "akun_keuangan_id",
        tenantId,
        ids,
      );
      const [openingResult, movementResult] = await Promise.all([
        supabase.from("saldo_awal_akun_keuangan")
          .select("akun_keuangan_id,nominal,tanggal_saldo_awal")
          .eq("usaha_id", tenantId)
          .in("akun_keuangan_id", ids),
        supabase.from("pergerakan_akun_keuangan")
          .select("akun_keuangan_id,arah,amount,status")
          .eq("usaha_id", tenantId)
          .in("akun_keuangan_id", ids),
      ]);
      if (openingResult.error) {
        throw new Error(
          "finance_opening_balance_query_failed: " +
            openingResult.error.message,
        );
      }
      if (movementResult.error) {
        throw new Error(
          "finance_account_movement_summary_query_failed: " +
            movementResult.error.message,
        );
      }
      const openingsByAccount = new Map<string, Json>();
      for (const opening of openingResult.data ?? []) {
        const key = String(opening.akun_keuangan_id);
        const previous = openingsByAccount.get(key);
        if (
          !previous ||
          Number(opening.nominal ?? 0) > Number(previous.nominal ?? 0)
        ) {
          openingsByAccount.set(key, opening);
        }
      }
      const totalsByAccount = new Map<
        string,
        { incoming: number; outgoing: number }
      >();
      for (const movement of movementResult.data ?? []) {
        if (movement.status !== "recorded") continue;
        const key = String(movement.akun_keuangan_id);
        const totals = totalsByAccount.get(key) ?? {
          incoming: 0,
          outgoing: 0,
        };
        const amount = Number(movement.amount ?? 0);
        if (movement.arah === "masuk") totals.incoming += amount;
        if (movement.arah === "keluar") totals.outgoing += amount;
        totalsByAccount.set(key, totals);
      }
      for (const id of ids) {
        const account = accountRows.get(id);
        if (!account) continue;
        const opening = openingsByAccount.get(id);
        const totals = totalsByAccount.get(id) ?? {
          incoming: 0,
          outgoing: 0,
        };
        const openingBalance = Number(opening?.nominal ?? 0);
        const incoming = Math.round(totals.incoming * 100) / 100;
        const outgoing = Math.round(totals.outgoing * 100) / 100;
        result.set(groupKey + ":" + id, {
          values: [
            textOrBlank(account.akun_keuangan_id),
            textOrBlank(account.kode_akun),
            textOrBlank(account.nama_akun),
            textOrBlank(account.jenis_akun),
            textOrBlank(account.mata_uang),
            textOrBlank(account.status),
            textOrBlank(account.fungsi_akun),
            numberOrBlank(openingBalance),
            numberOrBlank(incoming),
            numberOrBlank(outgoing),
            numberOrBlank(
              Math.round((openingBalance + incoming - outgoing) * 100) / 100,
            ),
            textOrBlank(opening?.tanggal_saldo_awal),
            textOrBlank(account.updated_at),
          ],
        });
      }
    } else if (dataset === "FINANCE_ACCOUNT_MOVEMENTS") {
      const rows = await fetchRows(
        supabase,
        "pergerakan_akun_keuangan",
        "pergerakan_akun_keuangan_id,transaksi_keuangan_id,akun_keuangan_id,arah,amount,mata_uang,terjadi_at,sumber_type,sumber_id,status,updated_at",
        "pergerakan_akun_keuangan_id",
        tenantId,
        ids,
      );
      const transactionIds = [
        ...new Set(
          [...rows.values()].map((row) =>
            String(row.transaksi_keuangan_id ?? "")
          ).filter(Boolean),
        ),
      ];
      const accountIds = [
        ...new Set(
          [...rows.values()].flatMap((row) => [
            String(row.akun_keuangan_id ?? ""),
          ]).filter(Boolean),
        ),
      ];
      const transferIds = [
        ...new Set(
          [...rows.values()].filter((row) =>
            ["transfer_akun", "stakeholder_cash_segregation"].includes(
              String(row.sumber_type ?? ""),
            )
          ).map((row) => String(row.sumber_id ?? "")).filter(Boolean),
        ),
      ];
      const [transactions, transfers] = await Promise.all([
        fetchRows(
          supabase,
          "transaksi_keuangan",
          "transaksi_keuangan_id,nomor_transaksi,jenis",
          "transaksi_keuangan_id",
          tenantId,
          transactionIds,
        ),
        fetchRows(
          supabase,
          "transfer_akun_keuangan",
          "transfer_akun_keuangan_id,dari_akun_keuangan_id,ke_akun_keuangan_id",
          "transfer_akun_keuangan_id",
          tenantId,
          transferIds,
        ),
      ]);
      const relatedAccountIds = [
        ...new Set([
          ...accountIds,
          ...[...transfers.values()].flatMap((transfer) => [
            String(transfer.dari_akun_keuangan_id ?? ""),
            String(transfer.ke_akun_keuangan_id ?? ""),
          ]),
        ].filter(Boolean)),
      ];
      const accounts = await fetchRows(
        supabase,
        "akun_keuangan",
        "akun_keuangan_id,nama_akun",
        "akun_keuangan_id",
        tenantId,
        relatedAccountIds,
      );
      for (const id of ids) {
        const row = rows.get(id);
        if (!row) continue;
        const accountId = String(row.akun_keuangan_id ?? "");
        const account = accounts.get(accountId);
        const transfer = transfers.get(String(row.sumber_id ?? ""));
        const sourceAccountId = String(
          transfer?.dari_akun_keuangan_id ?? "",
        );
        const targetAccountId = String(
          transfer?.ke_akun_keuangan_id ?? "",
        );
        const counterpartyId = sourceAccountId === accountId
          ? targetAccountId
          : targetAccountId === accountId
          ? sourceAccountId
          : "";
        const transaction = transactions.get(
          String(row.transaksi_keuangan_id ?? ""),
        );
        result.set(groupKey + ":" + id, {
          values: [
            textOrBlank(row.pergerakan_akun_keuangan_id),
            textOrBlank(row.transaksi_keuangan_id),
            textOrBlank(transaction?.nomor_transaksi),
            textOrBlank(accountId),
            textOrBlank(account?.nama_akun),
            textOrBlank(row.arah),
            numberOrBlank(row.amount),
            textOrBlank(row.mata_uang),
            textOrBlank(row.terjadi_at),
            textOrBlank(row.sumber_type),
            textOrBlank(transaction?.jenis),
            textOrBlank(row.status),
            textOrBlank(counterpartyId),
            textOrBlank(accounts.get(counterpartyId)?.nama_akun),
            textOrBlank(row.updated_at),
          ],
        });
      }
    } else if (dataset === "INVENTORY_UNITS") {
      const [view, base] = await Promise.all([
        fetchRows(
          supabase,
          "v_admin_unit_detail",
          "unit_barang_id,kode_unit,status,kondisi_ringkas,barang_id,barang_nama,kategori_nama,varian_barang_id,varian_nama,lokasi_nama,assigned_rental_id,assigned_rental_number,assigned_rental_status,assigned_rental_start,assigned_rental_end",
          "unit_barang_id",
          tenantId,
          ids,
        ),
        fetchRows(
          supabase,
          "unit_barang",
          "unit_barang_id,updated_at",
          "unit_barang_id",
          tenantId,
          ids,
        ),
      ]);
      for (const id of ids) {
        const v = view.get(id);
        const b = base.get(id);
        if (!v || !b) continue;
        result.set(groupKey + ":" + id, {
          values: [
            textOrBlank(v.unit_barang_id),
            textOrBlank(v.kode_unit),
            textOrBlank(v.status),
            textOrBlank(v.kondisi_ringkas),
            textOrBlank(v.barang_id),
            textOrBlank(v.barang_nama),
            textOrBlank(v.kategori_nama),
            textOrBlank(v.varian_barang_id),
            textOrBlank(v.varian_nama),
            textOrBlank(v.lokasi_nama),
            textOrBlank(v.assigned_rental_id),
            textOrBlank(v.assigned_rental_number),
            textOrBlank(v.assigned_rental_status),
            textOrBlank(v.assigned_rental_start),
            textOrBlank(v.assigned_rental_end),
            textOrBlank(b.updated_at),
          ],
        });
      }
    } else if (dataset === "STOCK_SNAPSHOT") {
      const rows = await fetchRows(
        supabase,
        "stok_barang",
        "stok_barang_id,barang_id,varian_barang_id,jumlah,updated_at",
        "stok_barang_id",
        tenantId,
        ids,
      );
      const itemIds = [
        ...new Set(
          [...rows.values()].map((r) => String(r.barang_id)).filter(Boolean),
        ),
      ];
      const variantIds = [
        ...new Set(
          [...rows.values()].map((r) => String(r.varian_barang_id ?? ""))
            .filter(Boolean),
        ),
      ];
      const [items, variants] = await Promise.all([
        itemIds.length
          ? supabase.from("barang").select(
            "barang_id,nama,status,inventory_mode",
          ).eq(
            "usaha_id",
            tenantId,
          ).in("barang_id", itemIds)
          : Promise.resolve({ data: [], error: null }),
        variantIds.length
          ? supabase.from("varian_barang").select("varian_barang_id,nama").eq(
            "usaha_id",
            tenantId,
          ).in("varian_barang_id", variantIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (items.error) {
        throw new Error("stock_item_labels_failed: " + items.error.message);
      }
      if (variants.error) {
        throw new Error(
          "stock_variant_labels_failed: " + variants.error.message,
        );
      }
      const itemNames = new Map(
        (items.data ?? []).map((r: Json) => [String(r.barang_id), r]),
      );
      const variantNames = new Map(
        (variants.data ?? []).map((
          r: Json,
        ) => [String(r.varian_barang_id), r.nama]),
      );
      for (const id of ids) {
        const r = rows.get(id);
        if (!r) continue;
        result.set(groupKey + ":" + id, {
          values: [
            textOrBlank(r.stok_barang_id),
            textOrBlank(r.barang_id),
            textOrBlank(itemNames.get(String(r.barang_id))?.nama),
            textOrBlank(r.varian_barang_id),
            textOrBlank(variantNames.get(String(r.varian_barang_id ?? ""))),
            numberOrBlank(r.jumlah),
            textOrBlank(r.updated_at),
            textOrBlank(itemNames.get(String(r.barang_id))?.status),
            textOrBlank(
              itemNames.get(String(r.barang_id))?.inventory_mode,
            ),
          ],
        });
      }
    } else if (dataset === "SMART_BOOKINGS") {
      const rows = await fetchRows(
        supabase,
        "v_google_sheets_smart_booking",
        "smart_booking_id,reference_code,workflow_status,customer_name,customer_phone,requested_pickup_date,requested_return_date,line_summary,line_count,quote_total,currency_code,dp_amount,reservation_number,rental_number,pending_change_count,is_archived,revision,created_at,updated_at,converted_at",
        "smart_booking_id",
        tenantId,
        ids,
      );
      for (const id of ids) {
        const r = rows.get(id);
        if (!r) continue;
        result.set(groupKey + ":" + id, {
          values: [
            textOrBlank(r.smart_booking_id),
            textOrBlank(r.reference_code),
            textOrBlank(r.workflow_status),
            textOrBlank(r.customer_name),
            textOrBlank(r.customer_phone),
            localSpreadsheetDateOnlySerial(r.requested_pickup_date),
            localSpreadsheetDateOnlySerial(r.requested_return_date),
            textOrBlank(r.line_summary),
            numberOrBlank(r.line_count),
            numberOrBlank(r.quote_total),
            textOrBlank(r.currency_code),
            numberOrBlank(r.dp_amount),
            textOrBlank(r.reservation_number),
            textOrBlank(r.rental_number),
            numberOrBlank(r.pending_change_count),
            r.is_archived === true,
            numberOrBlank(r.revision),
            textOrBlank(r.created_at),
            textOrBlank(r.updated_at),
            textOrBlank(r.converted_at),
          ],
        });
      }
    } else if (dataset === "STOCK_MOVEMENTS") {
      const rows = await fetchRows(
        supabase,
        "pergerakan_stok",
        "pergerakan_stok_id,barang_id,varian_barang_id,jenis_pergerakan,quantity_delta,source_type,source_id,created_at",
        "pergerakan_stok_id",
        tenantId,
        ids,
      );
      const itemIds = [
        ...new Set(
          [...rows.values()].map((r) => String(r.barang_id ?? "")).filter(
            Boolean,
          ),
        ),
      ];
      const variantIds = [
        ...new Set(
          [...rows.values()].map((r) => String(r.varian_barang_id ?? ""))
            .filter(Boolean),
        ),
      ];
      const [items, variants] = await Promise.all([
        fetchRows(
          supabase,
          "barang",
          "barang_id,nama",
          "barang_id",
          tenantId,
          itemIds,
        ),
        fetchRows(
          supabase,
          "varian_barang",
          "varian_barang_id,nama",
          "varian_barang_id",
          tenantId,
          variantIds,
        ),
      ]);
      for (const id of ids) {
        const r = rows.get(id);
        if (!r) continue;
        result.set(groupKey + ":" + id, {
          values: [
            textOrBlank(r.pergerakan_stok_id),
            textOrBlank(r.barang_id),
            textOrBlank(r.varian_barang_id),
            textOrBlank(r.jenis_pergerakan),
            numberOrBlank(r.quantity_delta),
            textOrBlank(r.source_type),
            textOrBlank(r.source_id),
            textOrBlank(r.created_at),
            textOrBlank(items.get(String(r.barang_id ?? ""))?.nama),
            textOrBlank(variants.get(String(r.varian_barang_id ?? ""))?.nama),
          ],
        });
      }
    }
  }
  return result;
}

async function getGoogleAccessToken(credentials: Json): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (tokenCache && tokenCache.expiresAt > now + 120) return tokenCache.token;

  const email = String(credentials.client_email ?? "");
  const privateKey = String(credentials.private_key ?? "").replace(
    /\\n/g,
    "\n",
  );
  const tokenUri = String(credentials.token_uri ?? GOOGLE_TOKEN_URL);
  if (
    !email || !privateKey ||
    !tokenUri.startsWith("https://oauth2.googleapis.com/")
  ) {
    throw new Error("google_service_account_fields_invalid");
  }

  const key = await importPKCS8(privateKey, "RS256");
  const assertion = await new SignJWT({ scope: GOOGLE_SCOPE })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(email)
    .setAudience(tokenUri)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);

  const response = await fetch(tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => ({})) as Json;
  if (!response.ok || typeof body.access_token !== "string") {
    throw new Error(
      "google_oauth_failed_" + response.status + "_" +
        String(body.error ?? "unknown").slice(0, 80),
    );
  }
  tokenCache = {
    token: body.access_token,
    expiresAt: now + Number(body.expires_in ?? 3600),
  };
  return body.access_token;
}

async function googleRequest(
  accessToken: string,
  spreadsheetId: string,
  path: string,
  init: RequestInit,
): Promise<Json> {
  const response = await fetch(
    "https://sheets.googleapis.com/v4/spreadsheets/" +
      encodeURIComponent(spreadsheetId) + path,
    {
      ...init,
      headers: {
        authorization: "Bearer " + accessToken,
        "content-type": "application/json",
        ...(init.headers ?? {}),
      },
      signal: init.signal ?? AbortSignal.timeout(20000),
    },
  );
  const body = await response.json().catch(() => ({})) as Json;
  if (!response.ok) {
    const message = body.error && typeof body.error === "object"
      ? String(
        (body.error as Json).status ?? (body.error as Json).message ??
          "api_error",
      )
      : "api_error";
    throw new Error(
      "google_sheets_api_" + response.status + "_" + message.slice(0, 160),
    );
  }
  return body;
}

function localSpreadsheetDateSerial(value: unknown): number | "" {
  if (value === null || value === undefined || value === "") return "";
  const date = new Date(String(value));
  if (!Number.isFinite(date.getTime())) return "";

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const fields = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  const localUtc = Date.UTC(
    Number(fields.year),
    Number(fields.month) - 1,
    Number(fields.day),
    Number(fields.hour),
    Number(fields.minute),
    Number(fields.second),
  );
  return localUtc / 86400000 + 25569;
}

function localSpreadsheetDateOnlySerial(value: unknown): number | "" {
  if (value === null || value === undefined || value === "") return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!match) return "";
  const serial = Date.UTC(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
      ) / 86400000 + 25569;
  return Number.isFinite(serial) ? serial : "";
}

async function updateStatusSheet(
  supabase: WorkerClient,
  accessToken: string,
  spreadsheetId: string,
): Promise<
  {
    datasets: number;
    totalRows: number;
    failed: number;
    pending: number;
    volatileRecalculation: string;
  }
> {
  let data: Json | null = null;
  try {
    const response = await supabase.rpc("google_sheets_worker_status_snapshot");
    if (response.error) throw new Error(response.error.message);
    data = response.data as Json | null;
  } catch (error) {
    throw new Error("status_snapshot_rpc_failed: " + safeMessage(error));
  }

  const sourceRows = Array.isArray(data?.datasets)
    ? data.datasets as Json[]
    : [];
  const orderedDatasets = [
    "RENTALS",
    "RENTAL_DETAILS",
    "PAYMENTS",
    "RETAIL_PAYMENTS",
    "FINANCE_LEDGER",
    "FINANCE_ACCOUNTS",
    "FINANCE_ACCOUNT_MOVEMENTS",
    "INVENTORY_UNITS",
    "STOCK_SNAPSHOT",
    "STOCK_MOVEMENTS",
    "SMART_BOOKINGS",
  ];
  const byName = new Map(sourceRows.map((row) => [String(row.dataset), row]));
  if (byName.size !== orderedDatasets.length) {
    throw new Error("status_snapshot_dataset_count_mismatch");
  }

  const rows = orderedDatasets.map((dataset) => {
    const snapshot = byName.get(dataset);
    if (!snapshot) throw new Error("status_snapshot_missing_" + dataset);
    return [
      localSpreadsheetDateSerial(snapshot.last_synced_at),
      Number(snapshot.row_count ?? 0),
      String(snapshot.status ?? "Error"),
    ];
  });

  try {
    await googleRequest(
      accessToken,
      spreadsheetId,
      "/values/" + encodeURIComponent("'SYNC_STATUS'!D5:F15") +
        "?valueInputOption=RAW",
      {
        method: "PUT",
        body: JSON.stringify({ majorDimension: "ROWS", values: rows }),
      },
    );
  } catch (error) {
    throw new Error("status_sheet_values_update_failed: " + safeMessage(error));
  }

  try {
    await googleRequest(
      accessToken,
      spreadsheetId,
      "/values/" + encodeURIComponent("'SYNC_STATUS'!H2") +
        "?valueInputOption=RAW",
      {
        method: "PUT",
        body: JSON.stringify({
          values: [[localSpreadsheetDateSerial(new Date().toISOString())]],
        }),
      },
    );
  } catch (error) {
    throw new Error("worker_heartbeat_update_failed: " + safeMessage(error));
  }

  let volatileRecalculation = "";
  try {
    await googleRequest(
      accessToken,
      spreadsheetId,
      ":batchUpdate",
      {
        method: "POST",
        body: JSON.stringify({
          requests: [{
            updateSpreadsheetProperties: {
              properties: { autoRecalc: "MINUTE" },
              fields: "autoRecalc",
            },
          }],
        }),
      },
    );
    const calculation = await googleRequest(
      accessToken,
      spreadsheetId,
      "?fields=properties(autoRecalc)",
      { method: "GET" },
    );
    const properties = calculation.properties as Json | undefined;
    volatileRecalculation = String(properties?.autoRecalc ?? "");
    if (volatileRecalculation !== "MINUTE") {
      throw new Error("spreadsheet_minute_recalculation_not_confirmed");
    }
  } catch (error) {
    throw new Error(
      "spreadsheet_recalculation_setting_failed: " + safeMessage(error),
    );
  }

  return {
    datasets: orderedDatasets.length,
    volatileRecalculation,
    totalRows: rows.reduce((sum, row) => sum + Number(row[1] ?? 0), 0),
    failed: sourceRows.reduce(
      (sum, row) => sum + Number(row.failed_count ?? 0),
      0,
    ),
    pending: sourceRows.reduce(
      (sum, row) =>
        sum + Number(row.pending_count ?? 0) +
        Number(row.processing_count ?? 0),
      0,
    ),
  };
}

async function workerCommand(
  supabase: WorkerClient,
  command: string,
  payload: Json = {},
): Promise<unknown> {
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    functionName: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  const { data, error } = await rpc("google_sheets_worker_command", {
    p_command: command,
    p_payload: payload,
  });
  if (error) throw new Error(command + "_failed: " + error.message);
  return data;
}

async function authenticateInternal(
  supabase: WorkerClient,
  request: Request,
): Promise<boolean> {
  const timestamp = request.headers.get("x-sheets-timestamp");
  const nonce = request.headers.get("x-sheets-nonce");
  const signature = request.headers.get("x-sheets-signature");
  if (
    !timestamp || !nonce || !signature || !/^\d{10}$/.test(timestamp) ||
    !uuidLike(nonce)
  ) return false;
  try {
    const verified = await workerCommand(supabase, "verify", {
      timestamp: Number(timestamp),
      nonce,
      signature,
    });
    return verified === true;
  } catch (error) {
    console.error("Google Sheets worker auth RPC failed:", safeMessage(error));
    return false;
  }
}

async function processBatch(
  supabase: WorkerClient,
  accessToken: string,
  spreadsheetId: string,
  limit: number,
): Promise<{ claimed: number; delivered: number; failed: number }> {
  const claimData = await workerCommand(supabase, "claim", { limit });
  const jobs = Array.isArray(claimData) ? claimData as QueueItem[] : [];
  if (jobs.length === 0) return { claimed: 0, delivered: 0, failed: 0 };

  const projections = await loadProjections(supabase, jobs);
  const writeGroups = new Map<
    string,
    Array<
      { job: QueueItem; row: number; values: Array<string | number | boolean> }
    >
  >();
  let delivered = 0;
  let failed = 0;

  for (const job of jobs) {
    try {
      const groupKey = job.dataset + ":" + job.usaha_id;
      const projection = job.operation === "delete"
        ? undefined
        : projections.get(groupKey + ":" + job.source_id);
      const registry = await workerCommand(supabase, "row_lookup", {
        usaha_id: job.usaha_id,
        dataset: job.dataset,
        source_table: job.source_table,
        source_id: job.source_id,
      }) as Json | null;

      if (!projection && !registry) {
        const finished = await workerCommand(supabase, "finish_delivery", {
          delivery_id: job.delivery_id,
          success: true,
          error: null,
        }) as Json;
        if (finished?.ok !== true) throw new Error("delivery_finish_failed");
        delivered++;
        continue;
      }

      let rowNumber = Number(registry?.sheet_row ?? 0);
      if (projection && rowNumber < 2) {
        const allocated = await workerCommand(supabase, "row_allocate", {
          usaha_id: job.usaha_id,
          dataset: job.dataset,
          source_table: job.source_table,
          source_id: job.source_id,
        }) as Json;
        rowNumber = Number(allocated?.sheet_row ?? 0);
      }

      const width = DATASET_WIDTH[job.dataset];
      if (!width || rowNumber < 2) throw new Error("dataset_or_row_invalid");
      const values = projection
        ? projection.values
        : Array.from({ length: width }, () => "");
      if (values.length !== width) {
        throw new Error(
          "projection_width_mismatch_" + job.dataset + "_" + values.length +
            "_" + width,
        );
      }
      const cells = writeGroups.get(job.dataset) ?? [];
      cells.push({ job, row: rowNumber, values });
      writeGroups.set(job.dataset, cells);
    } catch (error) {
      const finished = await workerCommand(supabase, "finish_delivery", {
        delivery_id: job.delivery_id,
        success: false,
        error: safeMessage(error),
      }) as Json;
      if (finished?.ok !== true) {
        throw new Error("delivery_error_record_failed");
      }
      failed++;
    }
  }

  for (const [dataset, rows] of writeGroups) {
    const endColumn = columnLetter(DATASET_WIDTH[dataset] - 1);
    const dataRanges = rows.map((item) => ({
      range: "'" + dataset + "'!A" + item.row + ":" + endColumn + item.row,
      majorDimension: "ROWS",
      values: [item.values],
    }));
    try {
      await googleRequest(accessToken, spreadsheetId, "/values:batchUpdate", {
        method: "POST",
        body: JSON.stringify({ valueInputOption: "RAW", data: dataRanges }),
      });
      for (const item of rows) {
        const finished = await workerCommand(supabase, "finish_delivery", {
          delivery_id: item.job.delivery_id,
          success: true,
          error: null,
        }) as Json;
        if (finished?.ok !== true) {
          failed++;
          continue;
        }
        delivered++;
      }
    } catch (error) {
      const message = safeMessage(error);
      for (const item of rows) {
        const finished = await workerCommand(supabase, "finish_delivery", {
          delivery_id: item.job.delivery_id,
          success: false,
          error: message,
        }) as Json;
        if (finished?.ok !== true) {
          throw new Error("delivery_error_record_failed");
        }
        failed++;
      }
    }
  }

  return { claimed: jobs.length, delivered, failed };
}

async function runWriteProbe(
  credentials: Json,
  spreadsheetId: string,
): Promise<Json> {
  const token = await getGoogleAccessToken(credentials);
  await googleRequest(
    token,
    spreadsheetId,
    "?fields=spreadsheetId,properties(title),sheets(properties(title,sheetId))",
    {
      method: "GET",
    },
  );
  await googleRequest(
    token,
    spreadsheetId,
    ":batchUpdate",
    {
      method: "POST",
      body: JSON.stringify({
        requests: [{
          updateSpreadsheetProperties: {
            properties: { autoRecalc: "MINUTE" },
            fields: "autoRecalc",
          },
        }],
      }),
    },
  );
  const probeCell = "'SYNC_STATUS'!Z1000";
  const marker = "AKASHA_SYNC_WRITE_PROBE_" + crypto.randomUUID();
  await googleRequest(
    token,
    spreadsheetId,
    "/values/" + encodeURIComponent(probeCell) + "?valueInputOption=RAW",
    {
      method: "PUT",
      body: JSON.stringify({ values: [[marker]] }),
    },
  );
  await googleRequest(
    token,
    spreadsheetId,
    "/values/" + encodeURIComponent(probeCell) + ":clear",
    {
      method: "POST",
      body: JSON.stringify({}),
    },
  );
  return {
    success: true,
    authentication: "service_account_oauth",
    write_probe: "passed_and_cleared",
  };
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const spreadsheetId = Deno.env.get("GOOGLE_SHEETS_SPREADSHEET_ID");
  const serviceAccountRaw = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON");
  if (!supabaseUrl || !serviceRoleKey || !spreadsheetId || !serviceAccountRaw) {
    return json({ error: "worker_configuration_missing" }, 424);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  }) as unknown as WorkerClient;

  try {
    if (!await authenticateInternal(supabase, request)) {
      return json({ error: "unauthorized_or_replayed_request" }, 401);
    }

    const input = await request.json().catch(() => null) as Json | null;
    const mode = String(input?.mode ?? "process");
    const limit = Math.min(Math.max(Number(input?.limit ?? 50), 1), 100);
    if (!["probe", "initial", "process", "reconcile"].includes(mode)) {
      return json({ error: "unsupported_mode" }, 400);
    }

    const config = await workerCommand(supabase, "config") as Json | null;
    if (!config) return json({ error: "integration_config_unavailable" }, 424);
    if (config.spreadsheet_id !== spreadsheetId) {
      return json({ error: "spreadsheet_id_mismatch" }, 424);
    }
    if (config.enabled !== true && mode !== "probe") {
      return json({ error: "integration_disabled" }, 409);
    }

    const leaseOwner = crypto.randomUUID();
    const lease = await workerCommand(supabase, "acquire_lease", {
      owner_id: leaseOwner,
      lease_seconds: 600,
    }) as Json;
    if (lease?.acquired !== true) {
      return json({ success: true, skipped: "worker_busy" }, 202);
    }

    try {
      const credentials = JSON.parse(serviceAccountRaw) as Json;
      if (credentials.type !== "service_account") {
        return json({ error: "service_account_invalid" }, 424);
      }

      if (mode === "probe") {
        const result = await runWriteProbe(credentials, spreadsheetId);
        return json({ ...result, spreadsheet_id_matches_config: true });
      }

      let seeded = 0;
      if (mode === "initial") {
        const seed = await workerCommand(supabase, "seed_initial") as Json;
        seeded = Number(seed?.seeded ?? 0);
      } else if (mode === "reconcile") {
        const seed = await workerCommand(supabase, "seed_reconcile") as Json;
        seeded = Number(seed?.seeded ?? 0);
      }

      const runType = mode === "initial" || mode === "reconcile"
        ? mode
        : "incremental";
      const run = await workerCommand(supabase, "start_run", {
        run_type: runType,
      }) as Json;
      const runId = Number(run?.run_id ?? 0);
      if (!runId) throw new Error("sync_run_start_failed");

      const token = await getGoogleAccessToken(credentials);
      let claimed = 0;
      let delivered = 0;
      let failed = 0;
      const maxBatches = mode === "initial" || mode === "reconcile" ? 5 : 1;
      for (let i = 0; i < maxBatches; i++) {
        const result = await processBatch(
          supabase,
          token,
          spreadsheetId,
          limit,
        );
        claimed += result.claimed;
        delivered += result.delivered;
        failed += result.failed;
        if (result.claimed < 1) break;
      }

      const queueStats = await workerCommand(supabase, "queue_stats") as Json;
      const remaining = Number(queueStats?.remaining ?? 0);
      const runStatus = failed > 0
        ? (delivered > 0 ? "partial" : "failed")
        : remaining > 0
        ? "partial"
        : "success";
      const finished = await workerCommand(supabase, "finish_run", {
        run_id: runId,
        status: runStatus,
        claimed,
        delivered,
        failed,
        details: { mode, seeded, remaining, limit },
      }) as Json;
      if (finished?.ok !== true) throw new Error("sync_run_save_failed");

      if (remaining === 0 && !config.last_initial_sync_at) {
        await workerCommand(supabase, "mark_initial_complete");
      }
      if (mode === "reconcile" && remaining === 0) {
        await workerCommand(supabase, "mark_reconcile_complete");
      }

      let statusSheetUpdated = false;
      let statusSheetSummary: {
        datasets: number;
        totalRows: number;
        failed: number;
        pending: number;
      } | null = null;
      let statusSheetWarning = "";
      try {
        statusSheetSummary = await updateStatusSheet(
          supabase,
          token,
          spreadsheetId,
        );
        statusSheetUpdated = true;
      } catch (statusError) {
        statusSheetWarning = safeMessage(statusError);
        console.warn(
          "Google Sheets status tab refresh failed:",
          statusSheetWarning,
        );
      }

      return json({
        success: failed === 0,
        mode,
        run_id: runId,
        seeded,
        claimed,
        delivered,
        failed,
        remaining,
        status: runStatus,
        status_sheet_updated: statusSheetUpdated,
        status_sheet_summary: statusSheetSummary,
        status_sheet_warning: statusSheetWarning || undefined,
      }, failed > 0 ? 207 : 200);
    } finally {
      try {
        await workerCommand(supabase, "release_lease", {
          owner_id: leaseOwner,
        });
      } catch (releaseError) {
        console.warn(
          "Google Sheets worker lease release failed:",
          safeMessage(releaseError),
        );
      }
    }
  } catch (error) {
    console.error("Google Sheets worker failed:", safeMessage(error));
    return json({ error: safeMessage(error) }, 500);
  }
});
