export default async function operationalUnitIdentity({ page, capture }) {
  await page.getByTestId("rental-operational-workspace").waitFor({
    state: "visible",
    timeout: 15000,
  });

  const cards = page.getByTestId("operational-unit-card");
  await cards.first().waitFor({ state: "visible", timeout: 15000 });
  await page.waitForFunction(() => {
    const images = Array.from(
      document.querySelectorAll('[data-testid="operational-unit-card"] img'),
    );
    return images.every((image) => image instanceof HTMLImageElement && image.complete);
  }, { timeout: 15000 });

  const identities = [];
  const imageResults = [];
  for (let index = 0; index < await cards.count(); index += 1) {
    const card = cards.nth(index);
    const text = (await card.innerText()).trim();
    if (!text || text.includes("Barang tidak dikenal")) {
      throw new Error("Nama barang pada kartu operasional belum terbaca.");
    }
    if (/\b[A-Z0-9]+(?:-[A-Z0-9]+){2,}\b/.test(text)) {
      throw new Error("Kode unit fisik masih tampil sebagai identitas utama kartu operasional: " + text);
    }

    const image = card.locator("img").first();
    const imageCount = await image.count();
    if (imageCount) {
      const metrics = await image.evaluate((element) => ({
        complete: element.complete,
        naturalWidth: element.naturalWidth,
        naturalHeight: element.naturalHeight,
        src: element.getAttribute("src"),
      }));
      if (!metrics.complete || metrics.naturalWidth <= 0 || metrics.naturalHeight <= 0) {
        throw new Error("Foto barang gagal dimuat pada kartu operasional.");
      }
      imageResults.push({ loaded: true, src: metrics.src });
    } else {
      imageResults.push({ loaded: false, fallback: true });
    }
    identities.push(text.split("\n")[0]);
  }

  await capture("penyewaan-operational-unit-identity");
  return {
    state: "VERIFIED",
    viewport: page.viewportSize(),
    unitCardCount: identities.length,
    identities,
    imageResults,
    noTechnicalUnitCodeVisible: true,
  };
}
