export default async function financeReportHppReadonly({ page, baseURL, capture }) {
  await page.goto(baseURL + "/laporan", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.getByTestId("reports-page").waitFor({ state: "visible", timeout: 15000 });
  await page.getByRole("heading", { name: "Laporan" }).waitFor({ state: "visible", timeout: 10000 });
  await page.getByText("Transaksi Keuangan", { exact: true }).waitFor({ state: "visible", timeout: 20000 });

  const requiredLabels = [
    "Pemasukan tercatat",
    "Kas keluar tercatat",
    "Arus kas operasional",
    "Pembelian & stok",
    "Kas keluar selain pembelian",
    "Omzet penjualan selesai",
    "HPP diketahui",
    "Laba kotor terhitung",
    "Cakupan HPP",
    "Omzet tanpa HPP",
    "HPP barang bonus",
    "Kesiapan Biaya Aset Rental",
  ];
  for (const label of requiredLabels) {
    await page.getByText(label, { exact: true }).first().waitFor({ state: "visible", timeout: 10000 });
  }

  const reportText = await page.locator("body").innerText();
  if (/Laporan gagal dimuat|finance report failed/i.test(reportText)) {
    throw new Error("Laporan Keuangan gagal dimuat: " + reportText.slice(0, 1500));
  }
  if (!/156/.test(reportText)) {
    throw new Error("Snapshot kesiapan biaya aset rental belum menampilkan jumlah unit yang teridentifikasi.");
  }

  const metrics = await page.evaluate(() => ({
    viewportWidth: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
  }));
  if (metrics.documentWidth > metrics.viewportWidth + 2) {
    throw new Error("Horizontal overflow pada laporan Keuangan: " + JSON.stringify(metrics));
  }
  await capture("finance-report-cashflow-hpp-rental-readonly");

  return {
    state: "VERIFIED",
    cashflowSummaryVisible: true,
    retailHppMetricsVisible: true,
    rentalAssetCostReadinessVisible: true,
    noHorizontalOverflow: true,
  };
}
