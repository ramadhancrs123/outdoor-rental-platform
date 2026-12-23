export default async function reservationCenterListMobileFirst({ page, capture }) {
  const workspace = page.locator('[data-testid="akasha-smart-booking-list"]');
  await workspace.waitFor({ state: "visible", timeout: 25000 });
  await workspace.getByRole("heading", { name: "Reservasi", exact: true }).waitFor();

  const listTab = workspace.getByRole("tab", { name: /Daftar Reservasi/ });
  const calendarTab = workspace.getByRole("tab", { name: "Kalender" });
  await listTab.waitFor({ state: "visible" });
  await calendarTab.waitFor({ state: "visible" });
  if (await listTab.getAttribute("aria-selected") !== "true") {
    throw new Error("Daftar Reservasi seharusnya menjadi tampilan awal.");
  }

  await workspace.getByRole("textbox", { name: "Cari reservasi" }).waitFor({ state: "visible" });
  await workspace.getByRole("combobox", { name: "Filter status reservasi" }).waitFor({ state: "visible" });
  await workspace.getByRole("button", { name: "Filter tanggal pengambilan" }).waitFor({ state: "visible" });

  const listPanel = workspace.locator('[data-testid="reservation-list-panel"]');
  await listPanel.waitFor({ state: "visible", timeout: 10000 });
  await page.waitForFunction(() => {
    const panel = document.querySelector('[data-testid="reservation-list-panel"]');
    if (!panel) return false;
    const cards = panel.querySelectorAll('[data-testid="reservation-list-item"]');
    const text = panel.textContent || "";
    return cards.length > 0 ||
      text.includes("Belum ada reservasi pada filter ini") ||
      text.includes("belum dapat dimuat");
  }, { timeout: 25000 });

  const cards = listPanel.locator('[data-testid="reservation-list-item"]');
  const count = await cards.count();
  const items = [];
  for (let index = 0; index < count; index += 1) {
    const card = cards.nth(index);
    const href = await card.getAttribute("href");
    if (!href || !/^\/reservasi\/[^/]+$/.test(href)) {
      throw new Error("Kartu reservasi tidak langsung membuka halaman detail.");
    }
    const status = await card.getAttribute("data-status");
    const text = (await card.innerText()).trim();
    if (!status || !text) throw new Error("Kartu reservasi belum menampilkan status atau informasi utama.");
    items.push({ status, title: text.split("\n")[0], href });
  }

  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) {
    throw new Error("Halaman Reservasi mengalami horizontal overflow: " + JSON.stringify(dimensions));
  }

  await capture("reservation-center-list-mobile-first");

  await calendarTab.click();
  await workspace.getByText("Kalender reservasi", { exact: true }).waitFor({ state: "visible" });
  if (await calendarTab.getAttribute("aria-selected") !== "true") {
    throw new Error("Tab Kalender tidak berubah menjadi aktif.");
  }
  await listTab.click();
  await listPanel.waitFor({ state: "visible" });
  if (await listTab.getAttribute("aria-selected") !== "true") {
    throw new Error("Kembali ke Daftar Reservasi gagal.");
  }

  return {
    state: "VERIFIED",
    viewport: page.viewportSize(),
    initialView: "list",
    listCount: count,
    items,
    calendarStillAvailable: true,
    noHorizontalOverflow: true,
    dimensions,
  };
}
