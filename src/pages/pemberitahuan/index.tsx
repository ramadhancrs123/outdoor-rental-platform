import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useCurrentUsaha } from "@/app/current-usaha-context";
import { listNotifications, markAllNotificationsRead, markNotificationRead, resolveNotificationTarget, subscribeToAdminNotifications } from "@/features/pemberitahuan/service";
import type { NotificationRecord } from "@/features/pemberitahuan/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AlertCircle, Bell, Check, CheckCheck, ChevronLeft, ChevronRight, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Waktu tidak tersedia";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function priorityLabel(value: string) {
  const normalized = value.toLowerCase();
  if (normalized === "urgent" || normalized === "critical" || normalized === "kritis") return "Kritis";
  if (normalized === "high" || normalized === "tinggi") return "Tinggi";
  if (normalized === "low" || normalized === "rendah") return "Rendah";
  return "Normal";
}

function priorityClass(value: string) {
  const normalized = value.toLowerCase();
  if (normalized === "urgent" || normalized === "critical" || normalized === "kritis" || normalized === "high" || normalized === "tinggi") {
    return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300";
  }
  if (normalized === "low" || normalized === "rendah") {
    return "border-border bg-muted/50 text-muted-foreground";
  }
  return "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/50 dark:bg-sky-950/25 dark:text-sky-300";
}

const NOTIFICATION_PAGE_SIZE = 10;
type PageToken = number | "start-ellipsis" | "end-ellipsis";

