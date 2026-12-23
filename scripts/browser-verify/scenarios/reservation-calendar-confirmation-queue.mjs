export default async function reservationCalendarConfirmationQueue({ page, capture }) {
  await page.getByRole("heading", { level: 1, name: "Reservasi" }).waitFor({ state: "visible", timeout: 25000 });
  await page.getByRole("tab", { name: "Kalender" }).click();
  await page.getByText("Kalender reservasi", { exact: true }).waitFor({ state: "visible", timeout: 15000 });

  const openQueue = page.getByRole("button", { name: /Antrean/ });
  await openQueue.waitFor({ state: "visible" });
  await openQueue.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Antrean Konfirmasi Reservasi" }).waitFor({ state: "visible", timeout: 10000 });

  const pendingTab = dialog.getByRole("tab", { name: /Menunggu Konfirmasi/ });
  const confirmedTab = dialog.getByRole("tab", { name: /Sudah Dikonfirmasi/ });
  await pendingTab.waitFor({ state: "visible" });
  await page.waitForTimeout(350);
  const pendingCards = await dialog.getByTestId("reservation-confirmation-queue-card").count();
  const pendingEmpty = await dialog.getByText("Tidak ada reservasi menunggu konfirmasi", { exact: true }).count();
  if (!pendingCards && !pendingEmpty) throw new Error("Antrean menunggu konfirmasi tidak menampilkan daftar maupun empty state.");
  await capture("reservation-queue-pending");

  await confirmedTab.click();
  await page.waitForTimeout(350);
  const confirmedCards = await dialog.getByTestId("reservation-confirmation-queue-card").count();
  const confirmedEmpty = await dialog.getByText("Belum ada reservasi dikonfirmasi", { exact: true }).count();
  if (!confirmedCards && !confirmedEmpty) throw new Error("Antrean reservasi dikonfirmasi tidak menampilkan daftar maupun empty state.");
  await capture("reservation-queue-confirmed");

  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 1) throw new Error("Dialog antrean mengalami horizontal overflow: " + JSON.stringify(dimensions));
  return { state: "VERIFIED", pendingCards, pendingEmpty: Boolean(pendingEmpty), confirmedCards, confirmedEmpty: Boolean(confirmedEmpty), dimensions };
}
