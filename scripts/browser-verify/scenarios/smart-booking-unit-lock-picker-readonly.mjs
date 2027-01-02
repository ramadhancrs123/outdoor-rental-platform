async function assertNoHorizontalOverflow(page) {
  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) {
    throw new Error("Dialog pemilihan unit mengalami horizontal overflow: " + JSON.stringify(dimensions));
  }
  return dimensions;
}

export default async function smartBookingUnitLockPickerReadonly({ page }) {
  const detail = page.locator('[data-testid="akasha-smart-booking-detail"]');
  await detail.waitFor({ state: "visible", timeout: 25000 });
  const lockButton = detail.getByRole("button", { name: "Kunci barang", exact: true }).first();
  await lockButton.waitFor({ state: "visible", timeout: 15000 });
  await lockButton.click();

  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible" });
  await dialog.getByRole("heading", { name: "Pilih unit fisik booking" }).waitFor({ state: "visible" });
  await page.getByText(/Pilih [0-9]+ unit fisik/).first().waitFor({ state: "visible", timeout: 25000 });

  const requirementCount = await dialog.locator("section.rounded-xl.border").count();
  const unitOptionCount = await dialog.locator("section.rounded-xl.border button").count();
  if (requirementCount < 1) {
    throw new Error("Kebutuhan barang booking tidak muncul pada pemilih unit.");
  }
  const dimensions = await assertNoHorizontalOverflow(page);
  const summary = {
    state: "VERIFIED",
    dialog: "Pilih unit fisik booking",
    requirementCount,
    unitOptionCount,
    dimensions,
    writeCommandSubmitted: false,
  };
  console.log("SMART_BOOKING_LOCK_PICKER", JSON.stringify(summary));
  return summary;
}
