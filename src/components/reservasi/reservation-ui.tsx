import { AlertCircle, CheckCircle2, CircleDashed, Clock3, LockKeyhole, LockKeyholeOpen, ShieldAlert, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { reservationStatusPresentation, reservationToneClasses, stockLockPresentation } from "./reservation-status";
import {
  smartBookingStatusBadgeClasses,
  smartBookingStatusPresentation,
} from "./smart-booking-status";
import type { AkashaSmartBookingStatus } from "@/features/akasha-smart-booking/types";

export function ReservationStatusBadge({ status }: { status: string }) {
  const view = reservationStatusPresentation(status);
  const Icon = view.iconName === "check" ? CheckCircle2 : view.iconName === "x" ? XCircle : view.iconName === "clock" ? Clock3 : view.iconName === "alert" ? AlertCircle : CircleDashed;
  return (
    <Badge variant="outline" className={cn("gap-1.5 rounded-full px-2.5 py-1 font-medium", reservationToneClasses(view.tone))}>
      <Icon className="size-3.5" aria-hidden="true" />
      {view.label}
    </Badge>
  );
}


export function SmartBookingStatusBadge({ status }: { status: AkashaSmartBookingStatus }) {
  const view = smartBookingStatusPresentation(status);
  const Icon = view.tone === "waiting" || view.tone === "review"
    ? Clock3
    : view.tone === "action"
      ? ShieldAlert
      : view.tone === "danger"
        ? AlertCircle
        : view.tone === "ready"
          ? CheckCircle2
          : status === "cancelled"
            ? XCircle
            : CheckCircle2;
  return (
    <Badge
      variant="outline"
      data-status-tone={view.tone}
      className={cn("max-w-full gap-1 rounded-full px-2 py-1 text-[10px] font-semibold leading-none", smartBookingStatusBadgeClasses(view.tone))}
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{view.label}</span>
    </Badge>
  );
}

export function StockLockBadge({ status }: { status: string }) {
  const view = stockLockPresentation(status);
  const Icon = view.iconName === "lock" ? LockKeyhole : view.iconName === "clock" ? Clock3 : LockKeyholeOpen;
  return (
    <Badge variant="outline" className={cn("gap-1.5 rounded-full px-2.5 py-1 font-medium", reservationToneClasses(view.tone))}>
      <Icon className="size-3.5" aria-hidden="true" />
      {view.label}
    </Badge>
  );
}
