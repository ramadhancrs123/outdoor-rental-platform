"use client";

import { Link, useLocation } from "react-router";
import { Home, Menu, QrCode, RotateCcw, Search, Sparkles } from "lucide-react";
import { Header } from "@/components/refine-ui/layout/header";
import { ThemeProvider } from "@/components/refine-ui/theme/theme-provider";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { paths } from "@/routes/paths";
import { useState } from "react";
import type { PropsWithChildren } from "react";
import { QrScanDialog } from "@/components/qr-operasional/qr-operasional";
import { Sidebar } from "./sidebar";
import { AkashaAssistantEntry } from "@/features/akasha-assistant/assistant-entry";

const mobileNav = [
  ["Beranda", paths.dashboard, Home],
  ["Penyewaan", paths.penyewaan, Search],
  ["Scan QR", "", QrCode],
  ["AI Assistant", "", Sparkles],
] as const;

const returnNav = [
  ["Beranda", paths.dashboard, Home],
  ["Pengembalian", paths.pengembalian, RotateCcw],
  ["Pindai QR", paths.pengembalian + "?scan=1", QrCode],
  ["AI Assistant", "", Sparkles],
] as const;

function isReturnPath(pathname: string) {
  return pathname === paths.pengembalian || pathname.startsWith(paths.pengembalian + "/");
}

function isFocusedTransactionPath(pathname: string) {
  return pathname === paths.penyewaanWalkIn || pathname === paths.penjualan;
}

function isFocusedInspectionPath(pathname: string) {
  return pathname.startsWith(paths.pemeriksaan + "/");
}

function isFocusedMaintenancePath(pathname: string) {
  return pathname === paths.perawatan + "/create" || pathname.startsWith(paths.perawatan + "/");
}

function isFocusedProcurementPath(pathname: string) {
  const supplierFocused =
    pathname === paths.pemasok + "/create" ||
    pathname.match(new RegExp("^" + paths.pemasok.replace("/", "\\/") + "/[^/]+$")) ||
    pathname.match(new RegExp("^" + paths.pemasok.replace("/", "\\/") + "/[^/]+/edit$"));
  const purchaseFocused =
    pathname === paths.pembelian + "/create" ||
    pathname.match(new RegExp("^" + paths.pembelian.replace("/", "\\/") + "/[^/]+$")) ||
    pathname.match(new RegExp("^" + paths.pembelian.replace("/", "\\/") + "/[^/]+/edit$"));
  return Boolean(supplierFocused || purchaseFocused);
}

function isMobileNavigationHidden(pathname: string) {
  return (
    isFocusedTransactionPath(pathname) ||
    isFocusedInspectionPath(pathname) ||
    isFocusedMaintenancePath(pathname) ||
    isFocusedProcurementPath(pathname)
  );
}

export function Layout({ children }: PropsWithChildren) {
  const location = useLocation();
  const [assistantOpen, setAssistantOpen] = useState(false);
  const mobileNavigationHidden = isMobileNavigationHidden(location.pathname);
  const focusedInspection = isFocusedInspectionPath(location.pathname);
  const focusedMaintenance = isFocusedMaintenancePath(location.pathname);
  const focusedProcurement = isFocusedProcurementPath(location.pathname);
  const focusedWorkspace = focusedInspection || focusedMaintenance || focusedProcurement;

  return (
    <ThemeProvider>
      <SidebarProvider defaultOpen>
        {!focusedWorkspace && <Sidebar />}
        <SidebarInset>
          {!focusedWorkspace && <Header />}
          <main className="mx-auto flex w-full max-w-[1500px] flex-1 flex-col px-3 pb-24 pt-4 sm:px-5 sm:pt-5 lg:px-6 lg:pb-8 lg:pt-6">
            {children}
          </main>
          <MobileBottomNav onOpenAssistant={() => setAssistantOpen(true)} assistantOpen={assistantOpen} />
          <AkashaAssistantEntry
            open={assistantOpen}
            onOpenChange={setAssistantOpen}
            showOnMobile={mobileNavigationHidden}
            compact={focusedWorkspace || isFocusedTransactionPath(location.pathname)}
          />
        </SidebarInset>
      </SidebarProvider>
    </ThemeProvider>
  );
}

function MobileBottomNav({ onOpenAssistant, assistantOpen }: { onOpenAssistant: () => void; assistantOpen: boolean }) {
  const location = useLocation();
  const [qrOpen, setQrOpen] = useState(false);
  if (isMobileNavigationHidden(location.pathname)) return null;

  const returnMode = isReturnPath(location.pathname);
  const items = returnMode ? returnNav : mobileNav;

  return (
    <>
      <nav
        className="fixed inset-x-3 bottom-3 z-50 grid grid-cols-5 items-center rounded-xl border bg-background/95 p-1 shadow-[0_14px_44px_rgba(20,40,30,.16)] backdrop-blur-md lg:hidden"
        aria-label="Navigasi mobile"
      >
      {items.map(([label, path, Icon]) => {
        const isScan = label === "Scan QR";
        const isAssistant = label === "AI Assistant";
        const cleanPath = path.split("?")[0];
        const active = !isScan && !isAssistant && (path.includes("?")
          ? location.search.includes("scan=1") && location.pathname === cleanPath
          : location.pathname === cleanPath || (cleanPath !== paths.dashboard && location.pathname.startsWith(cleanPath + "/")));
        return isScan ? (
          <button
            key={label}
            type="button"
            onClick={() => setQrOpen(true)}
            className={cn(
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              qrOpen && "bg-primary/10",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ) : isAssistant ? (
          <button
            key={label}
            type="button"
            onClick={onOpenAssistant}
            aria-label="Buka Akasha Assistant"
            aria-haspopup="dialog"
            aria-expanded={assistantOpen}
            title="Akasha Assistant"
            className={cn(
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 text-[9px] font-medium whitespace-nowrap text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              assistantOpen && "bg-primary/10 text-primary",
            )}
          >
            <Icon className="size-[19px] shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ) : (
          <Link
            key={path}
            to={path}
            className={cn(
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-medium text-muted-foreground",
              active && "bg-primary/10 text-primary",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </Link>
        );
      })}
      <button
        type="button"
        onClick={() => document.querySelector<HTMLButtonElement>("[data-sidebar='trigger']")?.click()}
        className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Menu className="size-4" aria-hidden="true" />
        <span>Menu</span>
      </button>
      </nav>
      <QrScanDialog
        open={qrOpen}
        onOpenChange={setQrOpen}
        onResolved={(result) => {
          window.location.assign(result.jenis === "unit"
            ? paths.inventaris + "/" + result.id
            : paths.penyewaan + "/" + result.id);
        }}
      />
    </>
  );
}

Layout.displayName = "Layout";
