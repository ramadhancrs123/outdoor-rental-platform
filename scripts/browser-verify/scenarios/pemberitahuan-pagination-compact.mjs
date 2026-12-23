export default async function pemberitahuanPaginationCompact({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Pemberitahuan" }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByRole("region", { name: "Daftar pemberitahuan" }).waitFor({ state: "visible" });
  await page.waitForTimeout(250);
  await capture("notifications-compact");

  const pagination = page.getByRole("navigation", { name: "Paginasi pemberitahuan" });
  const paginationVisible = await pagination.isVisible().catch(() => false);
  if (paginationVisible) {
    const next = pagination.getByRole("button", { name: "Berikutnya" });
    if (await next.isVisible() && await next.isEnabled()) {
      await next.click();
      await page.waitForTimeout(300);
      await capture("notifications-page-2");
    }
  }

  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) {
    throw new Error("Halaman Pemberitahuan mengalami horizontal overflow: " + JSON.stringify(dimensions));
  }

  return {
    state: "VERIFIED",
    notificationRows: await page.locator("[data-notification-id]").count(),
    paginationVisible,
    dimensions,
  };
}
