export default async function walkInRentalCatalogActiveOnly({ page, capture }) {
  const modeTabs = page.getByRole("tablist", { name: "Jenis transaksi katalog" });
  await modeTabs.waitFor({ state: "visible", timeout: 25000 });
  await page.getByRole("tab", { name: "Barang sewa" }).waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelectorAll('main button').length > 8, { timeout: 20000 });
  await page.waitForFunction(() => performance.getEntriesByType("resource").some((entry) => entry.name.includes("/rest/v1/barang?")), { timeout: 15000 });

  const resources = await page.evaluate(() => performance.getEntriesByType("resource").map((entry) => entry.name));
  const productRequests = resources.filter((url) => url.includes("/rest/v1/barang?"));
  const variantRequests = resources.filter((url) => url.includes("/rest/v1/varian_barang?"));
  const hasActiveFilter = (url) => {
    try { return new URL(url).searchParams.get("status") === "eq.active"; }
    catch { return url.includes("status=eq.active"); }
  };
  const filteredProductRequests = productRequests.filter(hasActiveFilter);
  const filteredVariantRequests = variantRequests.filter(hasActiveFilter);
  if (!filteredProductRequests.length) throw new Error("Query katalog walk-in tidak membatasi barang ke status aktif.");
  if (!filteredVariantRequests.length) throw new Error("Query katalog walk-in tidak membatasi varian ke status aktif.");
  if (await page.getByText("Jas Hujan", { exact: true }).count()) {
    throw new Error("Barang katalog nonaktif tampil pada pilihan barang sewa.");
  }

  await page.getByRole("tab", { name: "Paket rental" }).click();
  await page.waitForFunction(() => {
    const text = document.body.innerText || "";
    return text.includes("Atur periode rental") || text.includes("Belum ada paket rental aktif.");
  }, { timeout: 15000 });
  const activePackageCardCount = await page.getByText("Atur periode rental", { exact: true }).count();
  if (!activePackageCardCount && !(await page.getByText("Belum ada paket rental aktif.", { exact: true }).count())) {
    throw new Error("Katalog paket tidak menghasilkan daftar aktif atau empty state.");
  }

  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) {
    throw new Error("Katalog walk-in mengalami horizontal overflow: " + JSON.stringify(dimensions));
  }
  await capture("walk-in-rental-catalog-active-only");
  return {
    state: "VERIFIED",
    filteredProductRequests: filteredProductRequests.length,
    filteredVariantRequests: filteredVariantRequests.length,
    activePackageCardCount,
    inactiveProductAbsent: true,
    dimensions,
  };
}
