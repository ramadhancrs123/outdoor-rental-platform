export default async function financeRetailHppReadonly({ page, baseURL, capture }) {
  await page.goto(baseURL + "/keuangan/retail", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.getByRole("heading", { name: "Analisis Retail" }).waitFor({ state: "visible", timeout: 15000 });

  const periodButton = page.getByRole("button", { name: "Atur periode keuangan" });
  await periodButton.click();
  await page.getByRole("button", { name: "Rentang", exact: true }).click();
  await page.getByLabel("Tanggal mulai").fill("2026-11-01");
  await page.getByLabel("Tanggal selesai").fill("2026-11-30");
  await periodButton.click().catch(() => {});
  await page.waitForLoadState("networkidle").catch(() => {});

  const body = await page.locator("body").innerText();
  if (!body.includes("2026-11-01") || !body.includes("2026-11-30")) {
    throw new Error("Periode Analisis Retail tidak berubah ke November 2026.");
  }
  for (const label of [
    "Omzet penjualan",
    "HPP terhitung",
    "Laba kotor terhitung",
    "Kelengkapan HPP",
    "Pembelian selesai",
    "Kas keluar pembelian",
  ]) {
    await page.getByText(label, { exact: true }).first().waitFor({ state: "visible", timeout: 10000 });
  }
  if (!body.includes("Rp 18.769") && !body.includes("Rp 18.769")) {
    throw new Error("Analisis Retail belum menampilkan HPP transaksi penjualan tersimpan. BODY=" + body.slice(0, 4000));
  }
  if (!body.includes("Rp 11.231") && !body.includes("Rp 11.231")) {
    throw new Error("Analisis Retail belum menampilkan laba kotor HPP yang diketahui.");
  }
  if (!body.includes("100%")) {
    throw new Error("Cakupan HPP belum mencapai 100% pada periode dengan HPP lengkap.");
  }
  const metrics = await page.evaluate(() => ({
    viewportWidth: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
  }));
  if (metrics.documentWidth > metrics.viewportWidth + 2) {
    throw new Error("Horizontal overflow pada Analisis Retail: " + JSON.stringify(metrics));
  }
  await capture("finance-retail-hpp-november");
  return {
    state: "VERIFIED",
    period: "2026-11-01..2026-11-30",
    hppAndGrossProfitVisible: true,
    hppCoverageVisible: true,
    purchaseCashOutVisible: true,
    overflow: false,
  };
}
