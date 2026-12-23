export default async function pemasokDetailCompact({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Pemasok" }).waitFor({ state: "visible", timeout: 25000 });
  const supplierLink = page.locator("a[href^='/pemasok/']:not([href='/pemasok/create'])").first();
  await supplierLink.click();
  await page.locator("header h1").waitFor({ state: "visible", timeout: 25000 });
  await page.waitForTimeout(250);
  await capture("supplier-detail-info");
  await page.getByRole("tab", { name: "Riwayat Pembelian" }).click();
  await page.waitForTimeout(200);
  await capture("supplier-detail-history");
  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) throw new Error("Detail pemasok mengalami horizontal overflow: " + JSON.stringify(dimensions));
  return { state: "VERIFIED", historyTab: await page.getByRole("tab", { name: "Riwayat Pembelian" }).getAttribute("aria-selected"), dimensions };
}
