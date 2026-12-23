export default async function pemasokCreateCompact({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Tambah Pemasok" }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByRole("navigation", { name: "Tahapan Proses" }).waitFor({ state: "visible" });
  await page.getByLabel("Nama Pemasok").waitFor({ state: "visible" });
  await page.waitForTimeout(200);
  await capture("supplier-create-form");

  await page.getByLabel("Nama Pemasok").fill("Pemasok Demo Verifikasi");
  await page.getByRole("button", { name: /Tinjau Data/ }).click();
  await page.getByText("Tinjau Data Pemasok").waitFor({ state: "visible" });
  await capture("supplier-create-review");

  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) throw new Error("Form Pemasok mengalami horizontal overflow: " + JSON.stringify(dimensions));
  return { state: "VERIFIED", reviewVisible: true, dimensions };
}
