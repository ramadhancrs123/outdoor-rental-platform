import { createClientId } from "@/lib/client-id";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Loader2, Plus, Trash2, ShoppingBag, Store } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

import {
  getPemasokContext,
  getProcurementCapabilities,
  getPurchaseForEdit,
  listActiveSuppliers,
  reconcileProcurementMutation,
  listPurchaseCatalogOptions,
  listPurchaseVariantOptions,
  createPurchaseDraft,
  createPurchaseWithFinanceCashout,
  getPurchaseNumberPreview,
  updatePurchaseDraft,
  type CreatePurchaseDraftInput,
  type PurchaseDraftLineInput,
  type ProcurementMutationState,
  type PurchaseDetail,
} from "@/features/pemasok";
import { ProcurementCommandState, ProcurementSteps } from "@/components/pemasok/procurement-ui";
import { FinanceCashout } from "@/components/keuangan/finance-cashout";
import { getFinanceAccountSummary, type FinanceAccount } from "@/features/keuangan";
import { formatPurchaseMoney } from "@/features/pemasok";
import { paths } from "@/routes/paths";

const emptyLine = (): PurchaseDraftLineInput => ({ barangId: "", varianBarangId: null, deskripsi: "", jumlah: "1", unitPrice: "0" });
const emptyForm: CreatePurchaseDraftInput = {
  pemasokId: null,
  nomorPembelian: "",
  tanggalPembelian: getLocalDateInputValue(),
  lines: [emptyLine()],
  catatan: "",
};

function getLocalDateInputValue() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Draft pembelian gagal disimpan.";
}

