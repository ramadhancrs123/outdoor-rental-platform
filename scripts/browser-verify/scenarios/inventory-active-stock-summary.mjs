export default async function inventoryActiveStockSummary({ page, capture }) {
  await page.getByText("Total unit aktif", { exact: true }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByText("Siap disewakan", { exact: true }).waitFor({ state: "visible" });
  await page.getByText("Disewa", { exact: true }).waitFor({ state: "visible" });
  await page.getByText("Perhatian", { exact: true }).first().waitFor({ state: "visible" });

  const kpis = await page.evaluate(() => {
    const labels = ["Total unit aktif", "Siap disewakan", "Disewa", "Perhatian"];
    return Object.fromEntries(labels.map((label) => {
      const element = [...document.querySelectorAll("span")].find((node) => node.textContent?.trim() === label);
      const card = element?.parentElement?.parentElement;
      const value = card?.querySelector("p")?.textContent?.trim() ?? null;
      return [label, value === null ? null : Number(value.replace(/[^0-9-]/g, ""))];
    }));
  });

  if (Object.values(kpis).some((value) => value === null || !Number.isFinite(value))) {
    throw new Error("Sebagian KPI inventaris tidak berhasil dibaca: " + JSON.stringify(kpis));
  }
  const total = kpis["Total unit aktif"];
  const ready = kpis["Siap disewakan"];
  const rented = kpis["Disewa"];
  const attention = kpis["Perhatian"];
  if (total !== ready + rented + attention) {
    throw new Error("Total unit aktif tidak sesuai komposisi stok: " + JSON.stringify(kpis));
  }
  if (total !== 300 || ready !== 293 || rented !== 5 || attention !== 2) {
    throw new Error("KPI tidak sama dengan hasil audit stok live terakhir: " + JSON.stringify(kpis));
  }

  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) {
    throw new Error("Halaman inventaris mengalami horizontal overflow: " + JSON.stringify(dimensions));
  }

  await capture("inventory-active-stock-kpis");
  return { state: "VERIFIED", kpis, invariant: "total = ready + rented + attention", dimensions };
}
