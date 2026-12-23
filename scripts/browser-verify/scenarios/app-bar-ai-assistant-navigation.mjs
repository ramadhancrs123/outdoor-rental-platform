export default async function appBarAiAssistantNavigation({ page, capture }) {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Viewport browser tidak tersedia.");

  const isMobile = viewport.width < 1024;
  const mobileNav = page.getByRole("navigation", { name: "Navigasi mobile" });
  const floatingLauncher = page.locator('button.fixed[aria-label="Buka Akasha Assistant"]');
  const headerNotification = page.locator("header").getByRole("link", { name: /Pemberitahuan/ });

  await page.route("**/functions/v1/akasha-assistant", async (route) => {
    const origin = new URL(page.url()).origin;
    const corsHeaders = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST,OPTIONS",
      "Access-Control-Allow-Headers": "authorization,apikey,x-client-info,content-type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: corsHeaders, body: "" });
      return;
    }

    const body = route.request().postDataJSON();
    const data = body?.action === "settings.get"
      ? {
          settings: { usaha_id: body.usaha_id, provider: null, model_id: null, updated_at: null },
          providers: { gemini: { configured: true }, openrouter: { configured: false } },
        }
      : body?.action === "conversations.list"
        ? { conversations: [] }
        : { error: "Action tidak diizinkan pada scenario navigasi." };

    await route.fulfill({
      status: body?.action === "settings.get" || body?.action === "conversations.list" ? 200 : 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  });

  const notificationVisible = await headerNotification.isVisible().catch(() => false);
  const floatingMetrics = await floatingLauncher.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    return { bottom: style.bottom, right: style.right, top: rect.top, width: rect.width, height: rect.height, className: element.className };
  });
  const pathname = new URL(page.url()).pathname;
  console.log("AI_FLOATING_METRICS " + JSON.stringify(floatingMetrics));
  const expectedFocusedMobile = isMobile && (pathname === "/penyewaan/walk-in" || pathname === "/penjualan");
  const mobileNavAvailable = isMobile && await mobileNav.isVisible().catch(() => false);
  if (expectedFocusedMobile && mobileNavAvailable) throw new Error("Bottom Navigation harus tersembunyi pada halaman kerja fokus mobile.");
  if (expectedFocusedMobile && !(await floatingLauncher.isVisible())) throw new Error("Floating AI harus tersedia pada halaman kerja fokus mobile.");
  let mode;

  if (mobileNavAvailable) {
    const navSlots = await mobileNav.locator(":scope > *").count();
    if (navSlots !== 5) throw new Error("Bottom Navigation harus tetap memiliki lima slot; ditemukan " + navSlots + ".");
    if (await mobileNav.getByText("Notifikasi", { exact: true }).count()) throw new Error("Notifikasi tidak boleh diduplikasi di Bottom Navigation.");
    await mobileNav.getByRole("button", { name: "Buka Akasha Assistant" }).waitFor({ state: "visible" });
    if (await floatingLauncher.isVisible()) {
      throw new Error("Floating AI masih terlihat pada mobile ketika Bottom Navigation tersedia.");
    }
    if (page.url().includes("/pengembalian")) {
      await mobileNav.getByText("Pengembalian", { exact: true }).waitFor({ state: "visible" });
    } else {
      await mobileNav.getByText("Penyewaan", { exact: true }).waitFor({ state: "visible" });
    }
    await mobileNav.getByRole("button", { name: "Buka Akasha Assistant" }).click();
    mode = "mobile-bottom-navigation";
  } else {
    await floatingLauncher.waitFor({ state: "visible", timeout: 15000 });
    if (isMobile) {
      mode = "mobile-focused-floating-launcher";
    } else {
      if (await mobileNav.isVisible()) {
        throw new Error("Bottom Navigation seharusnya tersembunyi pada desktop.");
      }
      mode = "desktop-floating-launcher";
    }
    await floatingLauncher.click();
  }

  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: 10000 });
  await dialog.getByRole("tab", { name: "AI Assistant" }).waitFor({ state: "visible", timeout: 15000 });
  await dialog.getByRole("button", { name: "Tutup Akasha Assistant" }).waitFor({ state: "visible" });
  await dialog.getByText("Apa yang bisa saya bantu?", { exact: true }).waitFor({ state: "visible", timeout: 15000 });
  await capture("app-bar-ai-assistant-open");

  const dialogCount = await page.getByRole("dialog").count();
  if (dialogCount !== 1) throw new Error("Seharusnya hanya ada satu instance dialog AI Assistant.");

  await dialog.getByRole("button", { name: "Tutup Akasha Assistant" }).click();
  await dialog.waitFor({ state: "hidden", timeout: 10000 });

  return {
    state: "VERIFIED",
    viewport,
    mode,
    notificationRemainsInHeader: notificationVisible,
    mobileFloatingHidden: mobileNavAvailable ? !(await floatingLauncher.isVisible()) : null,
    focusedMobileFloatingVisible: isMobile && !mobileNavAvailable ? await floatingLauncher.isVisible() : null,
    desktopFloatingVisible: !isMobile ? await floatingLauncher.isVisible() : null,
    assistantDialogInstances: dialogCount,
    assistantOpenedAndClosed: true,
    assistantWorkspaceInitialState: "loaded",
  };
}
