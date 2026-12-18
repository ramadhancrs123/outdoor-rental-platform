import { createClientId } from "@/lib/client-id";
import { supabase } from "@/app/providers/supabase/client";
import type {
  FinanceCapabilities,
  FinanceCorrectionResult,
  FinanceExpenseAnalysis,
  FinanceRetailAnalysis,
  FinanceHealth,
  FinanceReconciliationFindings,
  FinanceProductRevenueReport,
  FinanceReportPage,
  FinanceSummary,
  FinanceDashboardAnalytics,
  FinanceTransaction,
  FinanceUnitRevenueReport,
  FinanceCommandOptions,
  FinanceCommandResult,
  FinanceExpense,
  FinanceListFilters,
  FinancePeriod,
  FinancePayment,
  FinanceRentalPaymentSummary,
  FinanceReconciliationResult,
  FinanceAccount,
  FinanceAccountSummary,
  FinanceAccountMovement,
  FinanceSummaryCounts,
  FinanceTenantContext,
  RecordExpenseInput,
  FinanceOpeningBalanceInput,
  RecordPaymentInput,
} from "./types";
import { localDateTimeToUtcIso, sanitizeFinanceSearch } from "./utils";

type MembershipRow = { usaha_id: string; status: string; revoked_at: string | null };

const TRANSACTION_SELECT =
  "transaksi_keuangan_id,usaha_id,nomor_transaksi,jenis,arah,tanggal_transaksi,amount,currency_code,sumber_type,sumber_id,status,catatan,created_at,updated_at";
const PAYMENT_SELECT =
  "pembayaran_id,usaha_id,reservasi_id,penyewaan_id,transaksi_keuangan_id,nomor_pembayaran,jenis,metode,amount,currency_code,dibayar_at,dicatat_by_admin_id,reference_text,catatan,status,created_at,updated_at";
const EXPENSE_SELECT =
  "pengeluaran_id,usaha_id,transaksi_keuangan_id,pemasok_id,kategori_biaya,deskripsi,amount,currency_code,tanggal_pengeluaran,bukti_storage_path,created_at,updated_at";

export async function getKeuanganContext(): Promise<FinanceTenantContext> {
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
    .select("usaha_id,nama,status,timezone")
    .eq("usaha_id", rows[0].usaha_id)
    .eq("status", "active")
    .maybeSingle();
  if (usahaError) throw usahaError;
  if (!usaha) throw new Error("Usaha aktif tidak ditemukan.");

  return {
    akunAdminId: admin.akun_admin_id as string,
    usahaId: usaha.usaha_id as string,
    usahaNama: usaha.nama as string,
    timezone: (usaha.timezone as string) || "Asia/Jakarta",
  };
}

export async function getFinanceSummaryCounts(usahaId: string): Promise<FinanceSummaryCounts> {
  const [transactions, payments, expenses] = await Promise.all([
    supabase.from("transaksi_keuangan").select("*", { count: "exact", head: true }).eq("usaha_id", usahaId),
    supabase.from("pembayaran").select("*", { count: "exact", head: true }).eq("usaha_id", usahaId),
    supabase.from("pengeluaran").select("*", { count: "exact", head: true }).eq("usaha_id", usahaId),
  ]);
  if (transactions.error) throw transactions.error;
  if (payments.error) throw payments.error;
  if (expenses.error) throw expenses.error;
  return {
    transaction_count: transactions.count ?? 0,
    payment_count: payments.count ?? 0,
    expense_count: expenses.count ?? 0,
  };
}

async function findPaymentTransactionIds(usahaId: string, term: string) {
  const pattern = "%" + term + "%";
  const [{ data: transactions, error: transactionError }, { data: payments, error: paymentError }] =
    await Promise.all([
      supabase.from("transaksi_keuangan").select("transaksi_keuangan_id").eq("usaha_id", usahaId).or("nomor_transaksi.ilike." + pattern + ",catatan.ilike." + pattern).limit(100),
      supabase.from("pembayaran").select("transaksi_keuangan_id").eq("usaha_id", usahaId).or("nomor_pembayaran.ilike." + pattern + ",reference_text.ilike." + pattern + ",catatan.ilike." + pattern).limit(100),
    ]);
  if (transactionError) throw transactionError;
  if (paymentError) throw paymentError;
  return Array.from(
    new Set([
      ...(transactions ?? []).map((row) => row.transaksi_keuangan_id as string),
      ...(payments ?? []).map((row) => row.transaksi_keuangan_id as string),
    ]),
  );
}