export function PurchaseCreate() {
  const { id } = useParams<{ id: string }>();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const commandRef = useRef<string | null>(null);

  const [mode, setMode] = useState<ProcurementMutationState>("idle");
  const [form, setForm] = useState<CreatePurchaseDraftInput>(emptyForm);
  const [expectedUpdatedAt, setExpectedUpdatedAt] = useState("");
  const [feedback, setFeedback] = useState("");
  const [savedPurchaseId, setSavedPurchaseId] = useState<string | null>(editing ? id ?? null : null);
  const [paymentMode, setPaymentMode] = useState<"draft" | "pay_now">("draft");
  const [accountAllocations, setAccountAllocations] = useState<Record<string, string>>({});
  const [completedWithPayment, setCompletedWithPayment] = useState(false);
  const lastIntentRef = useRef<"draft" | "pay_now">("draft");

  const context = useQuery({ queryKey: ["pembelian", "context"], queryFn: getPemasokContext, staleTime: 60_000 });
  const purchase = useQuery({
    queryKey: ["pembelian", "edit", context.data?.usahaId, id],
    queryFn: () => getPurchaseForEdit(context.data!.usahaId, id!),
    enabled: Boolean(context.data?.usahaId && id),
    staleTime: 30_000,
    retry: false,
  });
  const suppliers = useQuery({
    queryKey: ["pembelian", "supplier-options", context.data?.usahaId],
    queryFn: () => listActiveSuppliers(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId),
    staleTime: 30_000,
  });
  const catalog = useQuery({
    queryKey: ["pembelian", "catalog-options", context.data?.usahaId],
    queryFn: () => listPurchaseCatalogOptions(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId),
    staleTime: 30_000,
  });
  const variants = useQuery({
    queryKey: ["pembelian", "variant-options", context.data?.usahaId],
    queryFn: () => listPurchaseVariantOptions(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId),
    staleTime: 30_000,
  });

  const capabilities = getProcurementCapabilities();
  const editingDateChanged = Boolean(
    editing && purchase.data && form.tanggalPembelian !== purchase.data.tanggal_pembelian,
  );
  const purchaseNumberPreview = useQuery({
    queryKey: ["pembelian", "number-preview", context.data?.usahaId, form.tanggalPembelian],
    queryFn: () => getPurchaseNumberPreview(context.data!.usahaId, form.tanggalPembelian),
    enabled: Boolean(context.data?.usahaId && form.tanggalPembelian) && (!editing || editingDateChanged),
    staleTime: 5_000,
  });
  const financeAccounts = useQuery({
    queryKey: ["keuangan", "purchase-cashout-accounts", context.data?.usahaId],
    queryFn: () => getFinanceAccountSummary(context.data!.usahaId),
    enabled: Boolean(context.data?.usahaId && !editing && mode === "review" && paymentMode === "pay_now"),
    staleTime: 5_000,
  });
  const displayPurchaseNumber = editing && !editingDateChanged
    ? form.nomorPembelian
    : purchaseNumberPreview.data || "Dibuat otomatis berdasarkan tanggal";

  useEffect(() => {
    if (!purchase.data || expectedUpdatedAt !== "") return;
    setExpectedUpdatedAt(purchase.data.updated_at);
    setForm(fromDetail(purchase.data));
  }, [purchase.data, expectedUpdatedAt]);

  const totalPreview = useMemo(
    () => (form.lines ?? []).reduce((sum, line) => sum + Number(line.jumlah || 0) * Number(line.unitPrice || 0), 0),
    [form.lines],
  );

  const ready = Boolean(
    (editing && !editingDateChanged
      ? form.nomorPembelian.trim()
      : Boolean(purchaseNumberPreview.data) && !purchaseNumberPreview.isFetching) &&
    form.tanggalPembelian &&
    (form.lines ?? []).length > 0 &&
    (form.lines ?? []).every((line) => line.barangId || line.varianBarangId) &&
    (form.lines ?? []).every((line) => Number(line.jumlah) > 0 && Number(line.unitPrice) >= 0),
  );

  const mutation = useMutation({
    mutationFn: async (intent: "draft" | "pay_now") => {
      if (!context.data) throw new Error("Konteks Usaha belum siap.");
      lastIntentRef.current = editing ? "draft" : intent;
      commandRef.current ??= createClientId();
      setFeedback("");
      const options = { idempotencyKey: commandRef.current, requestId: createClientId() };
      const submittedForm: CreatePurchaseDraftInput = {
        ...form,
        nomorPembelian: editing && !editingDateChanged
          ? form.nomorPembelian.trim()
          : purchaseNumberPreview.data?.trim() || "",
      };
      if (!submittedForm.nomorPembelian) throw new Error("Nomor pembelian otomatis belum siap. Muat ulang nomor lalu coba lagi.");
      if (editing) {
        return updatePurchaseDraft(
          context.data.usahaId,
          id!,
          { ...submittedForm, expectedUpdatedAt },
          options,
        );
      }
      if (intent === "pay_now") {
        const allocations = Object.entries(accountAllocations)
          .map(([akunKeuanganId, amount]) => ({ akunKeuanganId, amount: Number(amount) }))
          .filter((allocation) => Number.isFinite(allocation.amount) && allocation.amount > 0);
        return createPurchaseWithFinanceCashout(context.data.usahaId, submittedForm, allocations, options);
      }
      return createPurchaseDraft(context.data.usahaId, submittedForm, options);
    },
    onMutate: () => setMode("processing"),
    onSuccess: async (result) => {
      setSavedPurchaseId(result.pembelian_id);
      setExpectedUpdatedAt(result.updated_at);
      setForm((current) => ({ ...current, nomorPembelian: result.nomor_pembelian }));
      setCompletedWithPayment("cash_out_recorded" in result && result.cash_out_recorded === true);
      commandRef.current = null;
      setMode("success");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["pembelian"] }),
        queryClient.invalidateQueries({ queryKey: ["inventaris"] }),
        queryClient.invalidateQueries({ queryKey: ["katalog"] }),
        queryClient.invalidateQueries({ queryKey: ["penjualan", "catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["keuangan"] }),
      ]);
    },
    onError: (error) => {
      const message = errorMessage(error);
      if (!editing && /nomor pembelian sudah digunakan|duplicate key value violates unique constraint.*pembelian_usaha_nomor_unik/i.test(message)) {
        commandRef.current = null;
        setForm((current) => ({ ...current, nomorPembelian: "" }));
        setFeedback("Nomor pembelian baru saja digunakan. Sistem mengambil nomor berikutnya; periksa lalu simpan kembali.");
        setMode("idle");
        void purchaseNumberPreview.refetch();
        return;
      }
      if (/saldo.{0,80}tidak cukup|tidak cukup.{0,80}saldo|VALIDATION_ERROR:|total alokasi akun harus sama|akun uang tidak boleh/i.test(message)) {
        setFeedback(message.replace(/^(BUSINESS_CONFLICT|VALIDATION_ERROR|Error):\s*/i, "").trim());
        commandRef.current = null;
        setMode(lastIntentRef.current === "pay_now" ? "review" : "error");
        void queryClient.invalidateQueries({ queryKey: ["keuangan", "purchase-cashout-accounts"] });
        return;
      }
      setFeedback(message);
      if (message.startsWith("UNKNOWN_OUTCOME:")) setMode("unknown");
      else if (message.startsWith("STALE_DATA:")) setMode("stale");
      else setMode("error");
    },
  });

  const updateLine = (index: number, patch: Partial<PurchaseDraftLineInput>) => {
    setForm((current) => ({
      ...current,
      lines: (current.lines ?? []).map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line),
    }));
  };

  const addLine = () => setForm((current) => ({ ...current, lines: [...(current.lines ?? []), emptyLine()] }));
  const removeLine = (index: number) => setForm((current) => ({
    ...current,
    lines: (current.lines ?? []).filter((_, lineIndex) => lineIndex !== index),
  }));

  const reconcile = async () => {
    if (!context.data?.usahaId || !commandRef.current) return;
    try {
      const result = await reconcileProcurementMutation(
        context.data.usahaId,
        editing ? "update_purchase_draft" : lastIntentRef.current === "pay_now" ? "create_purchase_with_finance_cashout" : "create_purchase",
        commandRef.current,
      );
      if (result.state === "committed" && result.response && "pembelian_id" in result.response) {
        setSavedPurchaseId(result.response.pembelian_id);
        setForm((current) => ({ ...current, nomorPembelian: "nomor_pembelian" in result.response! && typeof result.response!.nomor_pembelian === "string" ? result.response!.nomor_pembelian : current.nomorPembelian }));
        setCompletedWithPayment("cash_out_recorded" in result.response && result.response.cash_out_recorded === true);
        commandRef.current = null;
        setMode("success");
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["pembelian"] }),
          queryClient.invalidateQueries({ queryKey: ["inventaris"] }),
          queryClient.invalidateQueries({ queryKey: ["katalog"] }),
          queryClient.invalidateQueries({ queryKey: ["penjualan", "catalog"] }),
          queryClient.invalidateQueries({ queryKey: ["keuangan"] }),
        ]);
      } else if (result.state === "not_found") {
        commandRef.current = null;
        setFeedback("Perubahan belum ditemukan. Status terbaru dapat diperiksa sebelum mencoba kembali.");
        setMode("idle");
      } else {
        setFeedback("Hasil tindakan belum dapat dipastikan. Jangan kirim tindakan yang sama lagi.");
      }
    } catch (error) {
      setFeedback(errorMessage(error));
    }
  };

  const reloadLatest = async () => {
    if (!editing) {
      setMode("idle");
      setFeedback("Periksa kembali data sebelum menyimpan.");
      return;
    }
    await purchase.refetch();
    setExpectedUpdatedAt("");
    setFeedback("");
    setMode("idle");
  };

  if (context.isPending || (editing && purchase.isPending)) {
    return <div className="space-y-4"><div className="h-20 animate-pulse rounded-2xl bg-muted" /><div className="h-96 animate-pulse rounded-2xl bg-muted" /></div>;
  }

  if (context.error || !context.data) {
    return <Alert variant="destructive"><AlertTitle>Pembelian belum siap</AlertTitle><AlertDescription>{errorMessage(context.error)}</AlertDescription></Alert>;
  }

  if (editing && (purchase.error || !purchase.data)) {
    return <Alert variant="destructive"><AlertTitle>Draft pembelian tidak dapat dibuka</AlertTitle><AlertDescription>{errorMessage(purchase.error ?? new Error("Pembelian tidak ditemukan."))}</AlertDescription></Alert>;
  }

  if (mode === "processing") {
    return <ProcurementCommandState state="processing" title="Menyimpan Draft Pembelian..." message="Server sedang memvalidasi supplier, katalog, jumlah, harga, total, tenant, idempotency, dan audit." />;
  }

  if (mode === "success") {
    return (
      <div className="mx-auto w-full max-w-md space-y-2 pb-10">
        <ProcurementCommandState
          state="success"
          title={completedWithPayment ? "Pembelian & Pembayaran Berhasil Dicatat" : editing ? "Draft Pembelian Berhasil Diperbarui" : "Draft Pembelian Dibuat"}
          message={completedWithPayment
            ? "Pembelian, pengeluaran, dan pengurangan saldo akun uang berhasil dicatat. Barang tetap perlu didaftarkan ke inventaris."
            : "Draft pembelian telah disimpan. Barang belum otomatis masuk inventaris dan belum dibayar."}
        />
        <Card className="rounded-2xl">
          <CardContent className="space-y-2 p-4">
            <div className="flex items-center justify-between"><span className="text-xs text-muted-foreground">Nomor</span><span className="font-semibold">{form.nomorPembelian || displayPurchaseNumber}</span></div>
            <div className="flex items-center justify-between"><span className="text-xs text-muted-foreground">Total preview</span><span className="font-bold">{formatPurchaseMoney(totalPreview, "IDR")}</span></div>
          </CardContent>
        </Card>
        <div className="flex flex-col gap-2 pt-2">
          <Button className="h-12 rounded-xl" onClick={() => savedPurchaseId ? navigate(paths.pembelian + "/" + savedPurchaseId) : navigate(paths.pembelian)}>Lihat Detail Pembelian <ArrowRight /></Button>
          <Button variant="outline" className="h-12 rounded-xl" onClick={() => navigate(paths.pembelian)}>Buat Draft Baru</Button>
        </div>
      </div>
    );
  }

  const lineStep = mode === "review" ? 3 : 1;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 pb-24 lg:pb-10">
      <header className="flex min-w-0 items-center gap-2.5">
        <Button asChild variant="outline" size="icon" className="size-9 shrink-0 rounded-xl" aria-label="Kembali ke pembelian"><Link to={paths.pembelian}><ArrowLeft className="size-4" /></Link></Button>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] text-muted-foreground">Pembelian</p>
          <h1 className="truncate text-[20px] font-bold leading-6 tracking-tight sm:text-[23px]">{editing ? "Ubah Draf Pembelian" : "Buat Pembelian"}</h1>
        </div>
        <span className="hidden max-w-48 truncate rounded-full border border-border/70 bg-card px-3 py-1.5 text-[10px] text-muted-foreground sm:inline-flex">{context.data.usahaNama}</span>
      </header>

      <ProcurementSteps current={mode === "review" ? 2 : lineStep} labels={["Data Pembelian", "Tinjau"]} />

      {mode === "unknown" || mode === "stale" || mode === "error" ? (
        <ProcurementCommandState
          state={mode}
          message={feedback}
          onRetry={mode === "stale" ? reloadLatest : () => setMode("idle")}
          onReconcile={mode === "unknown" ? reconcile : undefined}
        />
      ) : null}

      {mode === "review" ? (
        <Review
          form={form}
          totalPreview={totalPreview}
          displayPurchaseNumber={displayPurchaseNumber}
          editing={editing}
          paymentMode={paymentMode}
          onPaymentModeChange={(value) => { setPaymentMode(value); setAccountAllocations({}); setFeedback(""); }}
          accounts={financeAccounts.data?.accounts ?? []}
          accountsPending={financeAccounts.isPending}
          accountsError={financeAccounts.error}
          allocations={accountAllocations}
          onAllocationsChange={setAccountAllocations}
          feedback={feedback}
          suppliers={suppliers.data ?? []}
          catalog={catalog.data ?? []}
          variants={variants.data ?? []}
          onBack={() => { setFeedback(""); setMode("idle"); }}
          onCommit={(intent) => mutation.mutate(intent)}
          busy={mutation.isPending}
          mutationEnabled={capabilities.mutation}
          setupHref={paths.keuangan + "/akun"}
        />
      ) : (
        <>
          {purchaseNumberPreview.error && (!editing || editingDateChanged) ? <Alert variant="destructive"><AlertTitle>Nomor pembelian otomatis belum tersedia</AlertTitle><AlertDescription className="space-y-2"><p>{errorMessage(purchaseNumberPreview.error)}</p><Button type="button" variant="outline" size="sm" className="rounded-xl" onClick={() => void purchaseNumberPreview.refetch()}>Coba lagi</Button></AlertDescription></Alert> : null}
          <Card className="gap-0 rounded-2xl border-border/70 py-0 shadow-none">
            <CardHeader className="border-b border-border/60 px-3.5 py-3 sm:px-4"><CardTitle className="flex items-center gap-2 text-[13px]"><Store className="size-4 text-primary" />Data Pembelian</CardTitle></CardHeader>
            <CardContent className="space-y-3 p-3.5 sm:p-4">
              <div className="space-y-2">
                <label htmlFor="purchase-supplier" className="text-sm font-medium">Pemasok <span className="text-destructive">*</span></label>
                <Select value={form.pemasokId ?? ""} onValueChange={(value) => setForm((current) => ({ ...current, pemasokId: value || null }))}>
                  <SelectTrigger id="purchase-supplier" className="h-10 rounded-xl border-border/70 text-xs"><SelectValue placeholder="Pilih pemasok aktif" /></SelectTrigger>
                  <SelectContent>
                    {(suppliers.data ?? []).map((supplier) => <SelectItem key={supplier.pemasok_id} value={supplier.pemasok_id}>{supplier.nama}</SelectItem>)}
                  </SelectContent>
                </Select>
                {(suppliers.data ?? []).length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed p-3">
                    <p className="text-xs text-muted-foreground">Belum ada pemasok aktif.</p>
                    <Button asChild variant="outline" size="sm" className="h-8 rounded-lg px-2.5 text-[10px]"><Link to={paths.pemasok + "/create"}><Plus className="size-3.5" />Tambah Pemasok</Link></Button>
                  </div>
                ) : null}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-2 text-sm font-medium" htmlFor="purchase-number">Nomor Pembelian <span className="text-xs font-normal text-muted-foreground">(otomatis berdasarkan tanggal)</span><Input id="purchase-number" value={displayPurchaseNumber} readOnly className="h-10 rounded-xl border-border/70 bg-muted/40 text-xs" placeholder="PB-YYYY-MM-DD dibuat otomatis dari tanggal" /></label>
                <label className="grid gap-2 text-sm font-medium" htmlFor="purchase-date">Tanggal Pembelian <span className="text-destructive">*</span><Input id="purchase-date" type="date" value={form.tanggalPembelian} onChange={(event) => setForm((current) => ({ ...current, tanggalPembelian: event.target.value }))} className="h-10 rounded-xl border-border/70 text-xs" />{editingDateChanged ? <span className="text-xs font-normal text-muted-foreground">Nomor akan mengikuti tanggal baru secara otomatis.</span> : null}</label>
              </div>

              <label className="grid gap-1.5 text-[11px] font-medium" htmlFor="purchase-note">Catatan <span className="font-normal text-muted-foreground">(opsional)</span><Textarea id="purchase-note" value={form.catatan ?? ""} onChange={(event) => setForm((current) => ({ ...current, catatan: event.target.value }))} rows={2} className="min-h-16 rounded-xl border-border/70 text-xs" placeholder="Catatan tambahan..." /></label>
            </CardContent>
          </Card>

          <Card className="gap-0 rounded-2xl border-border/70 py-0 shadow-none">
            <CardHeader className="flex-row items-center justify-between gap-3 border-b border-border/60 px-3.5 py-3 sm:px-4">
              <div className="flex min-w-0 items-center gap-2"><span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><ShoppingBag className="size-4" /></span><div className="min-w-0"><CardTitle className="text-[13px]">Item Pembelian</CardTitle><p className="mt-0.5 text-[10px] text-muted-foreground">{(form.lines ?? []).length} baris barang</p></div></div>
              <Button type="button" variant="outline" size="sm" className="h-8 shrink-0 rounded-lg px-2.5 text-[10px]" onClick={addLine}><Plus className="size-3.5" />Tambah Item</Button>
            </CardHeader>
            <CardContent className="space-y-2.5 p-3">
              {(form.lines ?? []).map((line, index) => {
                const availableVariants = (variants.data ?? []).filter((variant) => variant.barang_id === line.barangId);
                const selectedProduct = (catalog.data ?? []).find((item) => item.barang_id === line.barangId);
                const subtotal = Number(line.jumlah || 0) * Number(line.unitPrice || 0);

                return (
                  <Card key={index} className="rounded-xl border-border/70 shadow-none">
                    <CardContent className="space-y-2.5 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-bold">Item {index + 1}</p>
                        <Button type="button" size="icon" variant="ghost" className="size-7 rounded-lg text-muted-foreground hover:text-destructive" disabled={(form.lines ?? []).length === 1} onClick={() => removeLine(index)} aria-label={"Hapus item " + (index + 1)}><Trash2 className="size-3.5" /></Button>
                      </div>

                      <label className="grid gap-1.5 text-[11px] font-semibold">Barang <span className="text-destructive">*</span>
                        <Select value={line.barangId ?? ""} onValueChange={(value) => updateLine(index, { barangId: value, varianBarangId: null })}>
                          <SelectTrigger className="h-10 rounded-xl border-border/70 text-xs"><SelectValue placeholder="Pilih barang" /></SelectTrigger>
                          <SelectContent>{(catalog.data ?? []).map((item) => <SelectItem key={item.barang_id} value={item.barang_id}>{item.nama}</SelectItem>)}</SelectContent>
                        </Select>
                        {!selectedProduct && line.barangId ? <span className="text-xs text-destructive">Barang tidak lagi tersedia.</span> : null}
                      </label>

                      <label className="grid gap-1.5 text-[11px] font-semibold">Varian
                        <Select value={line.varianBarangId ?? "none"} onValueChange={(value) => updateLine(index, { varianBarangId: value === "none" ? null : value })} disabled={!line.barangId}>
                          <SelectTrigger className="h-10 rounded-xl border-border/70 text-xs"><SelectValue placeholder={line.barangId ? "Pilih varian bila ada" : "Pilih barang dulu"} /></SelectTrigger>
                          <SelectContent><SelectItem value="none">Tanpa Varian</SelectItem>{availableVariants.map((variant) => <SelectItem key={variant.varian_barang_id} value={variant.varian_barang_id}>{variant.nama}</SelectItem>)}</SelectContent>
                        </Select>
                      </label>

                      <div className="grid grid-cols-2 gap-2.5">
                        <label className="grid gap-1.5 text-[11px] font-semibold">Jumlah <span className="text-destructive">*</span>
                          <div className="flex h-10 items-center rounded-xl border border-border/70 bg-background">
                            <button type="button" className="grid h-10 w-9 place-items-center text-muted-foreground" onClick={() => updateLine(index, { jumlah: String(Math.max(1, Number(line.jumlah || 1) - 1)) })} aria-label="Kurangi jumlah">−</button>
                            <Input value={line.jumlah} onChange={(event) => updateLine(index, { jumlah: event.target.value })} className="h-10 min-w-0 border-x-0 px-1 text-center text-xs shadow-none" inputMode="decimal" />
                            <button type="button" className="grid h-10 w-9 place-items-center text-muted-foreground" onClick={() => updateLine(index, { jumlah: String(Number(line.jumlah || 0) + 1) })} aria-label="Tambah jumlah">+</button>
                          </div>
                        </label>
                        <label className="grid gap-1.5 text-[11px] font-semibold">Harga Beli / Unit <span className="text-destructive">*</span>
                          <div className="flex"><Input type="number" min="0" value={line.unitPrice} onChange={(event) => updateLine(index, { unitPrice: event.target.value })} className="h-10 min-w-0 rounded-l-xl rounded-r-none text-xs" /><span className="grid min-w-12 place-items-center rounded-r-xl border border-l-0 bg-muted text-[10px] text-muted-foreground">IDR</span></div>
                        </label>
                      </div>

                      <details open={Boolean(line.deskripsi)} className="rounded-lg border border-dashed border-border/70 px-2.5 py-2">
                        <summary className="cursor-pointer list-none text-[10px] font-medium text-muted-foreground">Deskripsi item <span className="font-normal">(opsional)</span></summary>
                        <Textarea rows={2} value={line.deskripsi ?? ""} onChange={(event) => updateLine(index, { deskripsi: event.target.value })} className="mt-2 min-h-14 rounded-lg text-xs" placeholder="Catatan singkat item..." />
                      </details>

                      <div className="flex items-center justify-between rounded-lg bg-muted/45 px-3 py-2">
                        <span className="text-[10px] text-muted-foreground">Subtotal</span>
                        <span className="text-xs font-bold tabular-nums">{formatPurchaseMoney(subtotal, "IDR")}</span>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </CardContent>
          </Card>

          <div className="flex items-center gap-3 rounded-2xl border border-border/80 bg-background/95 p-2.5 shadow-sm sm:shadow-none">
            <div className="min-w-0 flex-1 pl-1">
              <p className="text-[9px] text-muted-foreground">Total sementara</p>
              <p className="truncate text-[15px] font-bold tabular-nums">{formatPurchaseMoney(totalPreview, "IDR")}</p>
            </div>
            <Button className="h-10 shrink-0 rounded-xl px-4 text-xs" disabled={!ready || !form.pemasokId || (!editing && (purchaseNumberPreview.isPending || !purchaseNumberPreview.data))} onClick={() => setMode("review")}>Tinjau <ArrowRight className="size-4" /></Button>
          </div>
        </>
      )}
    </div>
  );
}

function Review({
  form,
  totalPreview,
  displayPurchaseNumber,
  editing,
  paymentMode,
  onPaymentModeChange,
  accounts,
  accountsPending,
  accountsError,
  allocations,
  onAllocationsChange,
  feedback,
  suppliers,
  catalog,
  variants,
  onBack,
  onCommit,
  busy,
  mutationEnabled,
  setupHref,
}: {
  form: CreatePurchaseDraftInput;
  totalPreview: number;
  displayPurchaseNumber: string;
  editing: boolean;
  paymentMode: "draft" | "pay_now";
  onPaymentModeChange: (value: "draft" | "pay_now") => void;
  accounts: FinanceAccount[];
  accountsPending: boolean;
  accountsError: unknown;
  allocations: Record<string, string>;
  onAllocationsChange: (value: Record<string, string>) => void;
  feedback: string;
  suppliers: Array<{ pemasok_id: string; nama: string }>;
  catalog: Array<{ barang_id: string; nama: string }>;
  variants: Array<{ varian_barang_id: string; barang_id: string; nama: string }>;
  onBack: () => void;
  onCommit: (intent: "draft" | "pay_now") => void;
  busy: boolean;
  mutationEnabled: boolean;
  setupHref: string;
}) {
  const supplierName = suppliers.find((supplier) => supplier.pemasok_id === form.pemasokId)?.nama ?? "Tidak ditautkan";
  const accountsErrorMessage = accountsError instanceof Error ? accountsError.message : "Saldo akun uang belum dapat diverifikasi.";

  return (
    <>
      <Card className="gap-0 rounded-2xl border-border/70 py-0 shadow-none">
        <CardHeader className="border-b border-border/60 px-3.5 py-3"><CardTitle className="text-[13px]">Tinjau Pembelian</CardTitle></CardHeader>
        <CardContent className="space-y-2 p-3">
          <ReviewRow label="Pemasok" value={supplierName} />
          <ReviewRow label="Nomor Pembelian" value={displayPurchaseNumber} />
          <ReviewRow label="Tanggal" value={form.tanggalPembelian} />
          <ReviewRow label="Catatan" value={form.catatan || "-"} />
        </CardContent>
      </Card>

      <Card className="gap-0 rounded-2xl border-border/70 py-0 shadow-none">
        <CardHeader className="flex-row items-center justify-between border-b border-border/60 px-3.5 py-3">
          <CardTitle className="text-[13px]">Daftar Item</CardTitle>
          <Button variant="outline" size="sm" className="rounded-xl" onClick={onBack}>
            <ChevronDown className="size-4 rotate-90" />Ubah
          </Button>
        </CardHeader>
        <CardContent className="space-y-1.5 p-3">
          {(form.lines ?? []).map((line, index) => {
            const productName = catalog.find((item) => item.barang_id === line.barangId)?.nama ?? "Barang";
            const variantName = line.varianBarangId
              ? variants.find((variant) => variant.varian_barang_id === line.varianBarangId)?.nama ?? "Varian tidak ditemukan"
              : "Tanpa varian";
            return (
              <div key={index} className="flex items-center gap-2.5 rounded-xl border border-border/70 p-2.5">
                <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-[10px] font-bold">{index + 1}</div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{productName}</p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">{variantName} · {line.jumlah} × {formatPurchaseMoney(Number(line.unitPrice || 0), "IDR")}</p>
                </div>
                <p className="shrink-0 text-sm font-bold">{formatPurchaseMoney(Number(line.jumlah || 0) * Number(line.unitPrice || 0), "IDR")}</p>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card className="rounded-2xl border-primary/15 bg-primary/[0.025] py-0 shadow-none">
        <CardContent className="p-3.5">
          <p className="text-[10px] text-muted-foreground">Total pembelian</p>
          <p className="mt-0.5 text-[24px] font-bold tracking-tight tabular-nums">{formatPurchaseMoney(totalPreview, "IDR")}</p>
          <p className="mt-0.5 text-[9px] text-muted-foreground">Dihitung ulang saat disimpan.</p>
        </CardContent>
      </Card>

      {!editing ? (
        <Card className="rounded-2xl shadow-sm">
          <CardHeader>
            <CardTitle className="text-base">Langkah berikutnya</CardTitle>
            <p className="text-sm text-muted-foreground">Pembayaran bisa dilakukan sekarang atau dilanjutkan nanti dari Keuangan.</p>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2">
            <button type="button" onClick={() => onPaymentModeChange("draft")} className={paymentMode === "draft" ? "rounded-xl border border-primary bg-primary/[0.035] p-3 text-left ring-1 ring-primary/20" : "rounded-xl border p-3 text-left hover:bg-muted/40"}>
              <p className="text-sm font-semibold">Simpan sebagai draft</p>
              <p className="mt-1 text-xs text-muted-foreground">Pembayaran bisa dicatat nanti dari menu Keuangan.</p>
            </button>
            <button type="button" onClick={() => onPaymentModeChange("pay_now")} className={paymentMode === "pay_now" ? "rounded-xl border border-primary bg-primary/[0.035] p-3 text-left ring-1 ring-primary/20" : "rounded-xl border p-3 text-left hover:bg-muted/40"}>
              <p className="text-sm font-semibold">Bayar sekarang</p>
              <p className="mt-1 text-xs text-muted-foreground">Pilih akun uang; pembelian dan pengeluaran dicatat bersama.</p>
            </button>
          </CardContent>
        </Card>
      ) : null}

      {feedback && paymentMode === "pay_now" ? (
        <Alert variant="destructive"><AlertTitle>Pembayaran belum dapat diselesaikan</AlertTitle><AlertDescription>{feedback}</AlertDescription></Alert>
      ) : null}

      {paymentMode === "pay_now" && !editing ? (
        <>
          {accountsError ? <Alert variant="destructive"><AlertTitle>Akun uang belum dapat dimuat</AlertTitle><AlertDescription>{accountsErrorMessage}</AlertDescription></Alert> : null}
          {totalPreview <= 0 ? <Alert variant="destructive"><AlertTitle>Total belum valid</AlertTitle><AlertDescription>Isi nominal harga beli agar pembayaran dapat dicatat.</AlertDescription></Alert> : null}
          <FinanceCashout
            accounts={accounts}
            amount={totalPreview}
            allocations={allocations}
            onAllocationsChange={onAllocationsChange}
            onProceed={() => onCommit("pay_now")}
            disabled={!mutationEnabled || busy || accountsPending || Boolean(accountsError) || totalPreview <= 0}
            isPending={busy}
            setupHref={setupHref}
            title="Bayar pembelian dari akun uang"
            description="Saldo diperiksa ulang oleh server. Jika dana tidak cukup, sistem menolak pembayaran dan pembelian tidak akan diselesaikan."
            submitLabel="Selesaikan Pembelian & Catat Pembayaran"
            pendingLabel="Mencatat pembelian dan pembayaran…"
          />
        </>
      ) : (
        <div className="sticky bottom-2 z-20 flex gap-2 rounded-2xl border bg-background/95 p-2 shadow-lg backdrop-blur">
          <Button variant="outline" className="h-12 flex-1 rounded-xl" onClick={onBack}>Kembali</Button>
          <Button className="h-12 flex-1 rounded-xl" disabled={!mutationEnabled || busy} onClick={() => onCommit("draft")}>
            {busy ? <Loader2 className="animate-spin" /> : <Check />}Simpan Draft
          </Button>
        </div>
      )}
    </>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return <div className="grid gap-1 rounded-xl border p-3 sm:grid-cols-[140px_1fr]"><p className="text-xs text-muted-foreground">{label}</p><p className="break-words text-sm font-medium">{value}</p></div>;
}

function fromDetail(detail: PurchaseDetail): CreatePurchaseDraftInput {
  return {
    pemasokId: detail.pemasok_id,
    nomorPembelian: detail.nomor_pembelian,
    tanggalPembelian: detail.tanggal_pembelian,
    catatan: detail.catatan ?? "",
    lines: detail.lines.map((line) => ({
      barangId: line.barang_id,
      varianBarangId: line.varian_barang_id,
      deskripsi: line.deskripsi,
      jumlah: String(line.jumlah),
      unitPrice: String(line.unit_price),
    })),
  };
}
