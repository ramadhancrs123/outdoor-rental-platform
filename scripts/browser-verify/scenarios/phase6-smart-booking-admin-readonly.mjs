async function assertNoHorizontalOverflow(page, label) {
  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) {
    throw new Error(label + " mengalami horizontal overflow: " + JSON.stringify(dimensions));
  }
}

export default async function phase6SmartBookingAdminReadonly({ page, capture }) {
  const queue = page.locator('[data-testid="akasha-smart-booking-list"]');
  await queue.waitFor({ state: "visible", timeout: 25000 });
  await assertNoHorizontalOverflow(page, "Admin booking queue");

  const heading = await queue.locator("h1").innerText();
  if (heading.trim() !== "Booking Online") {
    throw new Error("Judul antrean Smart Booking tidak sesuai.");
  }

  const noStockLockNotice = queue.getByText("Booking bukan penguncian stok", { exact: true });
  await noStockLockNotice.waitFor({ state: "visible" });

  const search = queue.getByRole("textbox", { name: "Cari booking" });
  await search.fill("PHASE6-READONLY-NO-MATCH-20261110");
  await page.getByText("Belum ada booking pada filter ini", { exact: true }).waitFor({
    state: "visible",
    timeout: 20000,
  });

  const reset = queue.getByRole("button", { name: "Reset", exact: true });
  await reset.click();
  await search.waitFor({ state: "visible" });
  await capture("smart-booking-admin-queue-readonly");

  return {
    state: "VERIFIED",
    checks: [
      "admin-authenticated-route",
      "booking-queue-rendered",
      "no-stock-reservation-disclosure-visible",
      "server-side-search-empty-result",
      "filter-reset",
    ],
  };
}
