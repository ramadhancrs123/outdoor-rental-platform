import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ArrowLeftRight, Building2, CircleDollarSign, ChevronRight, ShieldCheck, WalletCards } from "lucide-react";
import { Link } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { FinanceInfoPopover, FinanceShell } from "@/components/keuangan/finance-ui";
import {
  createFinanceAccount,
  getFinanceAccountSummary,
  getKeuanganContext,
  getOperationalCashPolicy,
  segregateStakeholderCash,
  setFinanceOpeningBalance,
  setOperationalCashReserve,
  useFinanceRealtime,
  type FinanceAccount,
} from "@/features/keuangan";
import { formatFinanceMoney, getSafeCashTransferLimit } from "@/features/keuangan/utils";
import { listInvestorAdminPrincipals, listInvestorAdminOperators, setFinanceAccountRole } from "@/features/investor";
import { createClientId } from "@/lib/client-id";
import { paths } from "@/routes/paths";

function accountTypeLabel(value: string) {
  if (value === "kas") return "Kas";
  if (value === "bank") return "Bank";
  if (value === "e_wallet") return "Dompet Digital";
  return "Lainnya";
}

export function FinanceAccountList() {
  useFinanceRealtime();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [accountCode, setAccountCode] = useState("");
  const [accountName, setAccountName] = useState("");
  const [accountType, setAccountType] = useState<FinanceAccount["jenis_akun"]>("kas");
  const [accountFunction, setAccountFunction] = useState<"operasional" | "investor" | "pengelola">("operasional");
  const [selectedInvestorId, setSelectedInvestorId] = useState("");
  const [selectedOperatorId, setSelectedOperatorId] = useState("");
  const [openingBalance, setOpeningBalance] = useState("");
  const [openingDate, setOpeningDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reserveDialogOpen, setReserveDialogOpen] = useState(false);
  const [reserveInput, setReserveInput] = useState("");
  const [reserveAttemptId, setReserveAttemptId] = useState(() => createClientId());
  const [transferDialogOpen, setTransferDialogOpen] = useState(false);
  const [transferSourceId, setTransferSourceId] = useState("");
  const [transferTargetId, setTransferTargetId] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const [transferNote, setTransferNote] = useState("");
  const [transferAttemptId, setTransferAttemptId] = useState(() => createClientId());
  const context = useQuery({ queryKey: ["keuangan", "context"], queryFn: getKeuanganContext, staleTime: 60_000 });
  const cashPolicy = useQuery({
    queryKey: ["keuangan", "operational-cash-policy", context.data?.usahaId],
    queryFn: () => getOperationalCashPolicy(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId),
    staleTime: 10_000,
  });
  const accounts = useQuery({
    queryKey: ["keuangan", "account-summary", context.data?.usahaId],
    queryFn: () => getFinanceAccountSummary(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId),
    staleTime: 10_000,
  });
  const investors = useQuery({
    queryKey: ["investor", "principals", context.data?.usahaId],
    queryFn: () => listInvestorAdminPrincipals(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId) && accountFunction === "investor",
  });
  const operators = useQuery({
    queryKey: ["investor", "operators", context.data?.usahaId],
    queryFn: () => listInvestorAdminOperators(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId) && accountFunction === "pengelola",
  });
  const openingBalanceValue = Number(openingBalance);

  useEffect(() => {
    if (cashPolicy.data?.status === "OK" && !reserveDialogOpen) {
      setReserveInput(String(cashPolicy.data.operational_reserve_amount ?? 0));
    }
  }, [cashPolicy.data?.operational_reserve_amount, cashPolicy.data?.status, reserveDialogOpen]);

  useEffect(() => {
    if (accountFunction !== "investor" && selectedInvestorId) setSelectedInvestorId("");
    if (accountFunction !== "pengelola" && selectedOperatorId) setSelectedOperatorId("");
    if (accountFunction !== "operasional" && openingBalance) setOpeningBalance("");
  }, [accountFunction, selectedInvestorId, selectedOperatorId, openingBalance]);

  useEffect(() => {
    const allAccounts = accounts.data?.accounts ?? [];
    const currency = cashPolicy.data?.status === "OK" ? cashPolicy.data.currency_code : null;
    const sources = allAccounts.filter((account) =>
      account.status === "active" &&
      account.fungsi_akun === "operasional" &&
      account.mata_uang === currency
    );
    if (!sources.some((account) => account.akun_keuangan_id === transferSourceId)) {
      const next = sources[0]?.akun_keuangan_id ?? "";
      if (next !== transferSourceId) setTransferSourceId(next);
    }
  }, [accounts.data?.accounts, cashPolicy.data?.currency_code, cashPolicy.data?.status, transferSourceId]);

  useEffect(() => {
    const allAccounts = accounts.data?.accounts ?? [];
    const targets = allAccounts.filter((account) =>
      account.status === "active" &&
      account.fungsi_akun === "pengelola" &&
      account.pengelola_akun_admin_id === cashPolicy.data?.pengelola_akun_admin_id &&
      account.mata_uang === cashPolicy.data?.currency_code
    );
    if (!targets.some((account) => account.akun_keuangan_id === transferTargetId)) {
      setTransferTargetId(targets[0]?.akun_keuangan_id ?? "");
    }
  }, [accounts.data?.accounts, cashPolicy.data?.currency_code, cashPolicy.data?.pengelola_akun_admin_id, transferTargetId]);

  const canSubmitAccount = Boolean(
    accountCode.trim() &&
    accountName.trim() &&
    (accountFunction === "operasional" || (accountFunction === "investor" ? selectedInvestorId : selectedOperatorId)),
  );

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!context.data?.usahaId) throw new Error("Usaha aktif belum tersedia.");
      const created = await createFinanceAccount(context.data.usahaId, {
        kodeAkun: accountCode,
        namaAkun: accountName,
        jenisAkun: accountType,
        mataUang: "IDR",
      });
      const akunKeuanganId = String((created as { akun_keuangan_id?: string }).akun_keuangan_id ?? "");
      if (accountFunction !== "operasional") {
        if (!akunKeuanganId) throw new Error("ID akun baru tidak tersedia.");
        await setFinanceAccountRole({
          usahaId: context.data.usahaId,
          akunKeuanganId,
          fungsiAkun: accountFunction,
          investorId: accountFunction === "investor" ? selectedInvestorId : null,
          pengelolaAkunAdminId: accountFunction === "pengelola" ? selectedOperatorId : null,
          idempotencyKey: `set-account-role-${createClientId()}`,
          requestId: createClientId(),
        });
      }
      if (accountFunction === "operasional" && akunKeuanganId && Number.isFinite(openingBalanceValue) && openingBalanceValue > 0) {
        await setFinanceOpeningBalance(context.data.usahaId, {
          akunKeuanganId,
          nominal: openingBalanceValue,
          tanggalSaldoAwal: openingDate,
          catatan: "Saldo awal saat pembuatan akun",
        });
      }
      return created;
    },
    onSuccess: async () => {
      setAccountCode("");
      setAccountName("");
      setAccountType("kas");
      setAccountFunction("operasional");
      setSelectedInvestorId("");
      setSelectedOperatorId("");
      setOpeningBalance("");
      setCreateOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["keuangan", "account-summary", context.data?.usahaId] }),
        queryClient.invalidateQueries({ queryKey: ["keuangan", "accounts", context.data?.usahaId] }),
        queryClient.invalidateQueries({ queryKey: ["investor", "stakeholder-accounts", context.data?.usahaId] }),
        queryClient.invalidateQueries({ queryKey: ["investor", "stakeholder-history", context.data?.usahaId] }),
        queryClient.invalidateQueries({ queryKey: ["investor", "operational-account-summary", context.data?.usahaId] }),
      ]);
    },
  });

  const reserveMutation = useMutation({
    mutationFn: async () => {
      if (!context.data?.usahaId) throw new Error("Usaha aktif belum tersedia.");
      const value = Number(reserveInput);
      if (!Number.isFinite(value) || value < 0 || value > 999999999999.99) {
        throw new Error("Saldo minimum harus berupa angka nol atau lebih.");
      }
      return setOperationalCashReserve({
        usahaId: context.data.usahaId,
        reserveAmount: Math.round(value * 100) / 100,
        idempotencyKey: "operational-cash-reserve-" + reserveAttemptId,
        requestId: reserveAttemptId,
      });
    },
    onSuccess: async () => {
      setReserveDialogOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["keuangan", "operational-cash-policy", context.data?.usahaId] });
      await queryClient.invalidateQueries({ queryKey: ["keuangan", "account-summary", context.data?.usahaId] });
      await queryClient.invalidateQueries({ queryKey: ["investor", "stakeholder-accounts", context.data?.usahaId] });
    },
  });

  const transferMutation = useMutation({
    mutationFn: async () => {
      if (!context.data?.usahaId || !accounts.data || cashPolicy.data?.status !== "OK") {
        throw new Error("Konfigurasi kas belum siap. Muat ulang data sebelum transfer.");
      }
      if (cashPolicy.data.currency_count !== 1) {
        throw new Error("Transfer membutuhkan satu mata uang operasional yang konsisten.");
      }
      const source = accounts.data.accounts.find((item) =>
        item.akun_keuangan_id === transferSourceId &&
        item.status === "active" &&
        item.fungsi_akun === "operasional"
      );
      const target = accounts.data.accounts.find((item) =>
        item.akun_keuangan_id === transferTargetId &&
        item.status === "active" &&
        item.fungsi_akun === "pengelola" &&
        item.pengelola_akun_admin_id === cashPolicy.data?.pengelola_akun_admin_id &&
        item.mata_uang === cashPolicy.data?.currency_code
      );
      if (!source) throw new Error("Pilih akun operasional sumber yang aktif.");
      if (!target) throw new Error("Akun Kas Pengelola belum tersedia atau belum ditautkan.");
      if (source.mata_uang !== target.mata_uang) throw new Error("Mata uang akun sumber dan tujuan tidak sama.");

      const reserve = Number(cashPolicy.data.operational_reserve_amount ?? 0);
      const operationalCash = accounts.data.accounts
        .filter((item) => item.status === "active" && item.fungsi_akun === "operasional")
        .reduce((sum, item) => sum + (Number(item.saldo) || 0), 0);
      const maxAmount = getSafeCashTransferLimit(Number(source.saldo), operationalCash, reserve);
      const amount = Number(transferAmount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > maxAmount) {
        throw new Error("Nominal melebihi saldo sumber atau akan melewati saldo minimum operasional.");
      }
      if (transferNote.trim().length < 3) throw new Error("Catatan keperluan minimal 3 karakter.");

      return segregateStakeholderCash({
        usahaId: context.data.usahaId,
        sourceAccountId: source.akun_keuangan_id,
        targetAccountId: target.akun_keuangan_id,
        amount: Math.round(amount * 100) / 100,
        movedAt: new Date().toISOString(),
        note: transferNote.trim(),
        idempotencyKey: "operational-cash-transfer-" + transferAttemptId,
        requestId: transferAttemptId,
      });
    },
    onSuccess: async () => {
      setTransferAmount("");
      setTransferNote("");
      setTransferAttemptId(createClientId());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["keuangan"] }),
        queryClient.invalidateQueries({ queryKey: ["investor", "stakeholder-accounts", context.data?.usahaId] }),
        queryClient.invalidateQueries({ queryKey: ["investor", "stakeholder-history", context.data?.usahaId] }),
        queryClient.invalidateQueries({ queryKey: ["investor", "operational-account-summary", context.data?.usahaId] }),
      ]);
    },
  });

  if (context.isPending || accounts.isPending || cashPolicy.isPending) {
    return (
      <FinanceShell variant="home" title="Akun Uang">
        <Skeleton className="h-44 rounded-[24px]" />
      </FinanceShell>
    );
  }

  if (context.error || accounts.error || cashPolicy.error || !accounts.data) {
    return (
      <FinanceShell variant="home" title="Akun Uang">
        <Alert variant="destructive">
          <AlertTitle>Akun keuangan belum dapat dibaca</AlertTitle>
          <AlertDescription>{(accounts.error ?? cashPolicy.error ?? context.error)?.message ?? "Data akun tidak tersedia."}</AlertDescription>
        </Alert>
      </FinanceShell>
    );
  }

  const active = accounts.data.accounts.filter((account) => account.status === "active" && account.fungsi_akun === "operasional");
  const investorBalances = accounts.data.accounts.filter((account) => account.fungsi_akun === "investor");
  const operatorBalances = accounts.data.accounts.filter((account) => account.fungsi_akun === "pengelola");
  const unknownRoleAccounts = accounts.data.accounts.filter((account) => account.fungsi_akun === "unknown");
  const currencies = Array.from(new Set(active.map((account) => account.mata_uang)));
  const hasSingleOperationalCurrency = currencies.length === 1 && cashPolicy.data?.currency_count === 1;
  const displayCurrency = currencies[0] ?? cashPolicy.data?.currency_code ?? "IDR";
  const operationalCash = hasSingleOperationalCurrency
    ? active.reduce((sum, account) => sum + (Number(account.saldo) || 0), 0)
    : null;
  const reserveAmount = cashPolicy.data?.status === "OK" ? Number(cashPolicy.data.operational_reserve_amount ?? 0) : null;
  const availableAboveReserve = operationalCash === null || reserveAmount === null
    ? null
    : Math.max(0, operationalCash - reserveAmount);
  const managerAccounts = cashPolicy.data?.status === "OK"
    ? accounts.data.accounts.filter((account) =>
        account.status === "active" &&
        account.fungsi_akun === "pengelola" &&
        account.pengelola_akun_admin_id === cashPolicy.data?.pengelola_akun_admin_id &&
        account.mata_uang === cashPolicy.data?.currency_code
      )
    : [];
  const selectedTransferTarget = managerAccounts.find((account) => account.akun_keuangan_id === transferTargetId) ?? null;
  const transferSources = active.filter((account) =>
    cashPolicy.data?.status === "OK" &&
    account.mata_uang === cashPolicy.data.currency_code
  );
  const selectedTransferSource = transferSources.find((account) => account.akun_keuangan_id === transferSourceId) ?? null;
  const maxTransferAmount = selectedTransferSource && operationalCash !== null
    ? getSafeCashTransferLimit(Number(selectedTransferSource.saldo), operationalCash, reserveAmount ?? 0)
    : 0;
  const transferAmountValue = Number(transferAmount);
  const isTransferAmountExceeded = Boolean(
    transferAmount.trim() &&
    Number.isFinite(transferAmountValue) &&
    transferAmountValue > maxTransferAmount
  );
  const canSubmitTransfer = Boolean(
    cashPolicy.data?.status === "OK" &&
    cashPolicy.data.currency_count === 1 &&
    selectedTransferTarget &&
    selectedTransferSource &&
    Number.isFinite(transferAmountValue) &&
    transferAmountValue > 0 &&
    transferAmountValue <= maxTransferAmount &&
    transferNote.trim().length >= 3 &&
    !transferMutation.isPending
  );

  return (
    <FinanceShell variant="home" title="Akun Uang">
      <section className="relative isolate overflow-hidden rounded-[24px] border border-white/70 shadow-[0_10px_34px_rgba(24,70,56,.10)]">
        <div aria-hidden="true" className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: "url('/login-bg.webp')" }} />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-br from-[#075645]/76 via-[#0f5b4a]/40 to-black/18" />
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/28 to-transparent" />
        <div className="relative px-4 pb-4 pt-4 text-white sm:px-6 sm:pb-5">
          <div className="flex items-start justify-between gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/88 text-[#0b5d4a] shadow-sm backdrop-blur">
              <WalletCards className="size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-white/80">Keuangan</p>
              <h1 className="mt-1 text-[29px] font-bold leading-8 tracking-[-0.035em] sm:text-4xl">Akun Uang</h1>
              <p className="mt-1 max-w-xl text-[11px] leading-5 text-white/90 sm:text-sm">
                Kelola akun Kas, Bank, dan Dompet Digital tanpa kehilangan jejak transaksi.
              </p>
            </div>
            <span className="shrink-0 rounded-full border border-white/25 bg-white/12 px-2.5 py-1 text-[9px] font-semibold backdrop-blur">
              {context.data.usahaNama}
            </span>
          </div>
        </div>
      </section>

      <section className="rounded-[20px] border border-border/60 bg-card p-3.5 shadow-[0_4px_16px_rgba(30,68,57,.04)]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><ShieldCheck className="size-4.5" /></span>
            <div className="flex min-w-0 items-center gap-1">
              <h2 className="text-[13px] font-bold">Kas Operasional</h2>
              <FinanceInfoPopover label="Informasi kas operasional" title="Kas operasional">
                Saldo seluruh akun usaha untuk kebutuhan bisnis. Saldo minimum menjadi cadangan yang harus tetap tersedia. Dana yang dapat ditransfer adalah saldo operasional setelah dikurangi cadangan tersebut.
              </FinanceInfoPopover>
            </div>
          </div>
          <Badge variant="outline" className="shrink-0 rounded-full text-[9px]">{currencies.length === 1 ? currencies[0] : "Multi-currency"}</Badge>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <div className="rounded-xl bg-muted/35 px-2.5 py-2.5">
            <p className="text-[8px] text-muted-foreground">Saldo usaha</p>
            <p className="mt-1 text-[12px] font-bold tabular-nums">{operationalCash === null ? "Multi-currency" : formatFinanceMoney(operationalCash, displayCurrency)}</p>
          </div>
          <div className="rounded-xl bg-amber-50/70 px-2.5 py-2.5 dark:bg-amber-950/15">
            <p className="text-[8px] text-muted-foreground">Saldo minimum</p>
            <p className="mt-1 text-[12px] font-bold tabular-nums">{reserveAmount === null ? "—" : formatFinanceMoney(reserveAmount, cashPolicy.data?.currency_code ?? displayCurrency)}</p>
          </div>
          <div className="rounded-xl bg-primary/[0.06] px-2.5 py-2.5">
            <p className="text-[8px] text-muted-foreground">Dapat ditransfer</p>
            <p className="mt-1 text-[12px] font-bold tabular-nums">{availableAboveReserve === null ? "—" : formatFinanceMoney(availableAboveReserve, displayCurrency)}</p>
          </div>
        </div>
        {cashPolicy.data?.status === "OK" ? (
          <>
            <div className="mt-3 flex flex-col gap-2 min-[420px]:flex-row">
              <Button type="button" variant="outline" className="h-10 flex-1 rounded-xl text-[10px]" onClick={() => { setReserveAttemptId(createClientId()); setReserveDialogOpen(true); }}>
                Atur saldo minimum
              </Button>
              <Button
                type="button"
                className="h-10 flex-1 rounded-xl bg-[#b85b12] text-[10px] font-semibold text-white hover:bg-[#9d4c0d]"
                disabled={managerAccounts.length === 0 || cashPolicy.data.currency_count !== 1 || maxTransferAmount <= 0}
                onClick={() => { transferMutation.reset(); setTransferAmount(""); setTransferNote(""); setTransferAttemptId(createClientId()); setTransferDialogOpen(true); }}
              >
                <ArrowLeftRight className="mr-1.5 size-3.5" /> Transfer
              </Button>
            </div>
            {managerAccounts.length === 0 ? (
              <p className="mt-2 text-[9px] text-amber-700">Akun Kas Pengelola belum ditautkan. Periksa Konfigurasi Investor/Pengelola.</p>
            ) : null}
            {cashPolicy.data.currency_count !== 1 ? (
              <p className="mt-2 text-[9px] text-amber-700">Transfer dinonaktifkan sampai akun operasional menggunakan satu mata uang yang sama.</p>
            ) : null}
          </>
        ) : (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-[10px] text-amber-900">
            Konfigurasi Pengelola belum tersedia. Lengkapi penautan akun pada <Link to={paths.investorConfig} className="font-semibold underline">Konfigurasi Investor</Link> untuk mengaktifkan saldo minimum dan transfer pribadi.
          </div>
        )}
      </section>

      <section className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Link to={paths.investorConfig} className="flex items-center justify-between gap-3 rounded-[18px] border border-primary/20 bg-primary/[0.035] px-3.5 py-3 hover:bg-primary/[0.06]">
          <span className="min-w-0"><span className="block text-[12px] font-bold">Konfigurasi Investor</span><span className="mt-1 block text-[10px] leading-4 text-muted-foreground">Atur akun saldo Investor/Pengelola, persentase hasil, dan rentang periode.</span></span>
          <ChevronRight className="size-4 shrink-0 text-primary" />
        </Link>
        <Link to={paths.investor} className="flex items-center justify-between gap-3 rounded-[18px] border border-border/60 bg-card px-3.5 py-3 hover:bg-muted/30">
          <span className="min-w-0"><span className="block text-[12px] font-bold">Buka Portal Investor</span><span className="mt-1 block text-[10px] leading-4 text-muted-foreground">Lihat hak hasil, histori, saldo fisik, dan pencatatan transfer.</span></span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      </section>

      <section className="rounded-[20px] border border-border/60 bg-card p-3.5 shadow-[0_4px_16px_rgba(30,68,57,.04)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[13px] font-bold">Akun Uang Baru</h2>
            <p className="mt-1 text-[10px] leading-4 text-muted-foreground">Pilih fungsi akun, jenis tempat uang, dan tempatkan saldo awal (opsional) dalam satu langkah.</p>
          </div>
          <Button type="button" variant="outline" className="h-9 shrink-0 rounded-xl text-[10px]" onClick={() => setCreateOpen((open) => !open)}>
            {createOpen ? "Tutup" : "Tambah akun"}
          </Button>
        </div>
        {createOpen ? (
          <div className="mt-3 space-y-2 border-t border-border/60 pt-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="finance-account-function" className="text-[10px] font-semibold">Fungsi akun</label>
                <select id="finance-account-function" value={accountFunction} onChange={(event) => setAccountFunction(event.target.value as typeof accountFunction)} className="h-10 w-full rounded-xl border bg-card px-3 text-xs">
                  <option value="operasional">Operasional (uang usaha)</option>
                  <option value="investor">Investor (holding hasil investor)</option>
                  <option value="pengelola">Pengelola (holding hasil pengelola)</option>
                </select>
              </div>
              <div className="space-y-1"><label htmlFor="finance-account-kind" className="text-[10px] font-semibold">Jenis tempat uang</label><select id="finance-account-kind" value={accountType} onChange={(event) => setAccountType(event.target.value as FinanceAccount["jenis_akun"])} className="h-10 w-full rounded-xl border bg-card px-3 text-xs"><option value="kas">Kas</option><option value="bank">Bank</option><option value="e_wallet">Dompet Digital</option><option value="lainnya">Lainnya</option></select></div>
            </div>
            {accountFunction === "investor" ? (
              <div className="space-y-1">
                <label htmlFor="finance-account-investor" className="text-[10px] font-semibold">Pemilik akun (Investor)</label>
                <select id="finance-account-investor" value={selectedInvestorId} onChange={(event) => setSelectedInvestorId(event.target.value)} className="h-10 w-full rounded-xl border bg-card px-3 text-xs">
                  <option value="">Pilih investor…</option>
                  {(investors.data ?? []).map((investor) => (
                    <option key={investor.investorId} value={investor.investorId}>{investor.namaTampilan}</option>
                  ))}
                </select>
                {investors.data && !investors.data.length ? <p className="text-[10px] text-amber-700">Belum ada investor aktif. Tambahkan lewat Konfigurasi Investor terlebih dahulu.</p> : null}
              </div>
            ) : null}
            {accountFunction === "pengelola" ? (
              <div className="space-y-1">
                <label htmlFor="finance-account-operator" className="text-[10px] font-semibold">Pemilik akun (Pengelola)</label>
                <select id="finance-account-operator" value={selectedOperatorId} onChange={(event) => setSelectedOperatorId(event.target.value)} className="h-10 w-full rounded-xl border bg-card px-3 text-xs">
                  <option value="">Pilih pengelola…</option>
                  {(operators.data?.operators ?? []).map((operator) => (
                    <option key={operator.akun_admin_id} value={operator.akun_admin_id}>{operator.nama_tampilan} · {operator.role}</option>
                  ))}
                </select>
                {operators.data && !operators.data.operators.length ? <p className="text-[10px] text-amber-700">Belum ada pengelola aktif pada usaha ini.</p> : null}
              </div>
            ) : null}
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1"><label htmlFor="finance-account-code" className="text-[10px] font-semibold">Kode akun</label><Input id="finance-account-code" value={accountCode} onChange={(event) => setAccountCode(event.target.value.toUpperCase())} placeholder="Contoh: KAS-UTAMA" maxLength={40} className="h-10 rounded-xl text-xs" /></div>
              <div className="space-y-1"><label htmlFor="finance-account-name" className="text-[10px] font-semibold">Nama akun</label><Input id="finance-account-name" value={accountName} onChange={(event) => setAccountName(event.target.value)} placeholder={accountFunction === "operasional" ? "Contoh: Kas Usaha" : accountFunction === "investor" ? "Contoh: Rekening Investor" : "Contoh: Rekening Pengelola"} maxLength={120} className="h-10 rounded-xl text-xs" /></div>
            </div>
            {accountFunction === "operasional" ? (
              <div className="rounded-xl border border-primary/20 bg-primary/[0.035] p-3">
                <p className="text-[10px] font-semibold">Penempatan saldo awal (opsional)</p>
                <p className="mt-0.5 text-[10px] leading-4 text-muted-foreground">Uang modal kerja yang sudah ada sebelum sistem dipakai. Kosongkan bila akun mulai dari nol.</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1"><label htmlFor="finance-account-opening-balance" className="text-[10px] font-semibold">Nominal saldo awal</label><Input id="finance-account-opening-balance" type="number" inputMode="decimal" min="0" step="0.01" value={openingBalance} onChange={(event) => setOpeningBalance(event.target.value)} placeholder="0" className="h-10 rounded-xl text-xs" /></div>
                  <div className="space-y-1"><label htmlFor="finance-account-opening-date" className="text-[10px] font-semibold">Tanggal saldo awal</label><Input id="finance-account-opening-date" type="date" value={openingDate} onChange={(event) => setOpeningDate(event.target.value)} className="h-10 rounded-xl text-xs" /></div>
                </div>
              </div>
            ) : (
              <p className="rounded-xl border border-blue-100 bg-blue-50/60 px-3 py-2 text-[10px] leading-4 text-blue-900">Akun holding Investor/Pengelola mulai dari saldo nol; isinya datang dari pembagian hasil periode atau transfer hak. Saldo awal hanya untuk akun operasional.</p>
            )}
            <div className="flex justify-end">
              <Button type="button" className="h-10 rounded-xl text-xs" disabled={createMutation.isPending || !canSubmitAccount} onClick={() => createMutation.mutate()}>{createMutation.isPending ? "Menyimpan…" : "Buat Akun"}</Button>
            </div>
            {createMutation.error ? <p role="alert" className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-[10px] text-destructive">{createMutation.error instanceof Error ? createMutation.error.message : "Akun gagal dibuat."}</p> : null}
          </div>
        ) : null}
      </section>

      <section className="grid grid-cols-3 gap-2">
        <div className="rounded-[18px] border border-border/60 bg-emerald-50/55 px-3 py-3 dark:border-emerald-900/30 dark:bg-emerald-950/10">
          <p className="text-[9px] text-muted-foreground">Akun Aktif</p>
          <p className="mt-1 text-[18px] font-bold tabular-nums">{active.length}</p>
        </div>
        <div className="rounded-[18px] border border-border/60 bg-emerald-50/55 px-3 py-3 dark:border-emerald-900/30 dark:bg-emerald-950/10">
          <p className="text-[9px] text-muted-foreground">Mutasi Masuk</p>
          <p className="mt-1 text-[14px] font-bold tabular-nums text-emerald-800 dark:text-emerald-200">
            {currencies.length === 1 ? formatFinanceMoney(accounts.data.totals.uang_masuk, currencies[0]) : "Multi-currency"}
          </p>
        </div>
        <div className="rounded-[18px] border border-border/60 bg-rose-50/55 px-3 py-3 dark:border-rose-900/30 dark:bg-rose-950/10">
          <p className="text-[9px] text-muted-foreground">Mutasi Keluar</p>
          <p className="mt-1 text-[14px] font-bold tabular-nums text-rose-800 dark:text-rose-200">
            {currencies.length === 1 ? formatFinanceMoney(accounts.data.totals.uang_keluar, currencies[0]) : "Multi-currency"}
          </p>
        </div>
      </section>

      <section className="space-y-2.5">
        <div className="flex items-center gap-1">
          <h2 className="text-[13px] font-bold">Akun Operasional</h2>
          <FinanceInfoPopover label="Informasi saldo akun operasional" title="Saldo akun operasional">
            Saldo dihitung dari saldo awal dan seluruh pergerakan keuangan yang tercatat. Sistem tidak membuat saldo manual hanya untuk tampilan.
          </FinanceInfoPopover>
        </div>
        {active.map((account) => (
          <Link key={account.akun_keuangan_id} to={paths.keuangan + "/akun/" + account.akun_keuangan_id} className="block">
            <article className="overflow-hidden rounded-[22px] border border-border/60 bg-card shadow-[0_4px_16px_rgba(30,68,57,.04)] transition hover:border-primary/20 hover:shadow-[0_8px_24px_rgba(30,68,57,.07)]">
              <div className="flex items-start justify-between gap-3 px-3.5 pb-3 pt-3.5">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                    {account.jenis_akun === "bank" ? <Building2 className="size-5" /> : account.jenis_akun === "kas" ? <CircleDollarSign className="size-5" /> : <WalletCards className="size-5" />}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-bold">{account.nama_akun}</p>
                    <p className="mt-0.5 truncate text-[9px] text-muted-foreground">{account.kode_akun} · {accountTypeLabel(account.jenis_akun)} · {account.mata_uang}</p>
                  </div>
                </div>
                <Badge variant={account.status === "active" ? "default" : "outline"} className="shrink-0 rounded-full text-[9px]">
                  {account.status === "active" ? "Aktif" : "Nonaktif"}
                </Badge>
              </div>

              <div className="mx-3.5 rounded-[18px] bg-slate-950 px-4 py-3.5 text-white dark:bg-slate-900">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[9px] text-white/55">Saldo Akun</p>
                    <p className="mt-1 text-[22px] font-bold tracking-tight tabular-nums">{formatFinanceMoney(account.saldo, account.mata_uang)}</p>
                  </div>
                  <WalletCards className="mt-1 size-4 text-white/50" />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 border-t border-white/10 pt-2.5 text-[9px]">
                  <span className="text-white/55">Saldo awal <strong className="ml-1 font-semibold text-white/85">{formatFinanceMoney(account.saldo_awal, account.mata_uang)}</strong></span>
                  <span className="text-right text-white/55">Mata uang <strong className="ml-1 font-semibold text-white/85">{account.mata_uang}</strong></span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-px border-t border-border/60 bg-border/60">
                <div className="bg-card px-3.5 py-3">
                  <p className="text-[9px] text-muted-foreground">Mutasi masuk</p>
                  <p className="mt-1 text-[11px] font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{formatFinanceMoney(account.uang_masuk, account.mata_uang)}</p>
                </div>
                <div className="bg-card px-3.5 py-3 text-right">
                  <p className="text-[9px] text-muted-foreground">Mutasi keluar</p>
                  <p className="mt-1 text-[11px] font-bold tabular-nums text-rose-700 dark:text-rose-300">{formatFinanceMoney(account.uang_keluar, account.mata_uang)}</p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 px-3.5 py-3">
                <span className="text-[9px] text-muted-foreground">Lihat detail dan mutasi akun</span>
                <ChevronRight className="size-4 text-muted-foreground" />
              </div>
            </article>
          </Link>
        ))}
      </section>

      {active.length === 0 ? (
        <Card className="rounded-[22px] border-dashed">
          <CardContent className="p-7 text-center">
            <WalletCards className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-3 text-sm font-semibold">Belum ada akun operasional</p>
            <p className="mt-1 text-xs text-muted-foreground">Buat akun Kas, Bank, atau Dompet Digital pada setup Keuangan sebelum mencatat pembayaran dan pengeluaran usaha.</p>
            <Link to={paths.keuangan} className="mt-4 inline-flex rounded-xl border px-4 py-2 text-sm font-semibold">Buka Keuangan</Link>
          </CardContent>
        </Card>
      ) : null}

      {unknownRoleAccounts.length > 0 ? (
        <Alert variant="destructive" className="rounded-[20px]">
          <AlertTitle>{unknownRoleAccounts.length} akun perlu verifikasi fungsi</AlertTitle>
          <AlertDescription>
            Akun ini tidak dimasukkan ke saldo operasional, Investor, atau Pengelola karena metadata fungsinya belum dapat dibaca. Periksa sumber data dan konfigurasi sebelum memakai akun untuk transaksi baru.
            <div className="mt-3 grid gap-2">
              {unknownRoleAccounts.map((account) => (
                <Link key={account.akun_keuangan_id} to={paths.keuangan + "/akun/" + account.akun_keuangan_id} className="rounded-lg border border-current/15 px-3 py-2 text-xs font-semibold">
                  {account.nama_akun} · {account.kode_akun} · {formatFinanceMoney(account.saldo, account.mata_uang)}
                </Link>
              ))}
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex items-center gap-1 pt-1">
        <h2 className="text-[13px] font-bold">Saldo Pemilik</h2>
        <FinanceInfoPopover label="Informasi saldo pemilik" title="Saldo Investor dan Pengelola">
          Saldo ini adalah uang aktual pada akun khusus Investor atau Pengelola. Saldo tidak termasuk total mutasi operasional dan berbeda dari hak alokasi hasil periode yang belum dibayarkan. Saldo akun mengikuti saldo awal dan mutasi yang tercatat; akun nonaktif tetap terlihat untuk menjaga riwayat.
        </FinanceInfoPopover>
      </div>

      {[
        { title: "Saldo Investor", rows: investorBalances, role: "investor" as const },
        { title: "Saldo Pengelola", rows: operatorBalances, role: "pengelola" as const },
      ].map((section) => (
        <section key={section.role} className="space-y-2.5">
          <div>
            <h2 className="text-sm font-bold tracking-tight">{section.title}</h2>
          </div>
          {section.rows.length ? (
            <div className="grid gap-2.5 md:grid-cols-2">
              {section.rows.map((account) => (
                <Link key={account.akun_keuangan_id} to={paths.keuangan + "/akun/" + account.akun_keuangan_id} className="block rounded-[20px] outline-none transition hover:-translate-y-0.5 hover:border-primary/30 focus-visible:ring-2 focus-visible:ring-primary/40">
                <article className="rounded-[20px] border border-border/60 bg-card p-3.5 shadow-[0_4px_16px_rgba(30,68,57,.035)]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <span className={section.role === "investor"
                        ? "grid size-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950/30 dark:text-blue-200"
                        : "grid size-10 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-700 dark:bg-violet-950/30 dark:text-violet-200"}>
                        <WalletCards className="size-5" />
                      </span>
                      <div className="min-w-0">
                        <p className="break-words text-[13px] font-bold">{account.nama_akun}</p>
                        <p className="mt-0.5 text-[9px] text-muted-foreground">
                          {account.kode_akun} · {accountTypeLabel(account.jenis_akun)} · {account.mata_uang}
                        </p>
                      </div>
                    </div>
                    <Badge variant={account.status === "active" ? "default" : "outline"} className="shrink-0 rounded-full text-[9px]">
                      {account.status === "active" ? "Aktif" : "Nonaktif"}
                    </Badge>
                  </div>
                  <div className="mt-3 rounded-2xl bg-slate-950 px-4 py-3.5 text-white dark:bg-slate-900">
                    <p className="text-[9px] text-white/60">Saldo {section.role === "investor" ? "Investor" : "Pengelola"} · {account.mata_uang}</p>
                    <p className="mt-1 break-words text-[22px] font-bold tracking-tight tabular-nums">
                      {formatFinanceMoney(account.saldo, account.mata_uang)}
                    </p>
                  </div>
                </article>
                </Link>
              ))}
            </div>
          ) : (
            <div className="rounded-[18px] border border-dashed border-border px-4 py-5 text-center text-[10px] text-muted-foreground">
              Belum ada akun dengan fungsi {section.role === "investor" ? "Saldo Investor" : "Saldo Pengelola"} pada usaha ini.
            </div>
          )}
        </section>
      ))}

      <Dialog open={reserveDialogOpen} onOpenChange={(open) => { setReserveDialogOpen(open); if (!open) reserveMutation.reset(); }}>
        <DialogContent className="max-h-[88dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Saldo Minimum Operasional</DialogTitle>
            <DialogDescription>Atur jumlah kas yang harus tetap tersedia untuk kebutuhan usaha. Pengaturan berlaku langsung untuk transfer berikutnya.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="rounded-xl bg-muted/35 p-3">
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className="text-muted-foreground">Saldo operasional sekarang</span>
                <strong className="tabular-nums">{operationalCash === null ? "Multi-currency" : formatFinanceMoney(operationalCash, displayCurrency)}</strong>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 text-[10px]">
                <span className="text-muted-foreground">Saldo minimum saat ini</span>
                <strong className="tabular-nums">{reserveAmount === null ? "—" : formatFinanceMoney(reserveAmount, cashPolicy.data?.currency_code ?? displayCurrency)}</strong>
              </div>
            </div>
            <label htmlFor="operational-reserve-amount" className="grid gap-1.5 text-[10px] font-semibold">
              Saldo minimum baru (Rp)
              <Input
                id="operational-reserve-amount"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={reserveInput}
                onChange={(event) => { setReserveInput(event.target.value); setReserveAttemptId(createClientId()); reserveMutation.reset(); }}
                className="h-11 rounded-xl text-sm tabular-nums"
                placeholder="Contoh: 500000"
              />
            </label>
            <p className="text-[9px] leading-4 text-muted-foreground">Transfer pribadi akan ditolak bila saldo usaha setelah transfer berada di bawah nilai ini. Isi 0 bila tidak memerlukan saldo minimum.</p>
            {reserveMutation.error ? <p role="alert" className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-[10px] text-destructive">{reserveMutation.error instanceof Error ? reserveMutation.error.message : "Saldo minimum gagal disimpan."}</p> : null}
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="h-10 flex-1 rounded-xl text-xs" onClick={() => setReserveDialogOpen(false)}>Batal</Button>
              <Button
                type="button"
                className="h-10 flex-1 rounded-xl text-xs"
                disabled={reserveMutation.isPending || !reserveInput.trim() || !Number.isFinite(Number(reserveInput)) || Number(reserveInput) < 0}
                onClick={() => reserveMutation.mutate()}
              >
                {reserveMutation.isPending ? "Menyimpan…" : "Simpan saldo minimum"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={transferDialogOpen} onOpenChange={(open) => { setTransferDialogOpen(open); if (!open) transferMutation.reset(); }}>
        <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl sm:max-w-lg">
          <DialogHeader className="flex-row items-center justify-between gap-3 space-y-0">
            <DialogTitle className="text-sm font-bold tracking-[0.14em]">TRANSFER</DialogTitle>
            <FinanceInfoPopover label="Informasi transfer" title="Tentang transfer">
              Uang dipindahkan dari Kas Operasional ke akun pribadi Pengelola dan dapat dilakukan kapan saja. Transfer ini hanya memindahkan saldo, bukan pendapatan atau pengeluaran usaha, serta tidak mengubah hak alokasi hasil periode. Saldo minimum operasional tetap harus terjaga.
            </FinanceInfoPopover>
          </DialogHeader>
          <div className="space-y-3">
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 dark:border-amber-900/40 dark:bg-amber-950/15">
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className="text-muted-foreground">Saldo usaha</span>
                <strong className="tabular-nums">{operationalCash === null ? "Multi-currency" : formatFinanceMoney(operationalCash, displayCurrency)}</strong>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px]">
                <span className="text-muted-foreground">Saldo minimum yang ditahan</span>
                <strong className="tabular-nums">{reserveAmount === null ? "—" : formatFinanceMoney(reserveAmount, cashPolicy.data?.currency_code ?? displayCurrency)}</strong>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 border-t border-amber-200/70 pt-2 text-[10px] dark:border-amber-900/40">
                <span className="font-semibold">Maksimal dapat ditransfer</span>
                <strong className="text-[13px] tabular-nums">{formatFinanceMoney(maxTransferAmount, selectedTransferSource?.mata_uang ?? currencies[0] ?? "IDR")}</strong>
              </div>
            </div>
            <div className="grid gap-2">
              <label htmlFor="cash-transfer-source" className="grid gap-1 text-[10px] font-semibold">
                Kas operasional sumber
                <select
                  id="cash-transfer-source"
                  value={transferSourceId}
                  onChange={(event) => { setTransferSourceId(event.target.value); setTransferAttemptId(createClientId()); transferMutation.reset(); }}
                  className="h-10 w-full rounded-xl border bg-background px-3 text-xs"
                >
                  <option value="">Pilih akun sumber…</option>
                  {transferSources.map((account) => (
                    <option key={account.akun_keuangan_id} value={account.akun_keuangan_id}>
                      {account.nama_akun} · {formatFinanceMoney(account.saldo, account.mata_uang)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid gap-2 sm:grid-cols-2">
                <label htmlFor="cash-transfer-target" className="grid gap-1 text-[10px] font-semibold">
                  Akun tujuan
                  <select
                    id="cash-transfer-target"
                    value={transferTargetId}
                    onChange={(event) => { setTransferTargetId(event.target.value); setTransferAttemptId(createClientId()); transferMutation.reset(); }}
                    disabled={managerAccounts.length === 0}
                    className="h-10 w-full rounded-xl border bg-background px-3 text-xs disabled:opacity-60"
                  >
                    <option value="">Pilih akun tujuan…</option>
                    {managerAccounts.map((account) => (
                      <option key={account.akun_keuangan_id} value={account.akun_keuangan_id}>
                        {account.nama_akun} · {formatFinanceMoney(account.saldo, account.mata_uang)}
                      </option>
                    ))}
                  </select>
                </label>
                <label htmlFor="cash-transfer-amount" className="grid gap-1 text-[10px] font-semibold">
                  Nominal transfer (Rp)
                  <Input
                    id="cash-transfer-amount"
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    max={maxTransferAmount}
                    step="0.01"
                    value={transferAmount}
                    onChange={(event) => { setTransferAmount(event.target.value); setTransferAttemptId(createClientId()); transferMutation.reset(); }}
                    placeholder="Masukkan nominal"
                    aria-invalid={isTransferAmountExceeded}
                    aria-describedby={isTransferAmountExceeded ? "cash-transfer-limit-warning" : undefined}
                    className="h-10 rounded-xl text-xs tabular-nums"
                  />
                </label>
              </div>
              {isTransferAmountExceeded ? (
                <p id="cash-transfer-limit-warning" role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-[10px] leading-4 text-destructive">
                  Nominal melebihi batas transfer yang tersedia. Maksimal {formatFinanceMoney(maxTransferAmount, selectedTransferSource?.mata_uang ?? currencies[0] ?? "IDR")}.
                </p>
              ) : null}
              <label htmlFor="cash-transfer-note" className="grid gap-1 text-[10px] font-semibold">
                Keperluan pribadi / catatan
                <Input
                  id="cash-transfer-note"
                  value={transferNote}
                  onChange={(event) => { setTransferNote(event.target.value); setTransferAttemptId(createClientId()); transferMutation.reset(); }}
                  placeholder="Contoh: kebutuhan pribadi admin"
                  maxLength={240}
                  className="h-10 rounded-xl text-xs"
                />
              </label>
            </div>
            {transferMutation.error ? <p role="alert" className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-[10px] text-destructive">{transferMutation.error instanceof Error ? transferMutation.error.message : "Transfer belum berhasil."}</p> : null}
            {transferMutation.isSuccess ? <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[10px] text-emerald-800">Transfer tercatat. Saldo dan mutasi kedua akun telah diperbarui.</p> : null}
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="h-10 flex-1 rounded-xl text-xs" onClick={() => setTransferDialogOpen(false)}>Tutup</Button>
              <Button
                type="button"
                className="h-10 flex-1 rounded-xl bg-[#b85b12] text-xs text-white hover:bg-[#9d4c0d]"
                disabled={!canSubmitTransfer}
                onClick={() => transferMutation.mutate()}
              >
                {transferMutation.isPending ? "Mencatat transfer…" : "Konfirmasi Transfer"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </FinanceShell>
  );
}
