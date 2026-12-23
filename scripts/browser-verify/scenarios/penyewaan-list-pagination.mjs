export default async function rentalListPagination({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Penyewaan" }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByRole("tablist", { name: "Filter status penyewaan" }).waitFor({ state: "visible" });
  await page.getByPlaceholder("Cari nama, nomor, atau unit...").waitFor({ state: "visible" });

  const pager = page.getByRole("button", { name: "Berikutnya" });
  let paginationAvailable = false;
  if (await pager.count()) {
    await pager.waitFor({ state: "visible" });
    const before = await page.locator("body").innerText();
    const totalMatch = /Menampilkan\s+1[–-]10\s+dari\s+(\d+)/.exec(before);
    if (totalMatch && Number(totalMatch[1]) > 10) {
      paginationAvailable = true;
      await pager.click();
      await page.getByRole("button", { name: "Sebelumnya" }).waitFor({ state: "visible" });
      await page.waitForFunction(() => /Menampilkan\s+11[–-]20\s+dari/.test(document.body.innerText), { timeout: 15000 });
      await capture("rental-pagination-page-2");
      await page.getByRole("button", { name: "Sebelumnya" }).click();
      await page.waitForFunction(() => /Menampilkan\s+1[–-]10\s+dari/.test(document.body.innerText), { timeout: 15000 });
    }
  }

  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) throw new Error("Halaman penyewaan mengalami horizontal overflow: " + JSON.stringify(dimensions));
  await capture("rental-pagination-overview");
  return { state: "VERIFIED", defaultPageSize: 10, paginationAvailable, dimensions };
}
