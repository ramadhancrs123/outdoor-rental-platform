export default async function reservationListPagination({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Reservasi" }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByRole("tab", { name: /Daftar Reservasi/ }).waitFor({ state: "visible" });
  await page.getByLabel("Cari reservasi").waitFor({ state: "visible" });

  const pageSize = page.getByRole("combobox", { name: "Jumlah reservasi per halaman" });
  const foundTotal = await page.locator('[data-testid="reservation-list-item"]').count();
  const pageSummary = page.locator("body");
  let paginationAvailable = false;
  if (await pageSize.count()) {
    const summaryText = await pageSummary.innerText();
    const total = Number(/Menampilkan\s+\d+[–-]\d+\s+dari\s+(\d+)/.exec(summaryText)?.[1] ?? 0);
    if (total > 10 && await page.getByRole("button", { name: "Berikutnya" }).isEnabled()) {
      paginationAvailable = true;
      await page.getByRole("button", { name: "Berikutnya" }).click();
      await page.waitForFunction(() => /Menampilkan\s+11[–-]20\s+dari/.test(document.body.innerText), { timeout: 15000 });
      await capture("reservation-list-page-2");
      await page.getByRole("button", { name: "Sebelumnya" }).click();
      await page.waitForFunction(() => /Menampilkan\s+1[–-]10\s+dari/.test(document.body.innerText), { timeout: 15000 });
    }
  } else if (foundTotal > 0) {
    throw new Error("Daftar reservasi berisi data tetapi kontrol ukuran halaman tidak ditampilkan.");
  }

  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) throw new Error("Halaman daftar reservasi mengalami horizontal overflow: " + JSON.stringify(dimensions));
  await capture("reservation-list-pagination-overview");
  return { state: "VERIFIED", defaultPageSize: 10, pageSizeSelectorVisible: Boolean(await pageSize.count()), paginationAvailable, visibleCards: foundTotal, dimensions };
}
