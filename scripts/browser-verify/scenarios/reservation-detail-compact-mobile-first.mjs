export default async function reservationDetailCompactMobileFirst({ page, capture }) {
  const imageResponses = [];
  page.on("response", (response) => { if (response.url().includes("/storage/v1/object/")) imageResponses.push({ status: response.status(), url: response.url() }); });
  const list = page.locator('[data-testid="akasha-smart-booking-list"]');
  await list.waitFor({ state: "visible", timeout: 25000 });
  const cards = list.locator('[data-testid="reservation-list-item"]');
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-testid="akasha-smart-booking-list"]');
    if (!root) return false;
    return root.querySelectorAll('[data-testid="reservation-list-item"]').length > 0 ||
      (root.textContent || "").includes("Belum ada reservasi") ||
      (root.textContent || "").includes("belum dapat dimuat");
  }, { timeout: 25000 });
  const count = await cards.count();
  if (!count) throw new Error("Tidak ada reservasi untuk menguji navigasi ke detail.");

  const firstCard = cards.first();
  const cardText = (await firstCard.innerText()).trim();
  await firstCard.click();
  await page.locator('[data-testid="akasha-smart-booking-detail"]').waitFor({ state: "visible", timeout: 25000 });
  await page.locator('[data-testid="booking-detail-tabs"]').waitFor({ state: "visible" });
  await page.getByRole("heading", { name: /^AK[A-Z0-9]+$/ }).waitFor({ state: "visible", timeout: 15000 });

  const itemRows = page.locator('[data-testid="booking-line-item"]');
  await page.waitForFunction(() => {
    const detail = document.querySelector('[data-testid="akasha-smart-booking-detail"]');
    if (!detail) return false;
    return detail.querySelectorAll('[data-testid="booking-line-item"]').length > 0 ||
      (detail.textContent || "").includes("Belum ada barang pada reservasi ini.");
  }, { timeout: 15000 });
  const itemCount = await itemRows.count();
  const technicalIdPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;
  const detailText = (await page.locator('[data-testid="akasha-smart-booking-detail"]').innerText()).trim();
  if (technicalIdPattern.test(detailText)) throw new Error("Detail menampilkan UUID teknis kepada admin.");
  if (/kode[_ ]unit|unit[_ ]barang[_ ]id|unit_code/i.test(detailText)) throw new Error("Detail menampilkan identitas teknis unit.");
  if (!detailText.includes("Ketersediaan saat ini")) throw new Error("Bagian ketersediaan tidak tampil.");
  if (!detailText.includes("Siap disewakan")) throw new Error("Label unit siap disewakan tidak tampil.");
  if (!detailText.includes("Total unit aktif")) throw new Error("Label total unit aktif tidak tampil.");
  if (!detailText.includes("Uang muka (DP)")) throw new Error("Ringkasan DP tidak tampil.");

  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('[data-testid="booking-line-item"]')];
    const images = rows.map((row) => row.querySelector("img")).filter(Boolean);
    return images.length === 0 || images.every((image) => image.complete);
  }, { timeout: 15000 });
  const imageStates = await itemRows.evaluateAll((rows) => rows.map((row) => {
    const image = row.querySelector("img");
    return image ? { src: image.currentSrc || image.src, loaded: image.complete && image.naturalWidth > 0 } : { src: null, loaded: false };
  }));
  if (imageStates.some((item) => item.src && !item.loaded)) throw new Error("Foto katalog reservasi tidak berhasil dimuat.");
  const failedImageResponses = imageResponses.filter((response) => response.status >= 400);
  if (failedImageResponses.length) throw new Error("Sebagian foto katalog gagal dimuat: " + JSON.stringify(failedImageResponses));
  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) {
    throw new Error("Detail reservasi mengalami horizontal overflow: " + JSON.stringify(dimensions));
  }

  await capture("reservation-detail-compact");
  await page.getByRole("tab", { name: /Permintaan/ }).click();
  await page.getByText("Riwayat pelanggan", { exact: true }).waitFor({ state: "visible" });
  await page.getByRole("tab", { name: "Akses" }).click();
  await page.getByText("Akses pelanggan", { exact: true }).waitFor({ state: "visible" });

  return {
    state: "VERIFIED",
    viewport: page.viewportSize(),
    reservationCard: cardText.split("\n")[0],
    itemCount,
    loadedImageCount: imageStates.filter((item) => item.loaded).length,
    itemCount,
    mediaResponses: imageResponses.map((response) => response.status),
    tabsReachable: ["Detail", "Permintaan", "Akses"],
    noTechnicalUnitIds: true,
    noHorizontalOverflow: true,
    dimensions,
  };
}
