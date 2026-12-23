import { createClientId } from "@/lib/client-id";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, Edit3, Phone, Mail, MapPin, ShoppingBag } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import {
  getPemasokContext,
  getProcurementCapabilities,
  getSupplier,
  listSupplierPurchases,
  setSupplierStatus,
} from "@/features/pemasok";
import {
  formatProcurementDate,
  formatPurchaseMoney,
  purchaseStatusLabel,
  supplierStatusLabel,
  supplierStatusVariant,
} from "@/features/pemasok";
import { paths } from "@/routes/paths";

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "PS";
}

export function SupplierShow() {
  const { id } = useParams<{ id: string }>();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const queryClient = useQueryClient();

  const context = useQuery({ queryKey: ["pemasok", "context"], queryFn: getPemasokContext, staleTime: 60_000 });
  const supplier = useQuery({
    queryKey: ["pemasok", "detail", context.data?.usahaId, id],
    queryFn: () => getSupplier(context.data!.usahaId, id!),
    enabled: Boolean(context.data?.usahaId && id),
    retry: false,
  });
  const purchases = useQuery({
    queryKey: ["pemasok", "purchase-history", context.data?.usahaId, id],
    queryFn: () => listSupplierPurchases(context.data!.usahaId, id!),
    enabled: Boolean(context.data?.usahaId && id),
  });
  const statusMutation = useMutation({
    mutationFn: async (nextStatus: "active" | "inactive") => {
      if (!context.data || !supplier.data || !id) throw new Error("Konteks pemasok belum siap.");
      return setSupplierStatus(
        context.data.usahaId,
        id,
        nextStatus,
        supplier.data.updated_at,
        { idempotencyKey: createClientId(), requestId: createClientId() },
      );
    },
    onSuccess: async () => {
      setConfirmOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["pemasok"] });
    },
  });

  if (context.isPending || supplier.isPending || purchases.isPending) {
    return <div className="space-y-4"><div className="h-24 animate-pulse rounded-2xl bg-muted" /><div className="h-56 animate-pulse rounded-2xl bg-muted" /><div className="h-48 animate-pulse rounded-2xl bg-muted" /></div>;
  }

  if (context.error || supplier.error || purchases.error || !supplier.data) {
    return (
      <div className="space-y-4">
        <Button asChild variant="ghost" size="icon" className="rounded-xl"><Link to={paths.pemasok} aria-label="Kembali ke pemasok"><ArrowLeft /></Link></Button>
        <Alert variant="destructive"><AlertTitle>Detail pemasok tidak tersedia</AlertTitle><AlertDescription>{context.error?.message ?? supplier.error?.message ?? purchases.error?.message ?? "Pemasok tidak ditemukan atau Anda tidak memiliki akses."}</AlertDescription></Alert>
      </div>
    );
  }

  const supplierData = supplier.data;
  const capabilities = getProcurementCapabilities();
  const isActive = supplierData.status === "active";

  return (
    <div className="space-y-4 pb-24 lg:space-y-5 lg:pb-10">
      <header className="flex min-w-0 items-center gap-2.5">
        <Button asChild variant="outline" size="icon" className="size-9 shrink-0 rounded-xl" aria-label="Kembali ke pemasok"><Link to={paths.pemasok}><ArrowLeft className="size-4" /></Link></Button>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] text-muted-foreground">Pemasok</p>
          <h1 className="truncate text-[20px] font-bold leading-6 tracking-tight sm:text-[23px]">{supplierData.nama}</h1>
        </div>
        <Badge variant={supplierStatusVariant(supplierData.status)} className="shrink-0 rounded-full text-[10px]">{supplierStatusLabel(supplierData.status)}</Badge>
      </header>

      <Card className="rounded-2xl border-border/70 shadow-none">
        <CardContent className="flex min-w-0 items-center gap-2.5 p-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-xs font-bold text-muted-foreground">{initials(supplierData.nama)}</div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[11px] font-semibold">{supplierData.nomor_telepon || "Telepon belum dicatat"}</p>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{supplierData.email || "Email belum dicatat"}</p>
          </div>
          <div className="mr-1 hidden text-right min-[480px]:block">
            <p className="text-[10px] font-semibold tabular-nums">{purchases.data.length}</p>
            <p className="text-[9px] text-muted-foreground">Pembelian</p>
          </div>
          <Button asChild size="sm" variant="outline" className="h-8 shrink-0 rounded-lg px-2.5 text-[10px]"><Link to={paths.pemasok + "/" + supplierData.pemasok_id + "/edit"}><Edit3 className="size-3.5" />Ubah</Link></Button>
        </CardContent>
      </Card>

      <Tabs defaultValue="info" className="space-y-3">
        <TabsList className="grid w-full grid-cols-2 rounded-xl border border-border/70 bg-muted/40 p-1">
          <TabsTrigger value="info">Informasi</TabsTrigger>
          <TabsTrigger value="history">Riwayat Pembelian</TabsTrigger>
        </TabsList>

        <TabsContent value="info" className="space-y-3">
          <Card className="gap-0 rounded-2xl border-border/70 py-0 shadow-none">
            <CardHeader className="border-b border-border/60 px-3.5 py-3"><CardTitle className="text-[13px]">Kontak Pemasok</CardTitle></CardHeader>
            <CardContent className="space-y-3 p-3.5">
              <InfoRow icon={<Phone className="size-4" />} label="Telepon" value={supplierData.nomor_telepon ?? "-"} />
              <InfoRow icon={<Mail className="size-4" />} label="Email" value={supplierData.email ?? "-"} />
              <InfoRow icon={<MapPin className="size-4" />} label="Alamat" value={supplierData.alamat ?? "-"} />
              {supplierData.catatan ? <div className="rounded-xl border border-border/70 bg-muted/20 px-3 py-2.5"><p className="text-[9px] text-muted-foreground">Catatan</p><p className="mt-0.5 whitespace-pre-wrap text-[11px] leading-4">{supplierData.catatan}</p></div> : null}
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-border/70 py-0 shadow-none">
            <CardContent className="flex items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold">Status penggunaan</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">{isActive ? "Tersedia untuk pembelian baru" : "Tidak tersedia untuk pembelian baru"}</p>
              </div>
              <Button
                size="sm"
                className="h-8 shrink-0 rounded-lg px-2.5 text-[10px]"
                variant={isActive ? "outline" : "default"}
                disabled={!capabilities.mutation || statusMutation.isPending}
                onClick={() => isActive ? setConfirmOpen(true) : statusMutation.mutate("active")}
              >
                {statusMutation.isPending ? "Menyimpan..." : isActive ? "Nonaktifkan" : "Aktifkan"}
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="history" className="space-y-3">
          <Card className="gap-0 rounded-2xl border-border/70 py-0 shadow-none">
            <CardHeader className="border-b border-border/60 px-3.5 py-3"><CardTitle className="text-[13px]">Riwayat Pembelian <span className="ml-1 text-[10px] font-normal text-muted-foreground">{purchases.data.length}</span></CardTitle></CardHeader>
            <CardContent className="space-y-1.5 p-3">
              {(purchases.data ?? []).length === 0 ? (
                <div className="flex min-h-32 flex-col items-center justify-center gap-2 text-center"><ShoppingBag className="size-6 text-muted-foreground" /><p className="text-xs font-semibold">Belum ada riwayat pembelian</p></div>
              ) : (purchases.data ?? []).map((purchase) => (
                <Link key={purchase.pembelian_id} to={paths.pembelian + "/" + purchase.pembelian_id} className="flex items-center gap-2.5 rounded-xl border border-border/70 p-2.5 transition-colors hover:bg-muted/30">
                  <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300"><ShoppingBag className="size-3.5" /></div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-semibold">{purchase.nomor_pembelian}</p>
                    <p className="mt-0.5 text-[9px] text-muted-foreground">{formatProcurementDate(purchase.tanggal_pembelian)} · {purchase.line_count} item</p>
                    <p className="mt-0.5 text-[11px] font-bold">{formatPurchaseMoney(purchase.total_amount, purchase.currency_code)}</p>
                  </div>
                  <div className="flex items-center gap-1.5"><Badge variant="outline" className={["rounded-full px-2 py-0.5 text-[9px]", purchase.status === "completed" ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground" : purchase.status === "cancelled" ? "border-rose-200 bg-rose-50 text-rose-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground" : "border-amber-200 bg-amber-50 text-amber-800 dark:border-border/70 dark:bg-muted/35 dark:text-foreground"].join(" ")}>{purchaseStatusLabel(purchase.status)}</Badge><ChevronRight className="size-3.5 text-muted-foreground" /></div>
                </Link>
              ))}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {statusMutation.error ? <Alert variant="destructive"><AlertTitle>Status pemasok belum berubah</AlertTitle><AlertDescription>{statusMutation.error instanceof Error ? statusMutation.error.message : "Perubahan status pemasok gagal."}</AlertDescription></Alert> : null}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="rounded-2xl sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Nonaktifkan Pemasok?</DialogTitle>
            <DialogDescription>Pemasok ini tidak akan tersedia untuk pembelian baru. Riwayat pembelian tetap dipertahankan.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col gap-2 sm:flex-row">
            <Button variant="outline" className="w-full rounded-xl sm:w-auto" onClick={() => setConfirmOpen(false)}>Batal</Button>
            <Button variant="destructive" className="w-full rounded-xl sm:w-auto" disabled={statusMutation.isPending} onClick={() => statusMutation.mutate("inactive")}>{statusMutation.isPending ? "Menyimpan..." : "Nonaktifkan"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function InfoRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="flex items-start gap-3 border-b pb-3 last:border-0 last:pb-0"><div className="mt-0.5 text-muted-foreground">{icon}</div><div className="min-w-0"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 break-words text-sm font-medium">{value}</p></div></div>;
}
