export default async function rentalListCompactScenario({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Penyewaan" }).waitFor({
    state: "visible",
    timeout: 15000,
  });
  await page.getByRole("group", { name: "Ringkasan penyewaan" }).waitFor({
    state: "visible",
    timeout: 10000,
  });
  await page.getByRole("tablist", { name: "Filter status penyewaan" }).waitFor({
    state: "visible",
    timeout: 10000,
  });

  const search = page.getByRole("textbox", { name: "Cari nama penyewa, nomor, atau unit" });
  await search.waitFor({ state: "visible", timeout: 10000 });

  await page.waitForFunction(() => {
    const cards = document.querySelector('section[aria-label="Daftar penyewaan"] a[aria-label^="Buka detail penyewaan"]');
    const body = document.body.innerText;
    return Boolean(cards) ||
      body.includes("Tidak ada hasil penyewaan") ||
      body.includes("Belum ada penyewaan") ||
      body.includes("Data penyewaan gagal dimuat");
  }, { timeout: 25000 });

  const rentalCards = page.locator('a[aria-label^="Buka detail penyewaan"]');
  const cardCount = await rentalCards.count();
  const hasListError = await page.getByText("Data penyewaan gagal dimuat", { exact: true }).count();
  if (hasListError) {
    throw new Error("Query daftar penyewaan menampilkan error, bukan data.");
  }
  if (cardCount > 0) {
    const firstCard = rentalCards.first();
    const href = await firstCard.getAttribute("href");
    if (!href || !/^\/penyewaan\/[^/]+$/.test(href)) {
      throw new Error("Kartu penyewaan tidak langsung mengarah ke halaman detail.");
    }
    if (await firstCard.getByRole("button").count()) {
      throw new Error("Kartu penyewaan memuat tombol bertingkat; seluruh kartu harus menjadi satu area klik.");
    }
  }

  if (await page.locator('[data-slot="accordion-trigger"]').count()) {
    throw new Error("Kontrol collapse masih tampil pada daftar penyewaan.");
  }

  const listMetrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    viewportWidth: window.innerWidth,
  }));
  if (listMetrics.scrollWidth > listMetrics.clientWidth) {
    throw new Error("Daftar penyewaan mengalami horizontal overflow.");
  }

  const statuses = {};
  for (const label of ["Aktif", "Terlambat", "Lewat Batas", "Selesai"]) {
    statuses[label] = await page.getByText(label, { exact: true }).count();
  }

  await capture("penyewaan-list-compact");
  let detailOpened = false;
  if (cardCount > 0) {
    await rentalCards.first().click();
    await page.waitForURL((url) => /^\/penyewaan\/[^/]+$/.test(url.pathname), { timeout: 10000 });
    await page.getByTestId("rental-detail-root").waitFor({ state: "visible", timeout: 15000 });
    detailOpened = true;
    await capture("penyewaan-list-direct-detail");
  }

  return {
    state: "VERIFIED",
    viewport: page.viewportSize(),
    cardCount,
    directDetailNavigation: detailOpened,
    noCollapsibleRows: true,
    noHorizontalOverflow: true,
    statuses,
    listMetrics,
  };
}