async function resolvePaymentSourceLabels(usahaId: string, rows: Array<FinancePayment>) {
  const reservationIds = Array.from(new Set(rows.map((row) => row.reservasi_id).filter((id): id is string => Boolean(id))));
  const rentalIds = Array.from(new Set(rows.map((row) => row.penyewaan_id).filter((id): id is string => Boolean(id))));
  const [reservations, rentals] = await Promise.all([
    reservationIds.length
      ? supabase.from("reservasi").select("reservasi_id,nomor_reservasi").eq("usaha_id", usahaId).in("reservasi_id", reservationIds)
      : Promise.resolve({ data: [], error: null }),
    rentalIds.length
      ? supabase.from("penyewaan").select("penyewaan_id,nomor_penyewaan").eq("usaha_id", usahaId).in("penyewaan_id", rentalIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (reservations.error) throw reservations.error;
  if (rentals.error) throw rentals.error;
  const reservationMap = new Map((reservations.data ?? []).map((row) => [row.reservasi_id as string, row.nomor_reservasi as string]));
  const rentalMap = new Map((rentals.data ?? []).map((row) => [row.penyewaan_id as string, row.nomor_penyewaan as string]));
  return rows.map((row) => ({
    ...row,
    source_label: row.reservasi_id
      ? "Reservasi " + (reservationMap.get(row.reservasi_id) ?? row.reservasi_id)
      : row.penyewaan_id
        ? "Penyewaan " + (rentalMap.get(row.penyewaan_id) ?? row.penyewaan_id)
        : "Sumber tidak ditautkan",
  }));
}

export async function resolveExpenseRelations(usahaId: string, rows: Array<FinanceExpense>) {
  const transactionIds = Array.from(new Set(rows.map((row) => row.transaksi_keuangan_id)));
  const supplierIds = Array.from(new Set(rows.map((row) => row.pemasok_id).filter((id): id is string => Boolean(id))));
  const [transactions, suppliers] = await Promise.all([
    transactionIds.length
      ? supabase.from("transaksi_keuangan")
          .select("transaksi_keuangan_id,nomor_transaksi,sumber_type,sumber_id,tanggal_transaksi")
          .eq("usaha_id", usahaId)
          .in("transaksi_keuangan_id", transactionIds)
      : Promise.resolve({ data: [], error: null }),
    supplierIds.length
      ? supabase.from("pemasok").select("pemasok_id,nama").eq("usaha_id", usahaId).in("pemasok_id", supplierIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (transactions.error) throw transactions.error;
  if (suppliers.error) throw suppliers.error;
  const transactionMap = new Map(
    (transactions.data ?? []).map((row) => [
      row.transaksi_keuangan_id as string,
      {
        nomor: row.nomor_transaksi as string,
        sourceType: (row.sumber_type as string | null) ?? null,
        sourceId: (row.sumber_id as string | null) ?? null,
        transactionDate: (row.tanggal_transaksi as string | null) ?? null,
      },
    ]),
  );
  const supplierMap = new Map((suppliers.data ?? []).map((row) => [row.pemasok_id as string, row.nama as string]));
  return rows.map((row) => {
    const transaction = transactionMap.get(row.transaksi_keuangan_id);
    return {
      ...row,
      nomor_transaksi: transaction?.nomor ?? null,
      source_type: transaction?.sourceType ?? null,
      source_id: transaction?.sourceId ?? null,
      transaction_date: transaction?.transactionDate ?? null,
      pemasok_nama: row.pemasok_id ? supplierMap.get(row.pemasok_id) ?? null : null,
    };
  });
}

export async function listTransactions(usahaId: string, filters: FinanceListFilters) {
  const start = Math.max(0, filters.page - 1) * filters.pageSize;
  const end = start + filters.pageSize - 1;
  let query = supabase.from("transaksi_keuangan").select(TRANSACTION_SELECT, { count: "exact" }).eq("usaha_id", usahaId);
  const term = sanitizeFinanceSearch(filters.search);
  if (term) {
    const pattern = "*" + term + "*";
    query = query.or("nomor_transaksi.ilike." + pattern + ",sumber_type.ilike." + pattern + ",catatan.ilike." + pattern);
  }
  query = query.order("tanggal_transaksi", { ascending: false }).order("nomor_transaksi", { ascending: false }).range(start, end);
  const { data, error, count } = await query;
  if (error) throw error;
  return { transactions: (data ?? []) as FinanceTransaction[], total: count ?? 0 };
}

export async function listPayments(usahaId: string, filters: FinanceListFilters) {
  const start = Math.max(0, filters.page - 1) * filters.pageSize;
  const end = start + filters.pageSize - 1;
  const term = sanitizeFinanceSearch(filters.search);
  let query = supabase.from("pembayaran").select(PAYMENT_SELECT, { count: "exact" }).eq("usaha_id", usahaId);
  if (term) {
    const transactionIds = await findPaymentTransactionIds(usahaId, term);
    const pattern = "*" + term + "*";
    const clauses = [
      "nomor_pembayaran.ilike." + pattern,
      "jenis.ilike." + pattern,
      "metode.ilike." + pattern,
      "reference_text.ilike." + pattern,
    ];
    if (transactionIds.length) clauses.push("transaksi_keuangan_id.in.(" + transactionIds.join(",") + ")");
    query = query.or(clauses.join(","));
  }
  query = query.order("dibayar_at", { ascending: false }).order("nomor_pembayaran", { ascending: false }).range(start, end);
  const { data, error, count } = await query;
  if (error) throw error;
  const rows = (data ?? []) as FinancePayment[];
  return { payments: await resolvePaymentSourceLabels(usahaId, rows), total: count ?? 0 };
}

export async function getRentalPaymentSummary(
  usahaId: string,
  penyewaanId: string,
  rentalTotal: number,
): Promise<FinanceRentalPaymentSummary> {
  const { data, error } = await supabase
    .from("pembayaran")
    .select(PAYMENT_SELECT)
    .eq("usaha_id", usahaId)
    .eq("penyewaan_id", penyewaanId)
    .eq("status", "recorded")
    .order("dibayar_at", { ascending: false });
  if (error) throw error;

  const payments = (data ?? []) as FinancePayment[];
  const recordedPaymentTotal = payments.reduce((sum, payment) => sum + Number(payment.amount ?? 0), 0);
  return {
    totalRental: Math.max(0, Number(rentalTotal) || 0),
    recordedPaymentTotal,
    paymentCount: payments.length,
    payments,
  };
}

export async function listExpenses(usahaId: string, filters: FinanceListFilters) {
  const start = Math.max(0, filters.page - 1) * filters.pageSize;
  const end = start + filters.pageSize - 1;
  let query = supabase.from("pengeluaran").select(EXPENSE_SELECT, { count: "exact" }).eq("usaha_id", usahaId);
  const term = sanitizeFinanceSearch(filters.search);
  if (term) {
    const pattern = "*" + term + "*";
    query = query.or("deskripsi.ilike." + pattern + ",kategori_biaya.ilike." + pattern);
  }
  query = query.order("tanggal_pengeluaran", { ascending: false }).order("created_at", { ascending: false }).range(start, end);
  const { data, error, count } = await query;
  if (error) throw error;
  const rows = (data ?? []) as FinanceExpense[];
  return { expenses: await resolveExpenseRelations(usahaId, rows), total: count ?? 0 };
}

export async function getTransaction(usahaId: string, id: string) {
  const { data, error } = await supabase
    .from("transaksi_keuangan")
    .select(TRANSACTION_SELECT)
    .eq("usaha_id", usahaId)
    .eq("transaksi_keuangan_id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Transaksi keuangan tidak ditemukan dalam Usaha aktif.");

  const transaction = data as FinanceTransaction;
  if (transaction.jenis !== "transfer") return transaction;

  const { data: transferRow, error: transferError } = await supabase
    .from("transfer_akun_keuangan")
    .select("transfer_akun_keuangan_id,dari_akun_keuangan_id,ke_akun_keuangan_id,amount,mata_uang,dipindahkan_at,catatan,status")
    .eq("usaha_id", usahaId)
    .eq("transaksi_keuangan_id", id)
    .maybeSingle();
  if (transferError) throw transferError;
  if (!transferRow) return { ...transaction, transfer: null };

  const accountIds = [transferRow.dari_akun_keuangan_id, transferRow.ke_akun_keuangan_id];
  const { data: accountRows, error: accountError } = await supabase
    .from("akun_keuangan")
    .select("akun_keuangan_id,nama_akun")
    .eq("usaha_id", usahaId)
    .in("akun_keuangan_id", accountIds);
  if (accountError) throw accountError;

  const accountNames = new Map((accountRows ?? []).map((row) => [
    String(row.akun_keuangan_id),
    String(row.nama_akun),
  ]));

  return {
    ...transaction,
    transfer: {
      transfer_id: String(transferRow.transfer_akun_keuangan_id),
      source_account_id: String(transferRow.dari_akun_keuangan_id),
      source_account_name: accountNames.get(String(transferRow.dari_akun_keuangan_id)) ?? "Akun sumber",
      target_account_id: String(transferRow.ke_akun_keuangan_id),
      target_account_name: accountNames.get(String(transferRow.ke_akun_keuangan_id)) ?? "Akun tujuan",
      amount: Number(transferRow.amount),
      currency_code: String(transferRow.mata_uang),
      transferred_at: String(transferRow.dipindahkan_at),
      note: transferRow.catatan ? String(transferRow.catatan) : null,
      status: String(transferRow.status),
    },
  };
}

export async function getPayment(usahaId: string, id: string) {
  const { data, error } = await supabase.from("pembayaran").select(PAYMENT_SELECT).eq("usaha_id", usahaId).eq("pembayaran_id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Pembayaran tidak ditemukan dalam Usaha aktif.");
  const rows = await resolvePaymentSourceLabels(usahaId, [data as FinancePayment]);
  return rows[0];
}

export async function getExpense(usahaId: string, id: string) {
  const { data, error } = await supabase.from("pengeluaran").select(EXPENSE_SELECT).eq("usaha_id", usahaId).eq("pengeluaran_id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Pengeluaran tidak ditemukan dalam Usaha aktif.");
  const rows = await resolveExpenseRelations(usahaId, [data as FinanceExpense]);
  return rows[0];
}

export function getFinanceCapabilities(): FinanceCapabilities {
  return {
    read: true,
    mutation: true,
    reason:
      "Pencatatan Keuangan diproses oleh sistem dengan validasi Usaha aktif, pemeriksaan data, pencatatan pembayaran/pengeluaran dan transaksi keuangan, audit, serta pemeriksaan ulang hasil tindakan.",
  };
}


function newFinanceCommandRequestId() {
  return createClientId();
}

function assertFinanceRpcResult<T>(data: T | null, error: unknown, label: string): T {
  if (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${label}: ${message}`);
  }
  if (data == null) throw new Error(`${label}: server tidak mengembalikan hasil command.`);
  return data;
}

function normalizeFinancePeriod<T>(data: T): T & FinancePeriod {
  const record = data as T & { period?: FinancePeriod };
  if (!record.period) return record as T & FinancePeriod;
  return { ...record, ...record.period };
}

export async function getFinanceAccountSummary(usahaId: string): Promise<FinanceAccountSummary> {
  const { data, error } = await supabase.rpc("finance_account_summary", { p_usaha_id: usahaId });
  if (error) throw error;
  const payload = (data ?? {}) as Partial<FinanceAccountSummary>;
  const accounts = (payload.accounts ?? []) as FinanceAccount[];

  // Role metadata is part of the live account model. Merge it explicitly so
  // a legacy RPC response can never make stakeholder balances look operational.
  const { data: roleRows, error: roleError } = await supabase
    .from("akun_keuangan")
    .select("akun_keuangan_id,fungsi_akun,investor_id,pengelola_akun_admin_id")
    .eq("usaha_id", usahaId);
  if (roleError) throw roleError;
  const roleByAccount = new Map((roleRows ?? []).map((row) => [row.akun_keuangan_id, row]));
  const enriched = accounts.map((account) => ({
    ...account,
    fungsi_akun: roleByAccount.get(account.akun_keuangan_id)?.fungsi_akun ?? "unknown",
    investor_id: roleByAccount.get(account.akun_keuangan_id)?.investor_id ?? null,
    pengelola_akun_admin_id: roleByAccount.get(account.akun_keuangan_id)?.pengelola_akun_admin_id ?? null,
  }));
  const operational = enriched.filter((account) => account.fungsi_akun === "operasional");
  const sum = (pick: (account: FinanceAccount) => number) => operational.reduce((total, account) => total + pick(account), 0);

  return {
    accounts: enriched,
    totals: {
      saldo: sum((account) => Number(account.saldo) || 0),
      saldo_awal: sum((account) => Number(account.saldo_awal) || 0),
      uang_masuk: sum((account) => Number(account.uang_masuk) || 0),
      uang_keluar: sum((account) => Number(account.uang_keluar) || 0),
    },
  };
}

export async function listFinanceAccounts(usahaId: string): Promise<FinanceAccount[]> {
  const summary = await getFinanceAccountSummary(usahaId);
  return summary.accounts
    .filter((account) => account.status === "active" && account.fungsi_akun === "operasional" && account.mata_uang === "IDR")
    .sort((a, b) => a.nama_akun.localeCompare(b.nama_akun, "id"));
}

export async function getFinanceAccountDetail(
  usahaId: string,
  akunKeuanganId: string,
): Promise<{ account: FinanceAccount; movements: FinanceAccountMovement[] }> {
  const summary = await getFinanceAccountSummary(usahaId);
  const account = summary.accounts.find((item) => item.akun_keuangan_id === akunKeuanganId);
  if (!account || !["operasional", "investor", "pengelola"].includes(account.fungsi_akun ?? "")) {
    throw new Error("Akun uang tidak ditemukan dalam Usaha aktif.");
  }

  const { data: movementRows, error: movementError } = await supabase
    .from("pergerakan_akun_keuangan")
    .select("pergerakan_akun_keuangan_id,akun_keuangan_id,transaksi_keuangan_id,arah,amount,mata_uang,terjadi_at,sumber_type,sumber_id,status,dicatat_by_admin_id,dicatat_by_investor_id,request_id,catatan")
    .eq("usaha_id", usahaId)
    .eq("akun_keuangan_id", akunKeuanganId)
    .order("terjadi_at", { ascending: false })
    .limit(100);
  if (movementError) throw movementError;

  const movements = (movementRows ?? []) as FinanceAccountMovement[];
  const transactionIds = Array.from(new Set(movements.map((movement) => movement.transaksi_keuangan_id)));
  const [transactionsResult, paymentsResult, salePaymentsResult, expensesResult, transfersResult] = await Promise.all([
    transactionIds.length
      ? supabase.from("transaksi_keuangan")
        .select("transaksi_keuangan_id,nomor_transaksi,jenis,status")
        .eq("usaha_id", usahaId)
        .in("transaksi_keuangan_id", transactionIds)
      : Promise.resolve({ data: [], error: null }),
    transactionIds.length
      ? supabase.from("pembayaran")
        .select("pembayaran_id,transaksi_keuangan_id,nomor_pembayaran,jenis,metode,penyewaan_id")
        .eq("usaha_id", usahaId)
        .in("transaksi_keuangan_id", transactionIds)
      : Promise.resolve({ data: [], error: null }),
    transactionIds.length
      ? supabase.from("penjualan_pembayaran")
        .select("penjualan_pembayaran_id,penjualan_id,transaksi_keuangan_id,nomor_pembayaran,metode")
        .eq("usaha_id", usahaId)
        .in("transaksi_keuangan_id", transactionIds)
      : Promise.resolve({ data: [], error: null }),
    transactionIds.length
      ? supabase.from("pengeluaran")
        .select("pengeluaran_id,transaksi_keuangan_id,kategori_biaya,deskripsi")
        .eq("usaha_id", usahaId)
        .in("transaksi_keuangan_id", transactionIds)
      : Promise.resolve({ data: [], error: null }),
    transactionIds.length
      ? supabase.from("transfer_akun_keuangan")
        .select("transfer_akun_keuangan_id,transaksi_keuangan_id,dari_akun_keuangan_id,ke_akun_keuangan_id,catatan,status")
        .eq("usaha_id", usahaId)
        .in("transaksi_keuangan_id", transactionIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (transactionsResult.error) throw transactionsResult.error;
  if (paymentsResult.error) throw paymentsResult.error;
  if (salePaymentsResult.error) throw salePaymentsResult.error;
  if (expensesResult.error) throw expensesResult.error;
  if (transfersResult.error) throw transfersResult.error;

  const transactionMap = new Map((transactionsResult.data ?? []).map((row) => [String(row.transaksi_keuangan_id), row]));
  const paymentRows = (paymentsResult.data ?? []) as Array<Record<string, unknown>>;
  const paymentMap = new Map(paymentRows.map((row) => [String(row.transaksi_keuangan_id), row]));
  const salePaymentRows = (salePaymentsResult.data ?? []) as Array<Record<string, unknown>>;
  const salePaymentMap = new Map(salePaymentRows.map((row) => [String(row.transaksi_keuangan_id), row]));
  const saleIds = Array.from(new Set(salePaymentRows.map((row) => row.penjualan_id).filter((id): id is string => typeof id === "string")));
  const salesResult = saleIds.length
    ? await supabase.from("penjualan").select("penjualan_id,nomor_penjualan").eq("usaha_id",usahaId).in("penjualan_id",saleIds)
    : { data: [], error: null };
  if (salesResult.error) throw salesResult.error;
  const saleMap = new Map((salesResult.data ?? []).map((row) => [String(row.penjualan_id),String(row.nomor_penjualan)]));
  const expenseRows = (expensesResult.data ?? []) as Array<Record<string, unknown>>;
  const expenseMap = new Map(expenseRows.map((row) => [String(row.transaksi_keuangan_id), row]));
  const transferRows = (transfersResult.data ?? []) as Array<Record<string, unknown>>;
  const transferMap = new Map(transferRows.map((row) => [String(row.transaksi_keuangan_id), row]));
  const accountNameMap = new Map(summary.accounts.map((item) => [item.akun_keuangan_id, item.nama_akun]));

  const rentalIds = Array.from(new Set(paymentRows.map((row) => row.penyewaan_id).filter((id): id is string => typeof id === "string")));
  const rentalsResult = rentalIds.length
    ? await supabase.from("penyewaan").select("penyewaan_id,nomor_penyewaan").eq("usaha_id", usahaId).in("penyewaan_id", rentalIds)
    : { data: [], error: null };
  if (rentalsResult.error) throw rentalsResult.error;
  const rentalMap = new Map((rentalsResult.data ?? []).map((row) => [String(row.penyewaan_id), String(row.nomor_penyewaan)]));

  return {
    account,
    movements: movements.map((movement) => {
      const transaction = transactionMap.get(movement.transaksi_keuangan_id);
      const payment = paymentMap.get(movement.transaksi_keuangan_id);
      const salePayment = salePaymentMap.get(movement.transaksi_keuangan_id);
      const expense = expenseMap.get(movement.transaksi_keuangan_id);
      const transfer = transferMap.get(movement.transaksi_keuangan_id);
      const transferFromId = transfer ? String(transfer.dari_akun_keuangan_id) : null;
      const transferToId = transfer ? String(transfer.ke_akun_keuangan_id) : null;
      return {
        ...movement,
        transfer_id: transfer ? String(transfer.transfer_akun_keuangan_id) : null,
        transfer_from_account_id: transferFromId,
        transfer_to_account_id: transferToId,
        transfer_from_account_name: transferFromId ? accountNameMap.get(transferFromId) ?? "Akun sumber" : null,
        transfer_to_account_name: transferToId ? accountNameMap.get(transferToId) ?? "Akun tujuan" : null,
        transfer_note: transfer?.catatan ? String(transfer.catatan) : null,
        transaksi_nomor: transaction ? String(transaction.nomor_transaksi) : null,
        transaksi_jenis: transaction ? String(transaction.jenis) : null,
        transaksi_status: transaction ? String(transaction.status) : null,
        payment_id: payment ? String(payment.pembayaran_id) : null,
        payment_number: payment ? String(payment.nomor_pembayaran) : salePayment ? String(salePayment.nomor_pembayaran) : null,
        payment_type: payment ? String(payment.jenis) : salePayment ? "pembayaran_penjualan" : null,
        payment_method: payment ? String(payment.metode) : salePayment ? String(salePayment.metode) : null,
        rental_id: payment?.penyewaan_id ? String(payment.penyewaan_id) : null,
        rental_number: payment?.penyewaan_id ? rentalMap.get(String(payment.penyewaan_id)) ?? null : null,
        sale_id: salePayment?.penjualan_id ? String(salePayment.penjualan_id) : null,
        sale_number: salePayment?.penjualan_id ? saleMap.get(String(salePayment.penjualan_id)) ?? null : null,
        expense_id: expense ? String(expense.pengeluaran_id) : null,
        expense_category: expense ? String(expense.kategori_biaya) : null,
        expense_description: expense ? String(expense.deskripsi) : null,
      };
    }),
  };
}

export async function createFinanceAccount(
  usahaId: string,
  input: { kodeAkun: string; namaAkun: string; jenisAkun: FinanceAccount["jenis_akun"]; mataUang?: string; catatan?: string | null },
): Promise<Record<string, unknown>> {
  if (!input.kodeAkun.trim()) throw new Error("Kode akun wajib diisi.");
  if (!input.namaAkun.trim()) throw new Error("Nama akun wajib diisi.");
  const { data, error } = await supabase.rpc("command_create_akun_keuangan", {
    p_usaha_id: usahaId,
    p_kode_akun: input.kodeAkun.trim(),
    p_nama_akun: input.namaAkun.trim(),
    p_jenis_akun: input.jenisAkun,
    p_mata_uang: (input.mataUang ?? "IDR").trim().toUpperCase(),
    p_catatan: input.catatan?.trim() || null,
    p_idempotency_key: `create-finance-account-${createClientId()}`,
    p_request_id: createClientId(),
  });
  return assertFinanceRpcResult(data as Record<string, unknown> | null, error, "Pembuatan akun keuangan");
}

export async function setFinanceOpeningBalance(
  usahaId: string,
  input: FinanceOpeningBalanceInput,
  options: FinanceCommandOptions = {},
): Promise<Record<string, unknown>> {
  if (!Number.isFinite(input.nominal) || input.nominal < 0) throw new Error("Nominal saldo awal tidak valid.");
  if (!input.tanggalSaldoAwal) throw new Error("Tanggal saldo awal wajib diisi.");
  const { data, error } = await supabase.rpc("command_set_saldo_awal_akun", {
    p_usaha_id: usahaId,
    p_akun_keuangan_id: input.akunKeuanganId,
    p_nominal: input.nominal,
    p_tanggal_saldo_awal: input.tanggalSaldoAwal,
    p_catatan: input.catatan?.trim() || null,
    p_idempotency_key: options.idempotencyKey ?? `set-opening-balance-${createClientId()}`,
    p_request_id: options.requestId ?? createClientId(),
  });
  return assertFinanceRpcResult(data as Record<string, unknown> | null, error, "Penempatan saldo awal");
}

export async function recordPayment(
  usahaId: string,
  input: RecordPaymentInput,
  options: FinanceCommandOptions = {},
): Promise<FinanceCommandResult> {
  const reservasiId = input.reservasiId?.trim() || null;
  const penyewaanId = input.penyewaanId?.trim() || null;
  if (!reservasiId && !penyewaanId) throw new Error("Pembayaran harus terhubung ke reservasi atau penyewaan.");
  if (reservasiId && penyewaanId) throw new Error("Pilih satu sumber pembayaran: reservasi atau penyewaan.");
  if (!input.akunKeuanganId?.trim()) throw new Error("Akun penerima pembayaran wajib dipilih.");
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error("Nominal pembayaran harus lebih dari 0.");
  if (input.dibayarAt && !options.businessTimezone) throw new Error("Timezone Usaha wajib disertakan untuk waktu pembayaran.");
  const paidAt = input.dibayarAt ? localDateTimeToUtcIso(input.dibayarAt, options.businessTimezone!) : null;

  const { data, error } = await supabase.rpc("command_record_payment_with_account", {
    p_usaha_id: usahaId,
    p_reservasi_id: reservasiId,
    p_penyewaan_id: penyewaanId,
    p_akun_keuangan_id: input.akunKeuanganId,
    p_jenis: input.jenis,
    p_metode: input.metode,
    p_amount: input.amount,
    p_dibayar_at: paidAt,
    p_reference_text: input.referenceText?.trim() || null,
    p_catatan: input.catatan?.trim() || null,
    p_idempotency_key: options.idempotencyKey ?? `record-payment-${createClientId()}`,
    p_request_id: options.requestId ?? newFinanceCommandRequestId(),
  });
  return assertFinanceRpcResult(data as FinanceCommandResult | null, error, "Pencatatan pembayaran");
}

export async function reconcilePaymentCommand(
  usahaId: string,
  idempotencyKey: string,
): Promise<FinanceReconciliationResult> {
  const { data, error } = await supabase.rpc("reconcile_finance_command", {
    p_usaha_id: usahaId,
    p_idempotency_key: idempotencyKey,
    p_command_name: "record_payment_with_account",
  });
  return assertFinanceRpcResult(data as FinanceReconciliationResult | null, error, "Rekonsiliasi pembayaran");
}

export async function recordExpense(
  usahaId: string,
  input: RecordExpenseInput,
  options: FinanceCommandOptions = {},
): Promise<FinanceCommandResult> {
  const sourceType = input.sourceType;
  const sourceId = input.sourceId?.trim() || null;
  if ((sourceType === "purchase" || sourceType === "maintenance") && !sourceId) {
    throw new Error("Pilih sumber Pembelian atau Perawatan sebelum mencatat pengeluaran.");
  }
  if (sourceType === "operational" || sourceType === "other" || sourceType === "manual") {
    if (sourceId) throw new Error("Source ID tidak digunakan untuk pengeluaran manual/operasional.");
  }
  if (!input.kategoriBiaya.trim()) throw new Error("Kategori biaya wajib diisi.");
  if (!input.deskripsi.trim()) throw new Error("Deskripsi pengeluaran wajib diisi.");
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error("Nominal pengeluaran harus lebih dari 0.");

  const { data, error } = await supabase.rpc("command_record_expense", {
    p_usaha_id: usahaId,
    p_source_type: sourceType,
    p_source_id: sourceId,
    p_pemasok_id: input.pemasokId?.trim() || null,
    p_kategori_biaya: input.kategoriBiaya.trim(),
    p_deskripsi: input.deskripsi.trim(),
    p_amount: input.amount,
    p_tanggal_pengeluaran: input.tanggalPengeluaran ?? null,
    p_bukti_storage_path: input.buktiStoragePath?.trim() || null,
    p_catatan: input.catatan?.trim() || null,
    p_idempotency_key: options.idempotencyKey ?? `record-expense-${createClientId()}`,
    p_request_id: options.requestId ?? newFinanceCommandRequestId(),
  });
  return assertFinanceRpcResult(data as FinanceCommandResult | null, error, "Pencatatan pengeluaran");
}

export async function recordExpenseWithFinanceCashout(
  usahaId: string,
  input: RecordExpenseInput,
  options: FinanceCommandOptions = {},
): Promise<FinanceCommandResult> {
  if (!["purchase", "operational", "other", "manual"].includes(input.sourceType)) {
    throw new Error("Cash out satu-langkah hanya digunakan untuk Pembelian, Operasional, Lainnya, atau Manual.");
  }

  const sourceId = input.sourceId?.trim() || null;
  if (input.sourceType === "purchase" && !sourceId) {
    throw new Error("Pilih pembelian yang akan diselesaikan.");
  }
  if (input.sourceType !== "purchase" && sourceId) {
    throw new Error("Source ID hanya digunakan untuk pembayaran pembelian.");
  }
  if (!input.kategoriBiaya.trim()) throw new Error("Kategori biaya wajib diisi.");
  if (!input.deskripsi.trim()) throw new Error("Deskripsi pengeluaran wajib diisi.");
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error("Nominal pengeluaran harus lebih dari 0.");

  const allocations = (input.allocations ?? []).map((item) => ({
    akun_keuangan_id: item.akunKeuanganId.trim(),
    amount: Number(item.amount),
  }));
  if (allocations.length === 0) throw new Error("Pilih minimal satu akun uang untuk cash out pengeluaran.");
  if (allocations.some((item) => !item.akun_keuangan_id || !Number.isFinite(item.amount) || item.amount <= 0)) {
    throw new Error("Setiap alokasi akun harus memiliki akun dan nominal lebih dari 0.");
  }
  if (new Set(allocations.map((item) => item.akun_keuangan_id)).size !== allocations.length) {
    throw new Error("Akun uang tidak boleh dipilih lebih dari satu kali dalam satu pengeluaran.");
  }
  const allocationTotal = allocations.reduce((sum, item) => sum + item.amount, 0);
  if (Math.abs(allocationTotal - input.amount) > 0.000001) {
    throw new Error("Total alokasi akun harus sama dengan nominal pengeluaran.");
  }

  const { data, error } = await supabase.rpc("command_record_expense_with_finance_cashout", {
    p_usaha_id: usahaId,
    p_source_type: input.sourceType,
    p_source_id: sourceId,
    p_pemasok_id: input.pemasokId?.trim() || null,
    p_kategori_biaya: input.kategoriBiaya.trim(),
    p_deskripsi: input.deskripsi.trim(),
    p_amount: input.amount,
    p_tanggal_pengeluaran: input.tanggalPengeluaran ?? null,
    p_bukti_storage_path: input.buktiStoragePath?.trim() || null,
    p_catatan: input.catatan?.trim() || null,
    p_allocations: allocations,
    p_idempotency_key: options.idempotencyKey ?? `record-expense-cashout-${createClientId()}`,
    p_request_id: options.requestId ?? newFinanceCommandRequestId(),
  });

  return assertFinanceRpcResult(data as FinanceCommandResult | null, error, "Pencatatan pengeluaran & cash out");
}

export async function reconcileExpenseCashoutCommand(
  usahaId: string,
  idempotencyKey: string,
): Promise<FinanceReconciliationResult> {
  const { data, error } = await supabase.rpc("command_reconcile_expense_with_finance_cashout", {
    p_usaha_id: usahaId,
    p_idempotency_key: idempotencyKey,
  });
  return assertFinanceRpcResult(data as FinanceReconciliationResult | null, error, "Rekonsiliasi pengeluaran & cash out");
}

export async function reconcileExpenseCommand(
  usahaId: string,
  idempotencyKey: string,
): Promise<FinanceReconciliationResult> {
  const { data, error } = await supabase.rpc("command_reconcile_expense", {
    p_usaha_id: usahaId,
    p_idempotency_key: idempotencyKey,
  });
  return assertFinanceRpcResult(data as FinanceReconciliationResult | null, error, "Rekonsiliasi pengeluaran");
}

export async function searchFinanceSources(usahaId: string, type: "reservation" | "rental", search = "") {
  const pattern = "%" + sanitizeFinanceSearch(search) + "%";
  if (type === "reservation") {
    let query = supabase.from("reservasi")
      .select("reservasi_id,nomor_reservasi,penyewa_id,mulai_reservasi,selesai_reservasi,status")
      .eq("usaha_id", usahaId)
      .order("mulai_reservasi", { ascending: false })
      .limit(12);
    if (search.trim()) query = query.ilike("nomor_reservasi", pattern);
    const { data, error } = await query;
    if (error) throw error;
    const ids = Array.from(new Set((data ?? []).map((row) => row.penyewa_id as string)));
    const { data: renters, error: renterError } = ids.length
      ? await supabase.from("penyewa").select("penyewa_id,nama_lengkap").eq("usaha_id", usahaId).in("penyewa_id", ids)
      : { data: [], error: null };
    if (renterError) throw renterError;
    const renterMap = new Map((renters ?? []).map((row) => [row.penyewa_id as string, row.nama_lengkap as string]));
    return (data ?? []).map((row) => ({
      id: row.reservasi_id as string,
      number: row.nomor_reservasi as string,
      renterName: renterMap.get(row.penyewa_id as string) ?? null,
      period: row.mulai_reservasi && row.selesai_reservasi ? formatPickerPeriod(String(row.mulai_reservasi), String(row.selesai_reservasi)) : null,
      meta: row.status ? "Status " + String(row.status) : null,
      type: "reservation" as const,
    }));
  }

  let query = supabase.from("penyewaan")
    .select("penyewaan_id,nomor_penyewaan,penyewa_id,jadwal_mulai,jadwal_kembali,status")
    .eq("usaha_id", usahaId)
    .order("jadwal_mulai", { ascending: false })
    .limit(12);
  if (search.trim()) query = query.ilike("nomor_penyewaan", pattern);
  const { data, error } = await query;
  if (error) throw error;
  const ids = Array.from(new Set((data ?? []).map((row) => row.penyewa_id as string)));
  const { data: renters, error: renterError } = ids.length
    ? await supabase.from("penyewa").select("penyewa_id,nama_lengkap").eq("usaha_id", usahaId).in("penyewa_id", ids)
    : { data: [], error: null };
  if (renterError) throw renterError;
  const renterMap = new Map((renters ?? []).map((row) => [row.penyewa_id as string, row.nama_lengkap as string]));
  return (data ?? []).map((row) => ({
    id: row.penyewaan_id as string,
    number: row.nomor_penyewaan as string,
    renterName: renterMap.get(row.penyewa_id as string) ?? null,
    period: row.jadwal_mulai && row.jadwal_kembali ? formatPickerPeriod(String(row.jadwal_mulai), String(row.jadwal_kembali)) : null,
    meta: row.status ? "Status " + String(row.status) : null,
    type: "rental" as const,
  }));
}

export async function listFinanceSuppliers(usahaId: string, search = "") {
  let query = supabase.from("pemasok").select("pemasok_id,nama").eq("usaha_id", usahaId).order("nama", { ascending: true }).limit(12);
  const clean = sanitizeFinanceSearch(search);
  if (clean) query = query.ilike("nama", "%" + clean + "%");
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((row) => ({ id: row.pemasok_id as string, name: row.nama as string }));
}

function formatPickerPeriod(start: string, end: string) {
  const fmt = new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "short", year: "numeric" });
  return fmt.format(new Date(start)) + " → " + fmt.format(new Date(end));
}


export async function getFinanceSummary(
  usahaId: string,
  startDate: string,
  endDateExclusive: string,
): Promise<FinanceSummary> {
  const { data, error } = await supabase.rpc("finance_summary", {
    p_usaha_id: usahaId,
    p_start_date: startDate,
    p_end_date: endDateExclusive,
  });
  return normalizeFinancePeriod(assertFinanceRpcResult(data as (FinanceSummary & { period?: FinancePeriod }) | null, error, "Ringkasan keuangan"));
}

export async function getFinanceDashboardAnalytics(
  usahaId: string,
  startDate: string,
  endDateExclusive: string,
): Promise<FinanceDashboardAnalytics> {
  const { data, error } = await supabase.rpc("finance_dashboard_analytics", {
    p_usaha_id: usahaId,
    p_start_date: startDate,
    p_end_date: endDateExclusive,
  });
  if (error) throw error;
  if (!data || typeof data !== "object") {
    throw new Error("Analisis dashboard belum tersedia.");
  }
  const result = normalizeFinancePeriod(
    data as FinanceDashboardAnalytics & { period?: FinancePeriod },
  ) as FinanceDashboardAnalytics;
  if (
    result.start_date !== startDate ||
    result.end_date_exclusive !== endDateExclusive ||
    !Array.isArray(result.cashflow) ||
    !Array.isArray(result.currencies) ||
    !Array.isArray(result.payment_summary) ||
    !Number.isInteger(result.total_transaction_count) ||
    result.total_transaction_count < 0 ||
    !result.promotions
  ) {
    throw new Error("Data analisis dashboard tidak konsisten dengan periode yang dipilih.");
  }
  return result;
}

export async function getFinanceTransactionPage(
  usahaId: string,
  startDate: string,
  endDateExclusive: string,
  limit = 50,
  offset = 0,
): Promise<FinanceReportPage<FinanceTransaction>> {
  const { data, error } = await supabase.rpc("finance_transaction_page", {
    p_usaha_id: usahaId,
    p_start_date: startDate,
    p_end_date: endDateExclusive,
    p_limit: limit,
    p_offset: offset,
  });
  return normalizeFinancePeriod(assertFinanceRpcResult(data as (FinanceReportPage<FinanceTransaction> & { period?: FinancePeriod }) | null, error, "Daftar transaksi keuangan"));
}

export async function getFinancePaymentPage(
  usahaId: string,
  startDate: string,
  endDateExclusive: string,
  limit = 50,
  offset = 0,
): Promise<FinanceReportPage<FinancePayment>> {
  const { data, error } = await supabase.rpc("finance_payment_page", {
    p_usaha_id: usahaId,
    p_start_date: startDate,
    p_end_date: endDateExclusive,
    p_limit: limit,
    p_offset: offset,
  });
  return normalizeFinancePeriod(assertFinanceRpcResult(data as (FinanceReportPage<FinancePayment> & { period?: FinancePeriod }) | null, error, "Daftar pembayaran keuangan"));
}

export async function getFinanceRetailAnalysis(
  usahaId: string,
  startDate: string,
  endDateExclusive: string,
  limit = 50,
): Promise<FinanceRetailAnalysis> {
  const { data, error } = await supabase.rpc("finance_retail_analysis", {
    p_usaha_id: usahaId,
    p_start_date: startDate,
    p_end_date: endDateExclusive,
    p_limit: limit,
  });
  return normalizeFinancePeriod(
    assertFinanceRpcResult(
      data as (FinanceRetailAnalysis & { period?: FinancePeriod }) | null,
      error,
      "Analisis retail",
    ),
  );
}

export async function getFinanceExpensePage(
  usahaId: string,
  startDate: string,
  endDateExclusive: string,
  limit = 50,
  offset = 0,
): Promise<FinanceReportPage<FinanceExpense>> {
  const { data, error } = await supabase.rpc("finance_expense_page", {
    p_usaha_id: usahaId,
    p_start_date: startDate,
    p_end_date: endDateExclusive,
    p_limit: limit,
    p_offset: offset,
  });
  return normalizeFinancePeriod(assertFinanceRpcResult(data as (FinanceReportPage<FinanceExpense> & { period?: FinancePeriod }) | null, error, "Daftar pengeluaran keuangan"));
}

export async function getFinanceExpenseAnalysis(
  usahaId: string,
  startDate: string,
  endDateExclusive: string,
): Promise<FinanceExpenseAnalysis> {
  const { data, error } = await supabase.rpc("finance_expense_analysis", {
    p_usaha_id: usahaId,
    p_start_date: startDate,
    p_end_date: endDateExclusive,
  });
  return normalizeFinancePeriod(assertFinanceRpcResult(data as (FinanceExpenseAnalysis & { period?: FinancePeriod }) | null, error, "Analisis pengeluaran"));
}

export async function getFinanceProductRevenue(
  usahaId: string,
  startDate: string,
  endDateExclusive: string,
): Promise<FinanceProductRevenueReport> {
  const { data, error } = await supabase.rpc("finance_recorded_income_by_product", {
    p_usaha_id: usahaId,
    p_start_date: startDate,
    p_end_date: endDateExclusive,
  });
  return normalizeFinancePeriod(assertFinanceRpcResult(data as (FinanceProductRevenueReport & { period?: FinancePeriod }) | null, error, "Pendapatan per produk"));
}

export async function getFinanceUnitRevenue(
  usahaId: string,
  startDate: string,
  endDateExclusive: string,
): Promise<FinanceUnitRevenueReport> {
  const { data, error } = await supabase.rpc("finance_recorded_income_by_unit", {
    p_usaha_id: usahaId,
    p_start_date: startDate,
    p_end_date: endDateExclusive,
  });
  return normalizeFinancePeriod(assertFinanceRpcResult(data as (FinanceUnitRevenueReport & { period?: FinancePeriod }) | null, error, "Pendapatan per unit"));
}

export async function getFinanceHealth(usahaId: string): Promise<FinanceHealth> {
  const { data, error } = await supabase.rpc("finance_reconciliation", { p_usaha_id: usahaId });
  return assertFinanceRpcResult(data as FinanceHealth | null, error, "Health check keuangan");
}

export async function getFinanceReconciliationFindings(
  usahaId: string,
  limit = 100,
): Promise<FinanceReconciliationFindings> {
  const { data, error } = await supabase.rpc("finance_reconciliation_findings", {
    p_usaha_id: usahaId,
    p_limit: limit,
  });
  return assertFinanceRpcResult(data as FinanceReconciliationFindings | null, error, "Temuan rekonsiliasi keuangan");
}

export async function correctPayment(
  usahaId: string,
  paymentId: string,
  action: "void" | "reversal",
  reason: string,
  options: FinanceCommandOptions = {},
): Promise<FinanceCorrectionResult> {
  if (reason.trim().length < 5) throw new Error("Alasan koreksi minimal 5 karakter.");
  const { data, error } = await supabase.rpc("command_correct_payment", {
    p_usaha_id: usahaId,
    p_pembayaran_id: paymentId,
    p_action_type: action,
    p_reason: reason.trim(),
    p_idempotency_key: options.idempotencyKey ?? `correct-payment-${createClientId()}`,
    p_request_id: options.requestId ?? newFinanceCommandRequestId(),
  });
  return assertFinanceRpcResult(data as FinanceCorrectionResult | null, error, "Koreksi pembayaran");
}

export async function correctExpense(
  usahaId: string,
  expenseId: string,
  action: "void" | "reversal",
  reason: string,
  options: FinanceCommandOptions = {},
): Promise<FinanceCorrectionResult> {
  if (reason.trim().length < 5) throw new Error("Alasan koreksi minimal 5 karakter.");
  const { data, error } = await supabase.rpc("command_correct_expense", {
    p_usaha_id: usahaId,
    p_pengeluaran_id: expenseId,
    p_action_type: action,
    p_reason: reason.trim(),
    p_idempotency_key: options.idempotencyKey ?? `correct-expense-${createClientId()}`,
    p_request_id: options.requestId ?? newFinanceCommandRequestId(),
  });
  return assertFinanceRpcResult(data as FinanceCorrectionResult | null, error, "Koreksi pengeluaran");
}

export async function listRentalConsequenceReviews(
  usahaId: string,
  penyewaanId: string,
): Promise<import("./types").RentalConsequenceReview[]> {
  const { data, error } = await supabase
    .from("evaluasi_konsekuensi_penyewaan")
    .select(
      "evaluasi_konsekuensi_id,usaha_id,penyewaan_id,penyewa_id,unit_barang_id,sumber_type,sumber_id,jenis_konsekuensi,pihak_tanggung_jawab,nominal_kandidat,nominal_disetujui,currency_code,status,alasan,catatan_review,reviewed_by_admin_id,reviewed_at,created_at,updated_at",
    )
    .eq("usaha_id", usahaId)
    .eq("penyewaan_id", penyewaanId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as import("./types").RentalConsequenceReview[];
}

export async function getOperationalCashPolicy(usahaId: string): Promise<import("./types").OperationalCashPolicy> {
  const { data, error } = await supabase.rpc("get_operational_cash_policy", {
    p_usaha_id: usahaId,
  });
  return assertFinanceRpcResult(
    data as import("./types").OperationalCashPolicy | null,
    error,
    "Pembacaan kebijakan kas operasional",
  );
}

export async function setOperationalCashReserve(input: {
  usahaId: string;
  reserveAmount: number;
  idempotencyKey: string;
  requestId: string;
}) {
  if (!Number.isFinite(input.reserveAmount) || input.reserveAmount < 0 || input.reserveAmount > 999999999999.99) {
    throw new Error("Saldo minimum harus berupa angka nol atau lebih.");
  }
  if (Math.round(input.reserveAmount * 100) !== input.reserveAmount * 100) {
    throw new Error("Saldo minimum maksimal memiliki dua angka desimal.");
  }
  const { data, error } = await supabase.rpc("command_set_operational_cash_reserve", {
    p_usaha_id: input.usahaId,
    p_reserve_amount: input.reserveAmount,
    p_idempotency_key: input.idempotencyKey,
    p_request_id: input.requestId,
  });
  return assertFinanceRpcResult(data as Record<string, unknown> | null, error, "Pengaturan saldo minimum");
}

export async function segregateStakeholderCash(input: {
  usahaId: string;
  sourceAccountId: string;
  targetAccountId: string;
  amount: number;
  movedAt?: string;
  note: string;
  idempotencyKey: string;
  requestId: string;
}): Promise<import("./types").StakeholderCashTransferResult> {
  if (!input.sourceAccountId || !input.targetAccountId || input.sourceAccountId === input.targetAccountId) {
    throw new Error("Akun sumber dan tujuan transfer harus berbeda.");
  }
  if (!Number.isFinite(input.amount) || input.amount <= 0 || input.amount > 999999999999.99) {
    throw new Error("Nominal transfer harus lebih dari nol.");
  }
  if (input.note.trim().length < 3) throw new Error("Catatan transfer minimal 3 karakter.");
  if (!input.idempotencyKey.trim() || !input.requestId.trim()) {
    throw new Error("Identitas permintaan transfer tidak lengkap.");
  }
  const { data, error } = await supabase.rpc("command_segregate_stakeholder_cash", {
    p_usaha_id: input.usahaId,
    p_stakeholder_type: "pengelola",
    p_source_account_id: input.sourceAccountId,
    p_target_account_id: input.targetAccountId,
    p_amount: input.amount,
    p_moved_at: input.movedAt ?? new Date().toISOString(),
    p_catatan: input.note.trim(),
    p_idempotency_key: input.idempotencyKey,
    p_request_id: input.requestId,
  });
  return assertFinanceRpcResult(
    data as import("./types").StakeholderCashTransferResult | null,
    error,
    "Transfer pribadi Pengelola",
  );
}
