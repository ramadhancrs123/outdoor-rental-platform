export default async function inventoryInactiveUnitReason({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Unit 14" }).waitFor({ state: "visible", timeout: 25000 });
  const actions = page.getByRole("navigation", { name: "Bagian detail unit" });
  await actions.getByRole("button", { name: /^Aksi$/ }).click();
  await page.getByText("Unit dinonaktifkan · tidak masuk stok aktif", { exact: true }).waitFor({ state: "visible" });
  await page.getByText("Unit ke-014 ditandai nonaktif sementara; verifikasi fisik kembali pada 20-12-2026.", { exact: true }).waitFor({ state: "visible" });
  if (await page.getByRole("button", { name: /Verifikasi & Tetapkan Siap Disewakan/ }).count()) {
    throw new Error("Unit nonaktif tidak boleh menawarkan tindakan menetapkan kesiapan stok.");
  }
  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) {
    throw new Error("Detail unit nonaktif mengalami horizontal overflow: " + JSON.stringify(dimensions));
  }
  await capture("inventory-inactive-unit-reason");
  return { state: "VERIFIED", inactiveReasonVisible: true, readinessActionHidden: true, dimensions };
}
