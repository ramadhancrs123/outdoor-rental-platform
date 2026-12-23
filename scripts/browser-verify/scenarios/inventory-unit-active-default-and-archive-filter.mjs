export default async function inventoryUnitActiveDefaultAndArchiveFilter({ page, capture }) {
  await page.getByRole("heading", { name: "Semua Unit" }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByText(/13 unit/).first().waitFor({ state: "visible", timeout: 15000 });
  const inactiveCode = "PELENGKAP-TIDUR-SLEEPING-BAG-014";
  if (await page.getByText(inactiveCode, { exact: true }).count()) {
    throw new Error("Unit nonaktif ikut tampil pada daftar unit aktif secara default.");
  }

  const isMobile = (page.viewportSize()?.width ?? 390) < 1024;
  if (isMobile) await page.getByRole("button", { name: "Filter" }).click();
  const statusFilter = page.getByRole("combobox", { name: isMobile ? "Status" : "Filter status" });
  await statusFilter.waitFor({ state: "visible" });
  await statusFilter.click();
  await page.getByRole("option", { name: "Dinonaktifkan" }).click();
  if (isMobile) await page.getByRole("button", { name: "Terapkan" }).click();
  await page.locator('a[href="/inventaris/884f2467-649f-4487-bd35-82b605e28f97"]:visible').first().waitFor({ state: "visible", timeout: 15000 });

  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) {
    throw new Error("Daftar unit fisik mengalami horizontal overflow: " + JSON.stringify(dimensions));
  }

  await capture("inventory-unit-archive-filter");
  return {
    state: "VERIFIED",
    inactiveUnitExcludedFromDefaultList: true,
    inactiveUnitAccessibleThroughExplicitFilter: true,
    dimensions,
  };
}
