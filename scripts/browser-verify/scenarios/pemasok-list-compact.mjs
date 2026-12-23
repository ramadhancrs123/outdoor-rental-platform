export default async function pemasokListCompact({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Pemasok" }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByPlaceholder("Cari nama, telepon, atau email...").waitFor({ state: "visible" });
  await page.getByRole("tablist", { name: "Filter status pemasok" }).waitFor({ state: "visible" });
  await page.waitForTimeout(250);
  await capture("supplier-list-compact");

  await page.getByRole("tab", { name: "Aktif", exact: true }).click();
  await page.waitForTimeout(250);
  await capture("supplier-list-active-filter");
  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) throw new Error("Halaman Pemasok mengalami horizontal overflow: " + JSON.stringify(dimensions));
  return { state: "VERIFIED", supplierCards: await page.locator("a[href^='/pemasok/'] .text-card-foreground").count(), activeFilter: await page.getByRole("tab", { name: "Aktif", exact: true }).getAttribute("aria-selected"), dimensions };
}
