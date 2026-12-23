export default async function perawatanCompactWorkspace({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Perawatan" }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByRole("group", { name: "Ringkasan perawatan" }).waitFor({ state: "visible" });
  await page.getByRole("tablist", { name: "Alur kondisi unit" }).waitFor({ state: "visible" });
  await page.getByPlaceholder("Cari barang, kode unit, atau pekerjaan...").waitFor({ state: "visible" });
  await page.waitForTimeout(300);
  await capture("maintenance-list-compact");

  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) throw new Error("Halaman Perawatan mengalami horizontal overflow: " + JSON.stringify(dimensions));
  return { state: "VERIFIED", kpiCards: await page.getByRole("group", { name: "Ringkasan perawatan" }).locator("[data-slot='card']").count(), maintenanceCards: await page.getByTestId("maintenance-card").count(), dimensions };
}
