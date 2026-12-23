import type { AkashaSmartBookingStatus } from "@/features/akasha-smart-booking/types";

export type SmartBookingStatusTone = "waiting" | "review" | "action" | "danger" | "ready" | "neutral";

export function smartBookingStatusPresentation(status: AkashaSmartBookingStatus) {
  const labels: Record<AkashaSmartBookingStatus, string> = {
    received: "Menunggu Konfirmasi",
    reviewing: "Sedang Ditinjau",
    acknowledged: "Sudah Ditinjau",
    customer_action_required: "Menunggu Pelanggan",
    change_requested: "Perubahan Diminta",
    cancellation_pending: "Pembatalan Diminta",
    ready_for_checkout: "Siap Diproses",
    cancelled: "Dibatalkan",
    expired: "Lewat Batas",
    fulfilled: "Selesai",
  };

  const tones: Record<AkashaSmartBookingStatus, SmartBookingStatusTone> = {
    received: "waiting",
    reviewing: "review",
    acknowledged: "review",
    customer_action_required: "action",
    change_requested: "danger",
    cancellation_pending: "danger",
    ready_for_checkout: "ready",
    cancelled: "neutral",
    expired: "danger",
    fulfilled: "neutral",
  };

  return {
    label: labels[status],
    tone: tones[status],
  };
}

export function smartBookingStatusBadgeClasses(tone: SmartBookingStatusTone) {
  return {
    waiting: "border-amber-200 bg-amber-100 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/45 dark:text-amber-200",
    review: "border-sky-200 bg-sky-100 text-sky-800 dark:border-sky-900/70 dark:bg-sky-950/45 dark:text-sky-200",
    action: "border-orange-200 bg-orange-100 text-orange-900 dark:border-orange-900/70 dark:bg-orange-950/45 dark:text-orange-200",
    danger: "border-rose-200 bg-rose-100 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/45 dark:text-rose-200",
    ready: "border-emerald-200 bg-emerald-100 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/45 dark:text-emerald-200",
    neutral: "border-border/80 bg-muted/75 text-muted-foreground",
  }[tone];
}

export function smartBookingStatusCardClasses(tone: SmartBookingStatusTone) {
  return {
    waiting: "border-amber-200/90 border-l-4 border-l-amber-400 bg-amber-50/75 dark:border-amber-900/65 dark:border-l-amber-500 dark:bg-amber-950/20",
    review: "border-sky-200/90 border-l-4 border-l-sky-500 bg-sky-50/65 dark:border-sky-900/65 dark:border-l-sky-500 dark:bg-sky-950/20",
    action: "border-orange-200/90 border-l-4 border-l-orange-500 bg-orange-50/65 dark:border-orange-900/65 dark:border-l-orange-500 dark:bg-orange-950/20",
    danger: "border-rose-200/90 border-l-4 border-l-rose-500 bg-rose-50/70 dark:border-rose-900/65 dark:border-l-rose-500 dark:bg-rose-950/20",
    ready: "border-emerald-200/80 border-l-4 border-l-emerald-500 bg-emerald-50/55 dark:border-emerald-900/60 dark:border-l-emerald-500 dark:bg-emerald-950/15",
    neutral: "border-border/70 border-l-4 border-l-muted-foreground/25 bg-card",
  }[tone];
}