function notificationPageTokens(currentPage: number, totalPages: number): PageToken[] {
  if (totalPages <= 5) return Array.from({ length: totalPages }, (_, index) => index + 1);
  if (currentPage <= 3) return [1, 2, 3, 4, "end-ellipsis", totalPages];
  if (currentPage >= totalPages - 2) {
    return [1, "start-ellipsis", totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
  }
  return [1, "start-ellipsis", currentPage - 1, currentPage, currentPage + 1, "end-ellipsis", totalPages];
}

function notificationCategoryLabel(value: string | null) {
  const source = (value ?? "").toLowerCase();
  if (source.includes("consequence") || source.includes("payment") || source.includes("pembayaran") ||
      source.includes("expense") || source.includes("profit") || source.includes("payout") ||
      source.includes("keuangan")) return "Keuangan";
  if (source.includes("rental") || source.includes("reservation") || source.includes("penyewaan") ||
      source.includes("reservasi")) return "Penyewaan";
  if (source.includes("return") || source.includes("pengembalian")) return "Pengembalian";
  if (source.includes("inventory") || source.includes("inspection") || source.includes("maintenance") ||
      source.includes("damage") || source.includes("inventaris") || source.includes("perawatan")) return "Inventaris";
  return "Aktivitas";
}

export function PemberitahuanList() {
  const { current } = useCurrentUsaha();
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const loadSequence = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const usahaId = current?.usahaId;
  const adminId = current?.akunAdminId;
  const totalPages = Math.max(1, Math.ceil(totalCount / NOTIFICATION_PAGE_SIZE));
  const firstItem = totalCount === 0 ? 0 : (page - 1) * NOTIFICATION_PAGE_SIZE + 1;
  const lastItem = Math.min(page * NOTIFICATION_PAGE_SIZE, totalCount);

  const load = useCallback(async () => {
    if (!usahaId || !adminId) return;
    const sequence = ++loadSequence.current;
    setBusy(true);
    setError(null);
    try {
      const result = await listNotifications(usahaId, adminId, NOTIFICATION_PAGE_SIZE, page, true);
      if (sequence !== loadSequence.current) return;
      const nextTotal = result.totalCount ?? result.items.length;
      const nextTotalPages = Math.max(1, Math.ceil(nextTotal / NOTIFICATION_PAGE_SIZE));
      setTotalCount(nextTotal);
      setUnreadCount(result.unreadCount);
      if (page > nextTotalPages) {
        setPage(nextTotalPages);
        return;
      }
      setItems(result.items);
    } catch (cause) {
      if (sequence !== loadSequence.current) return;
      setError(cause instanceof Error ? cause.message : "Pemberitahuan gagal dimuat.");
    } finally {
      if (sequence === loadSequence.current) setBusy(false);
    }
  }, [usahaId, adminId, page]);

  useEffect(() => {
    void load();
    if (!usahaId || !adminId) return;
    const unsubscribe = subscribeToAdminNotifications(usahaId, adminId, () => {
      void load();
    });
    const fallback = window.setInterval(() => void load(), 60_000);
    return () => {
      unsubscribe();
      window.clearInterval(fallback);
    };
  }, [load, usahaId, adminId]);

  async function handleRead(notificationId: string) {
    if (!current) return;
    try {
      await markNotificationRead(current.usahaId, current.akunAdminId, notificationId);
      setItems((rows) => rows.map((item) =>
        item.pemberitahuan_id === notificationId ? { ...item, dibaca_at: new Date().toISOString() } : item,
      ));
      setUnreadCount((count) => Math.max(0, count - 1));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Status pemberitahuan gagal diperbarui.");
    }
  }

  async function handleReadAll() {
    if (!current || unreadCount === 0) return;
    setBusy(true);
    try {
      await markAllNotificationsRead(current.usahaId, current.akunAdminId);
      const now = new Date().toISOString();
      setItems((rows) => rows.map((item) => ({ ...item, dibaca_at: item.dibaca_at ?? now })));
      setUnreadCount(0);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Pemberitahuan gagal ditandai dibaca.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-3 pb-20 sm:space-y-3.5" data-testid="notifications-page">
      <header className="flex items-center justify-between gap-2 border-b border-border/70 pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Bell className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <h1 className="text-[18px] font-bold leading-5 tracking-tight sm:text-xl">Pemberitahuan</h1>
              <Badge variant={unreadCount ? "default" : "secondary"} className="h-[18px] rounded-full px-1.5 text-[9px] font-semibold">
                {unreadCount} belum dibaca
              </Badge>
            </div>
            <p className="mt-0.5 hidden text-[10px] text-muted-foreground sm:block">
              Aktivitas bisnis dan tindak lanjut terbaru.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="icon" aria-label="Muat ulang pemberitahuan" onClick={() => void load()} disabled={busy} className="size-8 rounded-lg sm:hidden">
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void load()} disabled={busy} className="hidden h-8 rounded-lg px-2.5 text-[10px] sm:inline-flex">
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            Muat ulang
          </Button>
          <Button variant="outline" size="icon" aria-label="Tandai semua dibaca" onClick={() => void handleReadAll()} disabled={busy || unreadCount === 0} className="size-8 rounded-lg sm:hidden">
            <CheckCheck className="size-3.5" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => void handleReadAll()} disabled={busy || unreadCount === 0} className="hidden h-8 rounded-lg px-2.5 text-[10px] sm:inline-flex">
            <CheckCheck className="size-3.5" /> Tandai semua dibaca
          </Button>
        </div>
      </header>

      {!current ? (
        <div className="rounded-xl border border-dashed bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          Konteks Usaha belum siap.
        </div>
      ) : (
        <>
          {error ? (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2.5 text-xs text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 flex-1">{error}</span>
              <button type="button" className="font-semibold underline underline-offset-2" onClick={() => void load()}>Coba lagi</button>
            </div>
          ) : null}

          <section aria-label="Daftar pemberitahuan" className="overflow-hidden rounded-xl border border-border/70 bg-card shadow-none">
            <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/20 px-3 py-2 sm:px-3.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-[11px] font-semibold text-foreground">Semua aktivitas</span>
                <span className="truncate text-[9px] text-muted-foreground">{totalCount} notifikasi</span>
              </div>
              {busy && items.length > 0 ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label="Memperbarui daftar" /> : null}
            </div>

            {busy && items.length === 0 ? (
              <div className="flex min-h-28 items-center justify-center gap-2 px-3 py-8 text-xs text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Memuat pemberitahuan…
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-8 text-center">
                <span className="grid size-9 place-items-center rounded-full bg-muted text-muted-foreground">
                  <Bell className="size-4" aria-hidden="true" />
                </span>
                <p className="text-xs font-semibold">Belum ada pemberitahuan</p>
                <p className="max-w-xs text-[10px] text-muted-foreground">Aktivitas terbaru akan tampil di sini.</p>
              </div>
            ) : (
              <div className="divide-y divide-border/70">
                {items.map((item) => {
                  const target = resolveNotificationTarget(item);
                  const unread = !item.dibaca_at;
                  return (
                    <article
                      key={item.pemberitahuan_id}
                      data-notification-id={item.pemberitahuan_id}
                      className={cn(
                        "group flex gap-2 border-l-2 px-2.5 py-2.5 transition-colors sm:gap-2.5 sm:px-3.5 sm:py-2.5",
                        unread ? "border-l-primary bg-primary/[0.035]" : "border-l-transparent hover:bg-muted/25",
                      )}
                    >
                      <span className={cn(
                        "mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg",
                        unread ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
                      )}>
                        <Bell className="size-3" aria-hidden="true" />
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <h2 className={cn("min-w-0 break-words text-[11px] font-semibold leading-4 sm:text-xs", unread && "text-foreground")}>
                            {item.judul}
                          </h2>
                          {unread ? <Badge variant="secondary" className="h-4 rounded px-1 text-[8px]">Baru</Badge> : null}
                          <Badge variant="outline" className={cn("h-4 rounded px-1 text-[8px] font-medium", priorityClass(item.prioritas))}>
                            {priorityLabel(item.prioritas)}
                          </Badge>
                          {!item.source_exists ? (
                            <Badge variant="destructive" className="h-4 rounded px-1 text-[8px]">Riwayat</Badge>
                          ) : null}
                        </div>

                        <p className="mt-0.5 line-clamp-2 break-words text-[10px] leading-4 text-muted-foreground sm:text-[11px]">
                          {item.pesan}
                        </p>

                        {!item.source_exists ? (
                          <p className="mt-0.5 text-[9px] leading-3.5 text-destructive">
                            Sumber aktivitas sudah tidak tersedia.
                          </p>
                        ) : null}

                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9px] text-muted-foreground">
                          <time dateTime={item.created_at}>{formatDate(item.created_at)}</time>
                          {item.sumber_type ? <span className="before:mr-1 before:content-['•']">{notificationCategoryLabel(item.sumber_type)}</span> : null}
                          {item.dibaca_at ? <span className="inline-flex items-center gap-1"><Check className="size-3" aria-hidden="true" /> Dibaca</span> : null}
                        </div>

                        {(unread || target) ? (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1">
                            {unread ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-6 rounded-md px-1.5 text-[9px] font-medium text-muted-foreground"
                                onClick={() => void handleRead(item.pemberitahuan_id)}
                              >
                                <Check className="size-2.5" /> Tandai dibaca
                              </Button>
                            ) : null}
                            {target ? (
                              <Button
                                asChild
                                variant="outline"
                                size="sm"
                                className="h-6 rounded-md px-1.5 text-[9px] font-semibold"
                                onClick={() => unread && void handleRead(item.pemberitahuan_id)}
                              >
                                <Link to={target}><ExternalLink className="size-2.5" /> Buka</Link>
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {totalPages > 1 ? (
            <nav aria-label="Paginasi pemberitahuan" className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-card px-2 py-2 sm:px-2.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label="Halaman sebelumnya"
                className="h-7 shrink-0 rounded-lg px-2 text-[9px] sm:h-8 sm:px-2.5 sm:text-[10px]"
                disabled={page <= 1 || busy}
                onClick={() => setPage((currentPage) => Math.max(1, currentPage - 1))}
              >
                <ChevronLeft className="size-3.5" /><span className="hidden min-[380px]:inline">Sebelumnya</span>
              </Button>

              <span className="min-w-0 flex-1 text-center text-[9px] text-muted-foreground sm:hidden">
                Halaman <strong className="font-semibold text-foreground">{page}</strong> dari {totalPages}
              </span>
              <div className="hidden min-w-0 flex-1 items-center justify-center gap-1 sm:flex">
                {notificationPageTokens(page, totalPages).map((token, index) => (
                  typeof token === "number" ? (
                    <Button
                      key={token}
                      type="button"
                      variant={token === page ? "default" : "ghost"}
                      size="icon"
                      aria-label={"Halaman " + token}
                      aria-current={token === page ? "page" : undefined}
                      disabled={busy}
                      onClick={() => setPage(token)}
                      className="size-7 rounded-lg text-[10px]"
                    >{token}</Button>
                  ) : (
                    <span key={token + index} aria-hidden="true" className="px-1 text-[10px] text-muted-foreground">…</span>
                  )
                ))}
              </div>
              <span className="hidden text-[9px] text-muted-foreground sm:inline">{firstItem}–{lastItem} dari {totalCount}</span>

              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label="Halaman berikutnya"
                className="h-7 shrink-0 rounded-lg px-2 text-[9px] sm:h-8 sm:px-2.5 sm:text-[10px]"
                disabled={page >= totalPages || busy}
                onClick={() => setPage((currentPage) => Math.min(totalPages, currentPage + 1))}
              >
                <span className="hidden min-[380px]:inline">Berikutnya</span><ChevronRight className="size-3.5" />
              </Button>
            </nav>
          ) : null}
          <p className="px-0.5 text-[9px] text-muted-foreground sm:text-[10px]">
            Menampilkan {firstItem}–{lastItem} dari {totalCount} pemberitahuan.
          </p>
        </>
      )}
    </div>
  );
}

PemberitahuanList.displayName = "PemberitahuanList";
