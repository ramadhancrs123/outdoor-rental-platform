import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, Check, Edit3, Info, ShoppingBag } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";

import { registerInventoryUnit } from "@/features/inventaris";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import {
  getPemasokContext,
  getPurchase,
  formatProcurementDate,
  formatProcurementDateTime,
  formatPurchaseMoney,
  purchaseStatusLabel,
  type PurchaseLineItem,
} from "@/features/pemasok";
import { paths } from "@/routes/paths";

export function PurchaseShow() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [registeringLineId, setRegisteringLineId] = useState<string | null>(null);
  const [inventoryFeedback, setInventoryFeedback] = useState<string | null>(null);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  const context = useQuery({ queryKey: ["pembelian", "context"], queryFn: getPemasokContext, staleTime: 60_000 });
  const purchase = useQuery({
    queryKey: ["pembelian", "detail", context.data?.usahaId, id],
    queryFn: () => getPurchase(context.data!.usahaId, id!),
    enabled: Boolean(context.data?.usahaId && id),
    retry: false,
  });

  if (context.isPending || purchase.isPending) {
    return <div className="space-y-4"><div className="h-24 animate-pulse rounded-2xl bg-muted" /><div className="h-64 animate-pulse rounded-2xl bg-muted" /><div className="h-48 animate-pulse rounded-2xl bg-muted" /></div>;
  }

  if (context.error || purchase.error || !purchase.data) {
    return (
      <div className="space-y-4">
        <Button asChild variant="ghost" size="icon" className="rounded-xl"><Link to={paths.pembelian} aria-label="Kembali ke pembelian"><ArrowLeft /></Link></Button>
        <Alert variant="destructive"><AlertTitle>Detail pembelian tidak tersedia</AlertTitle><AlertDescription>{context.error?.message ?? purchase.error?.message ?? "Pembelian tidak ditemukan atau Anda tidak memiliki akses."}</AlertDescription></Alert>
      </div>
    );
  }

  const item = purchase.data;
  const pendingInventoryUnits = item.lines.reduce((sum, line) => sum + Math.max(0, Number(line.remaining_unit_count ?? 0)), 0);
  const quantityReviewCount = item.lines.filter((line) => line.quantity_needs_review).length;
  const hasRegisteredUnits = item.lines.some((line) => Number(line.registered_unit_count ?? 0) > 0);

  const registerRemainingUnits = async (line: PurchaseLineItem) => {
    if (!context.data?.usahaId) return;
    const quantity = Number(line.jumlah);
    const remaining = Math.max(0, Math.floor(Number.isFinite(quantity) ? quantity : 0) - Number(line.registered_unit_count ?? 0));
    if (line.quantity_needs_review) { setInventoryError("Periksa jumlah barang sebelum mendaftarkan unit."); return; }
    if (!line.barang_id) { setInventoryError("Item belum terhubung ke barang katalog."); return; }
    if (remaining < 1) return;
    setRegisteringLineId(line.detail_pembelian_id);
    setInventoryError(null);
    setInventoryFeedback(null);
    let done = 0;
    try {
      for (let i = 0; i < remaining; i += 1) {
        await registerInventoryUnit(context.data.usahaId, {
          barangId: line.barang_id,
          varianBarangId: line.varian_barang_id,
          kodeUnit: "",
          lokasiId: null,
          tanggalDiperoleh: item.tanggal_pembelian,
          sumberPembelianDetailId: line.detail_pembelian_id,
          catatanInternal: "Didaftarkan dari pembelian " + item.nomor_pembelian,
        });
        done += 1;
      }
      setInventoryFeedback(done + " unit berhasil didaftarkan.");
    } catch (error) {
      setInventoryError((done ? done + " unit berhasil; " : "") + (error instanceof Error ? error.message : "Pendaftaran unit gagal."));
    } finally {
      await purchase.refetch();
      await queryClient.invalidateQueries({ queryKey: ["inventaris"] });
      setRegisteringLineId(null);
    }
  };

  return (
    <div className="space-y-4 pb-24 lg:space-y-5 lg:pb-10">
      <header className="flex min-w-0 items-center gap-2.5">
        <Button asChild variant="outline" size="icon" className="size-9 shrink-0 rounded-xl" aria-label="Kembali ke pembelian"><Link to={paths.pembelian}><ArrowLeft className="size-4" /></Link></Button>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] text-muted-foreground">Pembelian</p>
          <h1 className="truncate text-[20px] font-bold leading-6 tracking-tight sm:text-[23px]">{item.nomor_pembelian}</h1>
        </div>
        <Badge variant="outline" className={["shrink-0 rounded-full text-[10px]", item.status === "completed" ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground" : item.status === "cancelled" ? "border-rose-200 bg-rose-50 text-rose-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground" : "border-amber-200 bg-amber-50 text-amber-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground"].join(" ")}>{purchaseStatusLabel(item.status)}</Badge>
      </header>

      <Card className="rounded-2xl border-border/70 shadow-none">
        <CardContent className="space-y-2.5 p-3">
          <div className="flex items-center gap-2.5">
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><ShoppingBag className="size-4" /></div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-semibold">{item.pemasok_nama ?? "Pemasok tidak dicatat"}</p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">{formatProcurementDate(item.tanggal_pembelian)} · {item.line_count} item</p>
            </div>
            <div className="text-right"><p className="text-[9px] text-muted-foreground">Total</p><p className="text-[13px] font-bold tabular-nums">{formatPurchaseMoney(item.total_amount, item.currency_code)}</p></div>
          </div>
          {item.status === "draft" ? <div className="flex flex-wrap gap-1.5 border-t border-border/60 pt-2">
            <Button asChild variant="outline" size="sm" className="h-8 rounded-lg px-2.5 text-[10px]"><Link to={paths.keuangan + "/pengeluaran/create?sourceType=purchase&sourceId=" + encodeURIComponent(item.pembelian_id)}>Catat Pengeluaran</Link></Button>
            {hasRegisteredUnits ? <span className="self-center text-[9px] text-muted-foreground">Detail terkunci karena unit sudah didaftarkan.</span> : <Button asChild size="sm" className="h-8 rounded-lg px-2.5 text-[10px]"><Link to={paths.pembelian + "/" + item.pembelian_id + "/edit"}><Edit3 className="size-3.5" />Ubah Draf</Link></Button>}
          </div> : null}
        </CardContent>
      </Card>

      {pendingInventoryUnits > 0 || quantityReviewCount > 0 ? (
        <Alert className="border-amber-300/70 bg-amber-500/[0.08] text-amber-950 dark:text-amber-100">
          <AlertCircle className="size-4" />
          <AlertTitle>Barang belum lengkap di inventaris</AlertTitle>
          <AlertDescription>
            {pendingInventoryUnits > 0 ? pendingInventoryUnits + " unit belum didaftarkan. " : ""}
            {quantityReviewCount > 0 ? quantityReviewCount + " item memiliki jumlah yang perlu diperiksa. " : ""}
            Buka tab Item, lalu daftarkan unit yang benar. Kode unit dibuat otomatis.
          </AlertDescription>
        </Alert>
      ) : null}
      {inventoryFeedback ? <Alert className="border-emerald-200 bg-emerald-50/70 dark:border-border/70 dark:bg-muted/35"><Check className="size-4 text-emerald-700 dark:text-primary" /><AlertTitle>Inventaris diperbarui</AlertTitle><AlertDescription>{inventoryFeedback}</AlertDescription></Alert> : null}
      {inventoryError ? <Alert variant="destructive"><AlertCircle className="size-4" /><AlertTitle>Unit belum seluruhnya didaftarkan</AlertTitle><AlertDescription>{inventoryError}</AlertDescription></Alert> : null}

      <Tabs defaultValue="summary" className="space-y-3">
        <TabsList className="grid w-full grid-cols-2 rounded-xl border border-border/70 bg-muted/40 p-1">
          <TabsTrigger value="summary">Ringkasan</TabsTrigger>
          <TabsTrigger value="items">Item</TabsTrigger>
        </TabsList>

        <TabsContent value="summary" className="space-y-3">
          <Card className="gap-0 rounded-2xl border-border/70 py-0 shadow-none">
            <CardHeader className="border-b border-border/60 px-3.5 py-3"><CardTitle className="text-[13px]">Ringkasan Pembelian</CardTitle></CardHeader>
            <CardContent className="space-y-3 p-3.5">
              <div className="grid grid-cols-2 gap-3">
                <InfoRow label="Pemasok" value={item.pemasok_nama ?? "Tidak dicatat"} />
                <InfoRow label="Tanggal" value={formatProcurementDate(item.tanggal_pembelian)} />
              </div>
              {item.catatan ? <InfoRow label="Catatan" value={item.catatan} /> : null}
              <div className="rounded-xl bg-primary/[0.055] px-3 py-2.5">
                <p className="text-[9px] text-muted-foreground">Total pembelian · {item.line_count} item</p>
                <p className="mt-0.5 text-[23px] font-bold tracking-tight tabular-nums">{formatPurchaseMoney(item.total_amount, item.currency_code)}</p>
              </div>
            </CardContent>
          </Card>

          <Alert className="py-2.5"><Info className="size-4" /><AlertTitle className="text-xs">{item.status === "draft" ? "Menunggu pembayaran dan penerimaan" : "Pembelian telah diterima"}</AlertTitle><AlertDescription className="text-[10px] leading-4">{item.status === "draft" ? "Selesaikan pembelian untuk mencatat pembayaran dan memproses barang sesuai pengaturan stok katalog." : "Penerimaan barang, inventaris, dan pembaruan HPP sudah diproses bersama penyelesaian pembelian."}</AlertDescription></Alert>

          {(item.receiving?.state ?? "not_received") === "received" ? (
            <Card className="gap-0 rounded-2xl border-border/70 py-0 shadow-none">
              <CardHeader className="border-b border-border/60 px-3.5 py-3"><CardTitle className="text-[13px]">Bukti Penerimaan</CardTitle></CardHeader>
              <CardContent className="space-y-2.5 p-3">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-muted/35 p-3"><p className="text-[10px] text-muted-foreground">Nomor penerimaan</p><p className="mt-1 text-sm font-bold">{item.receiving.nomor_penerimaan ?? "-"}</p></div>
                  <div className="rounded-xl bg-muted/35 p-3"><p className="text-[10px] text-muted-foreground">Waktu diterima</p><p className="mt-1 text-sm font-semibold">{item.receiving.received_at ? formatProcurementDateTime(item.receiving.received_at) : "-"}</p></div>
                </div>
                <div className="space-y-2">
                  {(item.receiving.details ?? []).map((detail) => {
                    const line = item.lines.find((candidate) => candidate.detail_pembelian_id === detail.detail_pembelian_id);
                    const modeLabel = detail.inventory_mode === "serialized" ? "Unit fisik" : detail.inventory_mode === "quantity" ? "Stok kuantitas" : "Tanpa stok";
                    return (
                      <div key={detail.detail_penerimaan_pembelian_id} className="flex items-center gap-3 rounded-xl border p-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold">{line?.barang_nama ?? "Barang"}{line?.varian_nama ? " · " + line.varian_nama : ""}</p>
                          <p className="mt-0.5 text-[10px] text-muted-foreground">{modeLabel} · {detail.quantity_received} × {formatPurchaseMoney(detail.unit_cost, item.currency_code)}</p>
                        </div>
                        <p className="shrink-0 text-xs font-bold">{formatPurchaseMoney(detail.subtotal_cost, item.currency_code)}</p>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          ) : null}

          <Card className="rounded-2xl">
            <CardContent className="flex items-center justify-between gap-3 p-4 text-xs text-muted-foreground">
              <span>Diperbarui {formatProcurementDateTime(item.updated_at)}</span>
              <Badge variant="outline" className="rounded-full">{item.currency_code}</Badge>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="items" className="space-y-3">
          <Card className="gap-0 rounded-2xl border-border/70 py-0 shadow-none">
            <CardHeader className="border-b border-border/60 px-3.5 py-3"><CardTitle className="text-[13px]">Daftar Item</CardTitle></CardHeader>
            <CardContent className="space-y-2.5 p-3">
              {item.lines.length === 0 ? (
                <div className="flex min-h-44 flex-col items-center justify-center gap-2 text-center"><ShoppingBag className="size-7 text-muted-foreground" /><p className="font-semibold">Belum ada item</p><p className="text-sm text-muted-foreground">Draft ini belum memiliki line item.</p></div>
              ) : (
                <>
                  <div className="space-y-3 md:hidden">
                    {item.lines.map((line) => (
                      <div key={line.detail_pembelian_id} className="rounded-xl border border-border/70 p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0"><p className="text-[12px] font-semibold">{line.barang_nama ?? "Barang tidak ditemukan"}</p><p className="mt-0.5 text-[10px] text-muted-foreground">{line.varian_nama ?? "Tanpa varian"}</p></div>
                          <p className="shrink-0 text-[12px] font-bold">{formatPurchaseMoney(line.subtotal, item.currency_code)}</p>
                        </div>
                        <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-border/60 pt-2.5 text-xs">
                          <div><p className="text-xs text-muted-foreground">Jumlah</p><p className="mt-1 font-medium">{line.jumlah}</p></div>
                          <div><p className="text-xs text-muted-foreground">Harga / unit</p><p className="mt-1 font-medium">{formatPurchaseMoney(line.unit_price, item.currency_code)}</p></div>
                        </div>
                        <InventoryProgressControl line={line} purchaseStatus={item.status} loading={registeringLineId === line.detail_pembelian_id} disabled={registeringLineId !== null} onRegister={() => void registerRemainingUnits(line)} />
                        {line.deskripsi ? <p className="mt-2 text-[10px] leading-4 text-muted-foreground">{line.deskripsi}</p> : null}
                      </div>
                    ))}
                  </div>
                  <div className="hidden overflow-hidden rounded-xl border md:block">
                    <table className="w-full text-sm">
                      <thead className="border-b bg-muted/35 text-left"><tr><th className="px-4 py-3 font-medium">Barang</th><th className="px-4 py-3 font-medium">Varian</th><th className="px-4 py-3 font-medium">Jumlah</th><th className="px-4 py-3 font-medium">Harga / unit</th><th className="px-4 py-3 font-medium">Subtotal</th><th className="px-4 py-3 font-medium">Inventaris</th></tr></thead>
                      <tbody>
                        {item.lines.map((line) => (
                          <tr key={line.detail_pembelian_id} className="border-b last:border-0">
                            <td className="px-4 py-3 font-medium">{line.barang_nama ?? "Barang tidak ditemukan"}</td>
                            <td className="px-4 py-3">{line.varian_nama ?? "-"}</td>
                            <td className="px-4 py-3">{line.jumlah}</td>
                            <td className="px-4 py-3">{formatPurchaseMoney(line.unit_price, item.currency_code)}</td>
                            <td className="px-4 py-3 font-semibold">{formatPurchaseMoney(line.subtotal, item.currency_code)}</td>
                            <td className="min-w-56 px-4 py-3"><InventoryProgressControl line={line} purchaseStatus={item.status} loading={registeringLineId === line.detail_pembelian_id} disabled={registeringLineId !== null} onRegister={() => void registerRemainingUnits(line)} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><p className="text-[9px] text-muted-foreground">{label}</p><p className="mt-0.5 break-words text-[11px] font-semibold whitespace-pre-wrap">{value}</p></div>;
}


function InventoryProgressControl({
  line,
  purchaseStatus,
  loading,
  disabled,
  onRegister,
}: {
  line: PurchaseLineItem;
  purchaseStatus: string;
  loading: boolean;
  disabled: boolean;
  onRegister: () => void;
}) {
  const planned = Number(line.jumlah);
  const wholeQuantity = Number.isFinite(planned) && planned > 0 ? Math.floor(planned) : 0;
  const registered = Math.max(0, Number(line.registered_unit_count ?? 0));
  const received = Math.max(0, Number(line.received_quantity ?? 0));
  const mode = line.inventory_mode_snapshot ?? null;

  if (mode === "serialized") {
    return (
      <div className="mt-3 space-y-2 rounded-xl border bg-muted/20 p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold">Unit fisik</p>
          <Badge variant="outline" className="rounded-full border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground">{registered}/{wholeQuantity} unit diterima</Badge>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          Unit fisik dibuat otomatis dan terhubung ke pembelian ini. Status unit menentukan kapan barang siap digunakan.
        </p>
        {registered < wholeQuantity ? <p className="text-xs font-medium text-amber-700">Penerimaan unit belum lengkap. Periksa detail receiving sebelum digunakan.</p> : null}
      </div>
    );
  }

  if (mode === "quantity") {
    return (
      <div className="mt-3 space-y-2 rounded-xl border bg-muted/20 p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold">Stok kuantitas</p>
          <Badge variant="outline" className="rounded-full border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground">{received} unit diterima</Badge>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          Jumlah stok dan HPP diperbarui otomatis saat barang diterima.
        </p>
      </div>
    );
  }

  if (mode === "untracked") {
    return (
      <div className="mt-3 space-y-2 rounded-xl border bg-muted/20 p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold">Tanpa pengurangan stok</p>
          <Badge variant="outline" className="rounded-full">HPP diperbarui</Badge>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          Tidak membuat saldo stok. Biaya pembelian menjadi HPP acuan penjualan.
        </p>
      </div>
    );
  }

  if (purchaseStatus !== "completed") {
    return (
      <div className="mt-3 rounded-xl border border-dashed bg-muted/20 p-3">
        <p className="text-xs font-semibold">Menunggu pembayaran dan receiving</p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">Selesaikan pembelian agar barang diproses sesuai pengaturan stok katalog.</p>
      </div>
    );
  }

  // Compatibility path for purchases completed before automatic receiving was introduced.
  const remaining = Math.max(0, wholeQuantity - registered);
  return (
    <div className="mt-3 space-y-2 rounded-xl border bg-muted/20 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold">Receiving pembelian lama</p>
        <Badge variant="outline" className={remaining > 0 || line.quantity_needs_review
          ? "rounded-full border-amber-300 bg-amber-50 text-amber-800"
          : "rounded-full border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground"}>
          {registered}/{wholeQuantity} unit
        </Badge>
      </div>
      {line.quantity_needs_review ? (
        <p className="text-xs leading-5 text-amber-800">Jumlah historis perlu diperiksa. Jangan mendaftarkan unit sebelum jumlah dipastikan.</p>
      ) : !line.barang_id ? (
        <p className="text-xs leading-5 text-muted-foreground">Item belum terhubung ke barang katalog.</p>
      ) : remaining > 0 ? (
        <>
          <p className="text-xs leading-5 text-muted-foreground">{remaining} unit historis belum didaftarkan.</p>
          <Button type="button" variant="outline" size="sm" className="w-full rounded-xl" disabled={disabled || loading} onClick={onRegister}>
            {loading ? <Check className="size-3.5 animate-pulse" /> : <ShoppingBag className="size-3.5" />}
            {loading ? "Mendaftarkan unit…" : "Daftarkan " + remaining + " unit"}
          </Button>
        </>
      ) : (
        <p className="text-xs leading-5 text-emerald-700 dark:text-primary">Unit historis yang tercatat sudah terhubung dengan inventaris.</p>
      )}
    </div>
  );
}
