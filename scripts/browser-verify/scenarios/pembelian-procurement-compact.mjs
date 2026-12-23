export default async function pembelianProcurementCompact({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Pembelian" }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByRole("group", { name: "Ringkasan pembelian" }).waitFor({ state: "visible" });
  await page.getByPlaceholder("Cari nomor pembelian atau pemasok...").waitFor({ state: "visible" });
  await page.getByRole("tablist", { name: "Filter status pembelian" }).waitFor({ state: "visible" });
  await page.waitForTimeout(250);
  await capture("purchase-list-compact");

  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) throw new Error("Halaman Pembelian mengalami horizontal overflow: " + JSON.stringify(dimensions));
  return {
    state: "VERIFIED",
    kpiCards: await page.getByRole("group", { name: "Ringkasan pembelian" }).locator("[data-slot='card']").count(),
    purchaseCards: await page.locator("a[href^='/pembelian/'] .text-card-foreground").count(),
    dimensions,
  };
}
