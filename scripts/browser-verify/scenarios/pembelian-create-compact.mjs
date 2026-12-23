export default async function pembelianCreateCompact({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Buat Pembelian" }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByRole("navigation", { name: "Tahapan Proses" }).waitFor({ state: "visible" });
  await page.getByLabel("Pemasok").waitFor({ state: "visible" });
  await page.getByText("Item Pembelian").waitFor({ state: "visible" });
  await page.waitForTimeout(300);
  await capture("purchase-create-compact");

  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) throw new Error("Form Pembelian mengalami horizontal overflow: " + JSON.stringify(dimensions));
  return { state: "VERIFIED", itemRows: await page.locator("[data-slot='card']").count(), dimensions };
}
