import { createClientId } from "@/lib/client-id";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, CheckCircle2, ClipboardCheck, Package, Search, Wrench } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  createMaintenance,
  getPerawatanContext,
  listMaintenanceInspectionCandidates,
  listMaintenanceUnitCandidates,
  reconcileMaintenanceCommand,
} from "@/features/perawatan";
import { formatMaintenanceDateTime, semanticMaintenanceLabel } from "@/features/perawatan/utils";
import { paths } from "@/routes/paths";

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function defaultMaintenanceType(decision: string) {
  if (decision === "cleaning_required") return "cleaning";
  if (decision === "maintenance_required") return "repair";
  return "inspection_follow_up";
}

function defaultMaintenanceDescription(decision: string, findingSummary: string | null) {
  const summary = findingSummary?.trim();
  const suffix = summary ? " Temuan: " + summary : "";
  if (decision === "cleaning_required") return "Pembersihan setelah pemeriksaan." + suffix;
  if (decision === "maintenance_required") return "Perbaikan setelah pemeriksaan." + suffix;
  return "Tindak lanjut hasil pemeriksaan." + suffix;
}

export function PerawatanCreate() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const [step, setStep] = useState(1);
  const [source, setSource] = useState<"inspection" | "manual">(
    searchParams.get("pemeriksaan_id") ? "inspection" : "inspection",
  );
  const [inspectionSearch, setInspectionSearch] = useState("");
  const [unitSearch, setUnitSearch] = useState("");
  const [inspectionId, setInspectionId] = useState(searchParams.get("pemeriksaan_id") ?? "");
  const [unitId, setUnitId] = useState(searchParams.get("unit_id") ?? "");
  const [type, setType] = useState("repair");
  const [description, setDescription] = useState("");
  const [executor, setExecutor] = useState("");
  const [cost, setCost] = useState("");
  const [notes, setNotes] = useState("");
  const [errorFeedback, setErrorFeedback] = useState("");
  const [unknownKey, setUnknownKey] = useState("");

  const context = useQuery({
    queryKey: ["perawatan", "context"],
    queryFn: getPerawatanContext,
    staleTime: 60_000,
  });

  const inspections = useQuery({
    queryKey: ["perawatan", "inspection-candidates", context.data?.usahaId, inspectionSearch],
    queryFn: () => listMaintenanceInspectionCandidates(context.data!.usahaId, inspectionSearch),
    enabled: Boolean(context.data?.usahaId && source === "inspection"),
    staleTime: 10_000,
  });

  const units = useQuery({
    queryKey: ["perawatan", "manual-unit-candidates", context.data?.usahaId, unitSearch],
    queryFn: () => listMaintenanceUnitCandidates(context.data!.usahaId, unitSearch),
    enabled: Boolean(context.data?.usahaId && source === "manual"),
    staleTime: 10_000,
  });

  useEffect(() => {
    if (searchParams.get("pemeriksaan_id")) {
      setSource("inspection");
      setInspectionId(searchParams.get("pemeriksaan_id") ?? "");
    }
    if (searchParams.get("unit_id")) setUnitId(searchParams.get("unit_id") ?? "");
  }, [searchParams]);

  const selectedInspection = useMemo(
    () => inspections.data?.find((item) => item.pemeriksaan_id === inspectionId) ?? null,
    [inspections.data, inspectionId],
  );

  const selectedManualUnit = useMemo(
    () => units.data?.find((item) => item.unit_barang_id === unitId && item.status === "ready") ?? null,
    [units.data, unitId],
  );

  const manualUnitCandidates = units.data;
  const manualUnitGroups = useMemo(() => {
    const groups = new Map<string, NonNullable<typeof manualUnitCandidates>>();
    for (const unit of manualUnitCandidates ?? []) {
      if (unit.status !== "ready") continue;
      const key = [unit.barang_nama ?? "Barang tidak dikenal", unit.varian_nama ?? ""].join("::");
      const group = groups.get(key) ?? [];
      group.push(unit);
      groups.set(key, group);
    }
    return Array.from(groups.entries())
      .map(([key, items]) => ({ key, barang: items[0]?.barang_nama ?? "Barang", varian: items[0]?.varian_nama ?? null, items }))
      .sort((left, right) => (left.barang + (left.varian ?? "")).localeCompare(right.barang + (right.varian ?? ""), "id"));
  }, [manualUnitCandidates]);

  useEffect(() => {
    if (selectedInspection) {
      setUnitId(selectedInspection.unit_barang_id);
      setType(defaultMaintenanceType(selectedInspection.keputusan_operasional));
      setDescription(
        defaultMaintenanceDescription(
          selectedInspection.keputusan_operasional,
          selectedInspection.finding_summary,
        ),
      );
    }
  }, [selectedInspection]);

  useEffect(() => {
    if (!executor.trim() && context.data?.akunAdminNama?.trim()) {
      setExecutor(context.data.akunAdminNama.trim());
    }
  }, [context.data?.akunAdminNama, executor]);

  const selectedUnitLabel =
    source === "inspection"
      ? selectedInspection
        ? (selectedInspection.barang_nama ?? "Barang") + (selectedInspection.varian_nama ? " · " + selectedInspection.varian_nama : "")
        : ""
      : selectedManualUnit
        ? (selectedManualUnit.barang_nama ?? "Barang") + (selectedManualUnit.varian_nama ? " · " + selectedManualUnit.varian_nama : "")
        : "";
  const selectedUnitCode = source === "inspection"
    ? selectedInspection?.kode_unit ?? ""
    : selectedManualUnit?.kode_unit ?? "";


  const sourceReady =
    source === "inspection"
      ? Boolean(selectedInspection)
      : Boolean(selectedManualUnit);

  const detailReady = Boolean(
    type.trim() &&
    description.trim() &&
    (source === "inspection" || notes.trim()),
  );
  const reviewReady = sourceReady && detailReady;

  const mutation = useMutation({
    mutationFn: async () => {
      if (!context.data) throw new Error("Konteks Usaha belum siap.");
      if (!sourceReady) throw new Error(source === "manual" ? "Unit dan alasan maintenance manual wajib diisi." : "Pilih Asal Pemeriksaan.");
      const parsedCost = cost.trim() === "" ? null : Number(cost);
      if (parsedCost !== null && (!Number.isFinite(parsedCost) || parsedCost < 0)) {
        throw new Error("Biaya harus berupa angka nol atau lebih.");
      }
      const key = "create-maintenance-" + createClientId();
      setUnknownKey(key);
      return createMaintenance(
        context.data.usahaId,
        {
          unitBarangId: source === "inspection" ? selectedInspection!.unit_barang_id : selectedManualUnit!.unit_barang_id,
          pemeriksaanId: source === "inspection" ? selectedInspection!.pemeriksaan_id : null,
          jenisPerawatan: type,
          deskripsiPekerjaan: description,
          pelaksana: executor,
          biaya: parsedCost,
          currencyCode: "IDR",
          catatan: notes,
        },
        key,
      );
    },
    onMutate: () => setErrorFeedback(""),
    onSuccess: async (result) => {
      setUnknownKey("");
      await queryClient.invalidateQueries({ queryKey: ["perawatan"] });
      const id = String(result.perawatan_id ?? "");
      if (id) navigate(paths.perawatan + "/" + id);
    },
    onError: (error) => {
      const message = errorMessage(error, "Perawatan gagal dibuat.");
      setErrorFeedback(message);
    },
  });

  if (context.isPending) {
    return <div className="space-y-4"><Skeleton className="h-16 rounded-2xl" /><Skeleton className="h-20 rounded-2xl" /><Skeleton className="h-[520px] rounded-2xl" /></div>;
  }

  if (context.error || !context.data) {
    return <Alert variant="destructive"><AlertTitle>Perawatan belum dapat dibuka</AlertTitle><AlertDescription>{errorMessage(context.error, "Usaha aktif tidak tersedia.")}</AlertDescription></Alert>;
  }

  const stepLabels = ["Sumber & Unit", "Detail Pekerjaan", "Tinjau"];

  const renderSource = () => (
    <div className="space-y-3.5">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted/55 p-1" role="group" aria-label="Asal perawatan">
        <button
          type="button"
          aria-pressed={source === "inspection"}
          onClick={() => { setSource("inspection"); setUnitId(""); }}
          className={["flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-[10px] font-semibold transition-colors sm:text-xs", source === "inspection" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"].join(" ")}
        >
          <ClipboardCheck className="size-3.5 shrink-0" />
          <span className="truncate">Dari Pemeriksaan</span>
        </button>
        <button
          type="button"
          aria-pressed={source === "manual"}
          onClick={() => { setSource("manual"); setInspectionId(""); setUnitId(""); }}
          className={["flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-[10px] font-semibold transition-colors sm:text-xs", source === "manual" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"].join(" ")}
        >
          <Wrench className="size-3.5 shrink-0" />
          <span className="truncate">Pilih Unit Langsung</span>
        </button>
      </div>

      {source === "inspection" ? (
        <div className="space-y-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              id="inspection-search"
              value={inspectionSearch}
              onChange={(e) => setInspectionSearch(e.target.value)}
              placeholder="Cari nama barang, unit, atau temuan..."
              className="h-10 rounded-xl border-border/70 bg-background pl-9 text-xs shadow-none sm:text-sm"
              autoComplete="off"
            />
          </div>
          <div className="max-h-[min(42vh,360px)] space-y-1.5 overflow-y-auto overscroll-contain rounded-xl border border-border/70 bg-muted/15 p-1.5" data-testid="maintenance-inspection-picker">
            {(inspections.data ?? []).map((item) => {
              const selected = item.pemeriksaan_id === inspectionId;
              return (
                <button
                  key={item.pemeriksaan_id}
                  type="button"
                  onClick={() => setInspectionId(item.pemeriksaan_id)}
                  className={["flex w-full min-w-0 items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", selected ? "border-primary/50 bg-primary/[0.055]" : "border-transparent bg-card hover:border-border hover:bg-accent/30"].join(" ")}
                  aria-pressed={selected}
                >
                  <span className={["grid size-8 shrink-0 place-items-center rounded-lg", selected ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"].join(" ")}>
                    {selected ? <Check className="size-4" /> : <Wrench className="size-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-[12px] font-semibold">{item.barang_nama ?? "Barang tidak ditemukan"}{item.varian_nama ? " · " + item.varian_nama : ""}</span>
                      <span className="shrink-0 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800 dark:text-amber-300">{item.finding_count} temuan</span>
                    </span>
                    <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{item.kode_unit} · {semanticMaintenanceLabel(item.keputusan_operasional)}</span>
                    {item.finding_summary ? <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{item.finding_summary}</span> : null}
                  </span>
                  <span className="shrink-0 text-[9px] text-muted-foreground">{formatMaintenanceDateTime(item.diperiksa_at)}</span>
                </button>
              );
            })}
            {inspections.isPending ? <div className="px-3 py-6 text-center text-xs text-muted-foreground">Memuat hasil pemeriksaan…</div> : null}
            {!inspections.isPending && inspections.data?.length === 0 ? <div className="px-3 py-6 text-center text-xs text-muted-foreground">Tidak ada hasil pemeriksaan yang perlu diteruskan.</div> : null}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              id="unit-search"
              value={unitSearch}
              onChange={(e) => setUnitSearch(e.target.value)}
              placeholder="Cari barang, varian, atau kode unit..."
              className="h-10 rounded-xl border-border/70 bg-background pl-9 text-xs shadow-none sm:text-sm"
              autoComplete="off"
            />
          </div>
          <div className="max-h-[min(42vh,360px)] space-y-1.5 overflow-y-auto overscroll-contain rounded-xl border border-border/70 bg-muted/15 p-1.5" data-testid="maintenance-unit-picker">
            {manualUnitGroups.map((group) => (
              <details
                key={group.key}
                open={group.items.some((item) => item.unit_barang_id === unitId)}
                data-testid="maintenance-unit-group"
                className="overflow-hidden rounded-lg border border-transparent bg-card open:border-border/70"
              >
                <summary className="flex cursor-pointer list-none items-center gap-2.5 px-2.5 py-2.5 outline-none transition-colors hover:bg-accent/25 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><Package className="size-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-semibold">{group.barang}{group.varian ? " · " + group.varian : ""}</span>
                    <span className="mt-0.5 block text-[9px] text-muted-foreground">{group.items.length} unit siap disewakan</span>
                  </span>
                  <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300">{group.items.length}</span>
                </summary>
                <div className="space-y-1 border-t border-border/60 bg-muted/15 p-1.5">
                  {group.items.map((item) => {
                    const selected = item.unit_barang_id === unitId;
                    return (
                      <button
                        key={item.unit_barang_id}
                        type="button"
                        onClick={() => setUnitId(item.unit_barang_id)}
                        aria-pressed={selected}
                        className={["flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", selected ? "bg-primary/10 text-primary" : "bg-card hover:bg-accent/40"].join(" ")}
                      >
                        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">{selected ? <Check className="size-3.5" /> : <Wrench className="size-3.5" />}</span>
                        <span className="min-w-0 flex-1 truncate text-[10px] font-medium">{item.kode_unit}</span>
                        <span className="shrink-0 text-[9px] font-semibold">{selected ? "Dipilih" : "Pilih unit"}</span>
                      </button>
                    );
                  })}
                </div>
              </details>
            ))}
            {units.isPending ? <div className="px-3 py-6 text-center text-xs text-muted-foreground">Memuat unit…</div> : null}
            {!units.isPending && manualUnitGroups.length === 0 ? <div className="px-3 py-6 text-center text-xs text-muted-foreground">Tidak ada unit siap yang cocok dengan pencarian.</div> : null}
          </div>
        </div>
      )}

      {sourceReady ? (
        <div className="flex min-w-0 items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.055] px-3 py-2">
          <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[11px] font-semibold">{selectedUnitLabel}</p>
            <p className="truncate text-[9px] text-muted-foreground">{selectedUnitCode} · {source === "inspection" ? "Dari pemeriksaan" : "Unit siap disewakan"}</p>
          </div>
          <span className="shrink-0 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300">Dipilih</span>
        </div>
      ) : null}

      <div className="flex gap-2 border-t border-border/60 pt-3">
        <Button asChild variant="outline" className="h-10 flex-1 rounded-xl text-xs sm:flex-none"><Link to={paths.perawatan}><ArrowLeft className="size-4" />Batal</Link></Button>
        <Button className="h-10 flex-1 rounded-xl text-xs sm:flex-none sm:min-w-44" disabled={!sourceReady} onClick={() => setStep(2)}>Lanjut <ArrowRight className="size-4" /></Button>
      </div>
    </div>
  );


  const renderDetail = () => (
    <div className="space-y-3.5">
      <div className="flex min-w-0 items-center gap-2.5 rounded-xl border border-border/70 bg-muted/20 px-3 py-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Wrench className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-semibold">{selectedUnitLabel || "Unit belum dipilih"}</p>
          <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{selectedUnitCode} · {source === "inspection" ? "Pemeriksaan" : "Manual"}</p>
        </div>
        <button type="button" className="shrink-0 text-[10px] font-semibold text-primary" onClick={() => setStep(1)}>Ubah</button>
      </div>

      <div className="grid gap-3 sm:grid-cols-[180px_minmax(0,1fr)]">
        <label className="grid gap-2 text-sm font-medium">Jenis Perawatan
          <select className="h-10 rounded-xl border border-border/70 bg-background px-3 text-xs" value={type} onChange={(e) => setType(e.target.value)}><option value="repair">Perbaikan</option><option value="cleaning">Pembersihan</option><option value="replacement">Penggantian</option><option value="inspection_follow_up">Tindak lanjut pemeriksaan</option><option value="other">Lainnya</option></select>
        </label>
        <label className="grid gap-2 text-sm font-medium">Deskripsi Pekerjaan
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Contoh: Ganti resleting sisi kiri dan uji buka-tutup." rows={3} className="min-h-[88px] rounded-xl text-xs" />
        </label>
      </div>

      <label className="grid gap-2 text-sm font-medium">Pelaksana
        <Input value={executor} onChange={(e) => setExecutor(e.target.value)} placeholder="Nama pelaksana" className="h-10 rounded-xl text-xs" />
      </label>

      <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
        <label className="grid gap-2 text-sm font-medium">Biaya Perawatan
          <Input type="number" min="0" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="Biaya (opsional)" className="h-10 rounded-xl text-xs" />
        </label>
        <label className="grid gap-2 text-sm font-medium">Mata Uang
          <Input value="IDR" readOnly className="h-10 rounded-xl text-xs" />
        </label>
      </div>

      <label className="grid gap-2 text-sm font-medium">
        {source === "inspection" ? "Catatan" : "Alasan perawatan manual *"}
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={source === "inspection" ? "Catatan tambahan (opsional)" : "Alasan perawatan manual"} rows={2} className="min-h-[70px] rounded-xl text-xs" required={source === "manual"} />
      </label>

      <div className="flex gap-2 border-t border-border/60 pt-3">
        <Button variant="outline" className="h-10 flex-1 rounded-xl text-xs" onClick={() => setStep(1)}><ArrowLeft className="size-4" />Kembali</Button>
        <Button className="h-10 flex-1 rounded-xl text-xs" disabled={!detailReady || (source === "manual" && !notes.trim())} onClick={() => setStep(3)}>Tinjau <ArrowRight className="size-4" /></Button>
      </div>
    </div>
  );

  const renderReview = () => (
    <div className="space-y-3.5">
      <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
        <div className="flex items-center gap-2.5 px-3 py-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Package className="size-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-semibold">{selectedUnitLabel}</p>
            <p className="truncate text-[10px] text-muted-foreground">{selectedUnitCode} · {source === "inspection" ? "Dari pemeriksaan" : "Perawatan manual"}</p>
          </div>
          <button type="button" onClick={() => setStep(1)} className="text-[10px] font-semibold text-primary">Ubah</button>
        </div>
        <div className="border-t border-border/60 px-3 py-3">
          <p className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">Jenis pekerjaan</p>
          <p className="mt-0.5 text-[12px] font-semibold">{semanticMaintenanceLabel(type)}</p>
          <p className="mt-1 whitespace-pre-wrap text-[11px] leading-4 text-muted-foreground">{description}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-border/70 px-3 py-2.5"><p className="text-[9px] text-muted-foreground">Pelaksana</p><p className="mt-0.5 truncate text-[11px] font-semibold">{executor || "-"}</p></div>
        <div className="rounded-xl border border-border/70 px-3 py-2.5"><p className="text-[9px] text-muted-foreground">Biaya</p><p className="mt-0.5 truncate text-[11px] font-semibold">{cost ? new Intl.NumberFormat("id-ID").format(Number(cost)) + " IDR" : "Belum dicatat"}</p></div>
        <div className="col-span-2 rounded-xl border border-border/70 px-3 py-2.5"><p className="text-[9px] text-muted-foreground">{source === "inspection" ? "Catatan" : "Alasan perawatan manual"}</p><p className="mt-0.5 whitespace-pre-wrap text-[11px]">{notes || "-"}</p></div>
      </div>
      <div className="flex items-start gap-2 rounded-xl bg-amber-500/[0.07] px-3 py-2.5 text-[10px] leading-4 text-amber-900 dark:text-amber-200">
        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
        <p>Perawatan dibuat dengan status <strong>Direncanakan</strong>. Unit tetap perlu diverifikasi sebelum siap disewakan.</p>
      </div>

      {errorFeedback ? (
        <Alert variant="destructive">
          <AlertTitle>Perawatan belum tersimpan</AlertTitle>
          <AlertDescription className="space-y-3"><p>{errorFeedback}</p>{unknownKey ? <Button variant="outline" onClick={async () => {
            if (!context.data) return;
            try {
              const result = await reconcileMaintenanceCommand(context.data.usahaId, "create_maintenance", unknownKey);
              if (result.state === "committed" && result.response?.perawatan_id) navigate(paths.perawatan + "/" + String(result.response.perawatan_id));
              else if (result.state === "not_found") setErrorFeedback("Command tidak ditemukan. Muat state terbaru sebelum membuat record baru.");
              else setErrorFeedback("Hasil pembuatan perawatan belum dapat dipastikan. Jangan mengulang pembuatan perawatan.");
            } catch (error) { setErrorFeedback(errorMessage(error, "Rekonsiliasi gagal.")); }
          }}>Periksa Status Tindakan</Button> : null}</AlertDescription>
        </Alert>
      ) : null}

      <div className="sticky bottom-2 z-20 rounded-2xl border bg-background/95 p-2 shadow-lg backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none">
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <Button variant="outline" className="h-10 rounded-xl px-3 text-xs" onClick={() => setStep(2)}><ArrowLeft className="size-4" />Kembali</Button>
          <Button className="h-10 rounded-xl text-xs sm:min-w-52" disabled={!reviewReady || mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "Menyimpan..." : <>Buat Perawatan <Check className="size-4" /></>}
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-4xl space-y-3.5 pb-24 lg:pb-10">
      <header className="flex min-w-0 items-center gap-2.5">
        <Button asChild variant="outline" size="icon" className="size-9 shrink-0 rounded-xl" aria-label="Kembali ke Perawatan">
          <Link to={paths.perawatan}><ArrowLeft className="size-4" /></Link>
        </Button>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-medium text-muted-foreground">Perawatan</p>
          <h1 className="truncate text-[20px] font-bold leading-6 tracking-tight sm:text-[23px]">Buat Perawatan</h1>
        </div>
        <span className="hidden shrink-0 rounded-full border border-border/70 bg-card px-3 py-1.5 text-[10px] font-medium text-muted-foreground sm:inline-flex">{context.data.usahaNama}</span>
      </header>

      <div className="rounded-xl border border-border/70 bg-card p-2">
        <div className="grid grid-cols-3 gap-1">
          {stepLabels.map((label, index) => {
            const current = index + 1;
            const active = current === step;
            const done = current < step;
            return (
              <button
                key={label}
                type="button"
                aria-current={active ? "step" : undefined}
                className={["flex min-w-0 items-center justify-center gap-1.5 rounded-lg px-1.5 py-2 text-[10px] font-semibold transition-colors sm:gap-2 sm:px-2 sm:text-xs", active ? "bg-primary text-primary-foreground" : done ? "bg-primary/10 text-primary" : "text-muted-foreground"].join(" ")}
                onClick={() => { if (current < step) setStep(current); }}
              >
                <span className={["grid size-5 shrink-0 place-items-center rounded-full text-[9px]", active ? "bg-primary-foreground/15" : done ? "bg-primary/10" : "bg-muted"].join(" ")}>
                  {done ? <Check className="size-3" /> : current}
                </span>
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <Card className="gap-0 rounded-2xl border-border/70 py-0 shadow-none">
        <CardHeader className="border-b border-border/60 px-3.5 py-3 sm:px-4">
          <CardTitle className="text-[13px] font-bold">{stepLabels[step - 1]}</CardTitle>
        </CardHeader>
        <CardContent className="p-3.5 sm:p-4">{step === 1 ? renderSource() : step === 2 ? renderDetail() : renderReview()}</CardContent>
      </Card>
    </div>
  );
}
