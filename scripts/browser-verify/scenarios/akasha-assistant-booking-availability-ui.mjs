export default async function akashaAssistantBookingAvailabilityUi({ page, capture }) {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Viewport browser tidak tersedia.");
  let assistantChatRequests = 0;
  page.on("request", (request) => {
    if (!request.url().includes("/functions/v1/akasha-assistant")) return;
    try { if (request.postDataJSON()?.action === "chat") assistantChatRequests += 1; } catch { /* ignore */ }
  });

  const launcher = page.getByRole("button", { name: "Buka Akasha Assistant" });
  await launcher.waitFor({ state: "visible", timeout: 20000 });
  await launcher.click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible" });
  await dialog.getByRole("tab", { name: "Data & Analisis" }).click();
  await dialog.getByRole("tab", { name: /Prediksi Booking/ }).click();

  await dialog.getByLabel("Tanggal pickup").fill("2026-12-25");
  await dialog.getByLabel("Tanggal kembali").fill("2026-12-26");
  await dialog.getByLabel("Jumlah unit").fill("1");
  await dialog.getByLabel("Barang / varian").fill("Bandana / Slayer");
  await dialog.getByRole("button", { name: "Prediksi ketersediaan" }).click();

  await dialog.getByText(/Siap sekarang/, { exact: false }).first().waitFor({ state: "visible", timeout: 25000 });
  await dialog.getByText("Potensi pengembalian bukan ketersediaan yang dijamin", { exact: true }).waitFor({ state: "visible" });
  await dialog.getByText(/Asia\/Jakarta/).waitFor({ state: "visible" });
  const row = dialog.locator("div.rounded-xl.border").filter({ hasText: "Bandana / Slayer" }).first();
  const rowText = await row.innerText();
  if (!rowText.includes("5") && !rowText.includes("Siap sekarang")) {
    throw new Error("Baris barang tidak memuat hasil prediksi yang dapat diverifikasi: " + rowText);
  }
  if (assistantChatRequests !== 0) throw new Error("Prediksi Data & Analisis memanggil LLM chat.");

  await capture("akasha-assistant-booking-availability-ui");
  await dialog.getByRole("button", { name: "Tutup Akasha Assistant" }).click();
  await dialog.waitFor({ state: "hidden" });

  return {
    state: "VERIFIED",
    viewport,
    route: "/dashboard",
    product: "Bandana / Slayer",
    dateRange: "2026-12-25 through 2026-12-26",
    timezone: "Asia/Jakarta",
    querySource: "authenticated public SQL RPC",
    assistantChatRequests,
    rowText: rowText.slice(0, 700),
  };
}
