export default async function thermalReceiptPreview({ page, capture }) {
  const rentalNumber = page.getByText(/^RNT-\d{4}-\d+$/, { exact: true }).first();
  await rentalNumber.waitFor({ state: "visible", timeout: 15000 });
  await rentalNumber.click();

  const detailLink = page.getByRole("link", { name: "Lihat Detail Sewa" }).first();
  await detailLink.waitFor({ state: "visible", timeout: 10000 });
  await detailLink.click();
  await page.waitForURL((url) => /^\/penyewaan\/[^/]+$/.test(url.pathname), { timeout: 15000 });
  await page.getByTestId("rental-detail-root").waitFor({ state: "visible", timeout: 15000 });

  const receiptButton = page.getByRole("button", { name: "Struk", exact: true }).first();
  await receiptButton.waitFor({ state: "visible", timeout: 10000 });
  await receiptButton.click();

  const dialog = page.getByRole("dialog").first();
  await dialog.waitFor({ state: "visible", timeout: 10000 });
  const preview = page.frameLocator('iframe[title="Pratinjau struk Akasha Outdoor 58 mm"]');
  await preview.locator("body").waitFor({ state: "visible", timeout: 15000 });
  await preview.locator("img.brand-logo").waitFor({ state: "visible", timeout: 10000 });

  const evidence = await preview.locator("body").evaluate((body) => {
    const elements = Array.from(body.querySelectorAll("*"));
    const colors = [...new Set(elements
      .filter((element) => (element.textContent || "").trim().length > 0)
      .map((element) => getComputedStyle(element).color))];
    const logo = body.querySelector("img.brand-logo");
    return {
      bodyColor: getComputedStyle(body).color,
      textColors: colors,
      logoSource: logo?.getAttribute("src") ?? null,
      logoNaturalWidth: logo instanceof HTMLImageElement ? logo.naturalWidth : 0,
      paperWidth: getComputedStyle(body).width,
    };
  });

  if (evidence.bodyColor !== "rgb(0, 0, 0)") throw new Error("Warna teks body bukan hitam pekat: " + evidence.bodyColor);
  if (evidence.textColors.some((color) => color !== "rgb(0, 0, 0)")) throw new Error("Ada teks thermal yang masih bukan hitam: " + evidence.textColors.join(", "));
  if (!evidence.logoSource?.startsWith("data:image/png;base64,") || evidence.logoNaturalWidth !== 512) {
    throw new Error("Logo thermal monochrome tidak termuat sebagai PNG 512px: " + JSON.stringify(evidence));
  }

  await capture("thermal-receipt-preview");
  return { state: "VERIFIED", ...evidence };
}
