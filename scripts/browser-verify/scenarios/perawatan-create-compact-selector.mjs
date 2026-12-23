export default async function perawatanCreateCompactSelector({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Buat Perawatan" }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByRole("group", { name: "Asal perawatan" }).waitFor({ state: "visible" });
  await capture("maintenance-create-inspection-source");

  await page.getByRole("button", { name: "Pilih Unit Langsung" }).click();
  await page.getByPlaceholder("Cari barang, varian, atau kode unit...").waitFor({ state: "visible" });
  await page.waitForTimeout(300);
  await capture("maintenance-create-manual-unit-selector");

  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) throw new Error("Form Perawatan mengalami horizontal overflow: " + JSON.stringify(dimensions));
  const selector = page.getByTestId("maintenance-unit-picker");
  return { state: "VERIFIED", unitOptions: await selector.locator("button[aria-pressed]").count(), emptyState: await selector.getByText(/Tidak ada unit siap/).count(), dimensions };
}
