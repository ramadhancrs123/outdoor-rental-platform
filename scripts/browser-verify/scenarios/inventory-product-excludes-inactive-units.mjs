export default async function inventoryProductExcludesInactiveUnits({ page, capture }) {
  await page.locator("h1").filter({ hasText: "Sleeping bag" }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByText("Daftar Unit Fisik", { exact: true }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Unit" }).click();
  await page.getByText("Menampilkan 1–10 dari 13 unit", { exact: true }).waitFor({ state: "visible", timeout: 20000 });

  const inactiveUnitLink = page.locator('a[href="/inventaris/884f2467-649f-4487-bd35-82b605e28f97"]');
  if (await inactiveUnitLink.count()) {
    throw new Error("Sleeping Bag Unit 014 masih tampil dalam daftar unit operasional barang aktif.");
  }

  const totalLabel = await page.getByText("Daftar Unit (13)", { exact: true }).count();
  if (!totalLabel) throw new Error("Jumlah unit detail barang tidak sesuai stok aktif.");

  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) {
    throw new Error("Detail barang mengalami horizontal overflow: " + JSON.stringify(dimensions));
  }

  await capture("inventory-product-active-units-only");
  return {
    state: "VERIFIED",
    product: "Sleeping bag",
    activeUnitCount: 13,
    inactiveUnitExcluded: true,
    dimensions,
  };
}
