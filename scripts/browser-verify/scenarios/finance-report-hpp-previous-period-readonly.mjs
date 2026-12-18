export default async function financeReportHppPreviousPeriod({ page, baseURL, capture }) {
  await page.goto(baseURL + "/laporan", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.getByTestId("reports-page").waitFor({ state: "visible", timeout: 15000 });

  const start = page.getByLabel("Tanggal mulai");
  const end = page.getByLabel("Tanggal selesai");
  await start.fill("2026-11-01");
  await end.fill("2026-11-30");
  await page.waitForTimeout(800);
  await page.getByText("Transaksi Keuangan", { exact: true }).waitFor({ state: "visible", timeout: 20000 });
  await page.getByText("Penjualan Retail", { exact: true }).first().waitFor({ state: "visible", timeout: 10000 });

  const body = await page.locator("body").innerText();
  if (!body.includes("Rp 18.769") && !body.includes("Rp 18.769")) {
    throw new Error("HPP diketahui tidak memuat biaya penjualan tersimpan yang diharapkan. BODY=" + body.slice(0, 4500));
  }
  if (!body.includes("Rp 11.231") && !body.includes("Rp 11.231")) {
    throw new Error("Laba kotor terhitung tidak memuat selisih penjualan dan HPP yang diketahui. BODY=" + body.slice(0, 4500));
  }
  if (!body.includes("100%")) {
    throw new Error("Cakupan HPP pada periode penjualan yang memiliki HPP lengkap tidak mencapai 100% atau tidak terlihat.");
  }

  const metrics = await page.evaluate(() => ({
    viewportWidth: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
  }));
  if (metrics.documentWidth > metrics.viewportWidth + 2) {
    throw new Error("Horizontal overflow pada laporan periode November: " + JSON.stringify(metrics));
  }
  await capture("finance-report-retail-hpp-november");
  return {
    state: "VERIFIED",
    period: "2026-11-01..2026-11-30",
    hppKnownVisible: true,
    grossProfitKnownVisible: true,
    hppCoverageVisible: true,
    overflow: false,
  };
}
