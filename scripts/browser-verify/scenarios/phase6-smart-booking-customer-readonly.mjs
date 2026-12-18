import fs from "node:fs/promises";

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

async function addFirstProductOption(page, label) {
  const cards = page.getByRole("button", { name: /Pilih barang/ });
  if (await cards.count() === 0) {
    return { state: "BLOCKED_CATALOG", reason: "Tidak ada kartu produk pada filter " + label + "." };
  }

  await cards.first().click();
  const dialog = page.locator('[role="dialog"]').last();
  await dialog.waitFor({ state: "visible" });

  const section = dialog.getByText(label, { exact: true });
  if (!(await section.count())) {
    await page.getByRole("button", { name: "Tutup pilihan barang" }).click();
    return { state: "BLOCKED_CATALOG", reason: "Produk pertama tidak memiliki opsi " + label + "." };
  }

  const increment = dialog.getByRole("button", { name: /Tambah / }).first();
  if (!(await increment.count())) {
    throw new Error("Opsi " + label + " terlihat tetapi tidak memiliki kontrol kuantitas.");
  }
  await increment.click();
  await dialog.getByRole("button", { name: "Konfirmasi pilihan barang" }).click();
  return { state: "VERIFIED" };
}

export default async function phase6SmartBookingCustomerReadonly({ page, baseURL, capture }) {
  if (!new URL(page.url()).pathname.endsWith("/katalog")) {
    throw new Error("/booking harus mengarahkan customer ke satu-satunya entry /katalog.");
  }

  await page.getByRole("heading", { name: "Akasha Smart Booking" }).waitFor({
    state: "visible",
    timeout: 25000,
  });
  await assertNoHorizontalOverflow(page, "Customer katalog");

  for (const tab of ["Semua", "Sewa", "Beli"]) {
    await page.getByRole("button", { name: tab, exact: true }).waitFor({ state: "visible" });
  }
  await capture("smart-booking-catalog-single-entry");

  await page.getByRole("button", { name: "Sewa", exact: true }).click();
  const rental = await addFirstProductOption(page, "Pilihan sewa");
  if (rental.state !== "VERIFIED") {
    return { ...rental, checks: ["catalog-entry", "catalog-rental-filter"], writes: 0 };
  }

  await page.getByRole("button", { name: "Beli", exact: true }).click();
  const sale = await addFirstProductOption(page, "Pilihan beli");
  if (sale.state !== "VERIFIED") {
    return { ...sale, checks: ["catalog-entry", "rental-option-added", "catalog-sale-filter"], writes: 0 };
  }

  const cartSummary = page.getByRole("button", { name: /Tinjau keranjang/ });
  await cartSummary.waitFor({ state: "visible" });
  await cartSummary.click();

  const cartDialog = page.locator('[role="dialog"]').last();
  await cartDialog.waitFor({ state: "visible" });
  await cartDialog.getByText(/Sewa/).first().waitFor({ state: "visible" });
  await cartDialog.getByText(/Beli/).first().waitFor({ state: "visible" });
  await cartDialog.getByRole("button", { name: "Lanjut konfirmasi booking" }).click();

  const review = page.locator('[role="dialog"]').last();
  await review.waitFor({ state: "visible" });
  await review.getByRole("heading", { name: "Barang pilihan" }).waitFor({ state: "visible" });
  await review.getByText("Tanggal ambil", { exact: true }).waitFor({ state: "visible" });
  await review.getByText("Tanggal kembali", { exact: true }).waitFor({ state: "visible" });
  await review.getByPlaceholder("Nama sesuai identitas").fill("Phase 6 E2E Customer");
  await review.getByPlaceholder("08xxxxxxxxxx").fill("081234567890");
  await review.getByText(/stok belum dikunci/i).waitFor({ state: "visible" });
  await assertNoHorizontalOverflow(page, "Customer final review");
  await capture("smart-booking-customer-mixed-review");

  let capturedRequest = null;
  let interceptedCount = 0;
  await page.route("**/api/akasha-smart-booking/bookings", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    interceptedCount += 1;
    capturedRequest = {
      payload: route.request().postDataJSON(),
      idempotencyKey: route.request().headers()["idempotency-key"] ?? null,
    };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        reference_code: "PHASE6-MOCK-20261110",
        access_code: "ABCD2345",
        portal_link_token: "a".repeat(64),
        credential_requires_rotation: false,
        workflow_status: "received",
        total_estimate: 25000,
        currency_code: "IDR",
        stock_lock_status: "not_locked",
      }),
    });
  });

  await review.getByRole("button", { name: "Kirim booking sekarang" }).click();
  await page.waitForURL("**/booking/sukses", { timeout: 25000 });
  await page.getByText("Booking berhasil dikirim", { exact: true }).waitFor({ state: "visible" });
  await page.getByText("PHASE6-MOCK-20261110", { exact: true }).waitFor({ state: "visible" });
  await page.getByText("ABCD2345", { exact: true }).waitFor({ state: "visible" });
  await page.getByRole("img", { name: "QR portal booking pribadi" }).waitFor({ state: "visible" });
  await assertNoHorizontalOverflow(page, "Customer booking receipt");

  if (!capturedRequest || interceptedCount !== 1) {
    throw new Error("Mock booking API tidak menerima tepat satu request.");
  }
  const requestBooking = capturedRequest.payload?.booking;
  if (!Array.isArray(requestBooking?.lines) || requestBooking.lines.length < 1) {
    throw new Error("Payload rental tidak ikut dikirim.");
  }
  if (!Array.isArray(requestBooking?.purchase_lines) || requestBooking.purchase_lines.length < 1) {
    throw new Error("Payload pembelian tidak ikut dikirim.");
  }
  if (!requestBooking.mulai_rencana || !requestBooking.selesai_rencana) {
    throw new Error("Periode rental tidak ikut dikirim.");
  }
  if (!capturedRequest.idempotencyKey || !/^[0-9a-f-]{36}$/i.test(capturedRequest.idempotencyKey)) {
    throw new Error("Idempotency-Key tidak berbentuk UUID.");
  }
  await capture("smart-booking-mocked-success-receipt");

  const pngDownloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Unduh PNG" }).click();
  const pngDownload = await pngDownloadPromise;
  const pngPath = await pngDownload.path();
  const pngHeader = pngPath ? await fs.readFile(pngPath).then((bytes) => [...bytes.subarray(0, 8)]) : [];
  if (pngHeader.join(",") !== "137,80,78,71,13,10,26,10") {
    throw new Error("Export PNG tidak menghasilkan berkas PNG yang valid.");
  }

  const pdfDownloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Unduh PDF" }).click();
  const pdfDownload = await pdfDownloadPromise;
  const pdfPath = await pdfDownload.path();
  const pdfHeader = pdfPath ? await fs.readFile(pdfPath).then((bytes) => bytes.subarray(0, 8).toString("ascii")) : "";
  if (!pdfHeader.startsWith("%PDF-1.")) {
    throw new Error("Export PDF tidak menghasilkan dokumen PDF yang valid.");
  }

  await page.goto(baseURL + "/booking/portal", { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Cek booking Anda" }).waitFor({
    state: "visible",
    timeout: 20000,
  });
  await page.getByPlaceholder("Contoh: ABCD2345").waitFor({ state: "visible" });
  await page.getByRole("button", { name: /Masuk ke portal/ }).waitFor({ state: "visible" });
  const robots = await page.locator('meta[name="robots"]').getAttribute("content");
  if (!robots?.includes("noindex")) {
    throw new Error("Portal customer harus tetap noindex.");
  }
  await assertNoHorizontalOverflow(page, "Customer portal");
  await capture("smart-booking-customer-portal-code-login");

  await page.goto(baseURL + "/booking/checkout", { waitUntil: "domcontentloaded" });
  if (!new URL(page.url()).pathname.endsWith("/katalog")) {
    throw new Error("/booking/checkout harus mengarahkan ke /katalog.");
  }

  return {
    state: "VERIFIED",
    mode: "FRONTEND_E2E_WITH_MOCKED_BOOKING_API",
    writes: 0,
    checks: [
      "legacy-booking-route-redirects-to-single-catalog-entry",
      "catalog-rental-selection-and-explicit-confirmation",
      "catalog-purchase-selection-and-explicit-confirmation",
      "mixed-rental-purchase-cart",
      "cart-review-and-rental-date-input",
      "customer-data-and-stock-disclosure",
      "mixed-rental-purchase-api-payload",
      "idempotency-header",
      "mocked-success-page-reference-and-access-code",
      "customer-private-portal-link-and-qr-rendered",
      "png-export-file-signature",
      "pdf-export-file-signature",
      "customer-code-login-gate-and-noindex",
      "legacy-checkout-route-redirects-to-single-catalog-entry",
      "mobile-horizontal-overflow",
    ],
    evidence: {
      interceptedBookingRequests: interceptedCount,
      rentalLines: requestBooking.lines.length,
      purchaseLines: requestBooking.purchase_lines.length,
      pngFilename: pngDownload.suggestedFilename(),
      pdfFilename: pdfDownload.suggestedFilename(),
      generatedQr: true,
      databaseWrites: 0,
    },
  };
}
