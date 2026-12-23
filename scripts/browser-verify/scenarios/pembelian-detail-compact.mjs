export default async function pembelianDetailCompact({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Pembelian" }).waitFor({ state: "visible", timeout: 25000 });
  const purchaseLink = page.locator("a[href^='/pembelian/']").filter({ hasText: /PB-/ }).first();
  await purchaseLink.click();
  await page.locator("header h1").waitFor({ state: "visible", timeout: 25000 });
  await page.waitForTimeout(250);
  await capture("purchase-detail-summary");
  await page.getByRole("tab", { name: "Item" }).click();
  await page.waitForTimeout(200);
  await capture("purchase-detail-items");
  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) throw new Error("Detail pembelian mengalami horizontal overflow: " + JSON.stringify(dimensions));
  return { state: "VERIFIED", itemTab: await page.getByRole("tab", { name: "Item" }).getAttribute("aria-selected"), dimensions };
}
