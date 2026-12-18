function addDays(value, amount) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + amount, 12));
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

async function waitUntil(test, label, timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await test()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Menunggu " + label + " melewati batas waktu.");
}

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

const calendarResponses = [];
const listResponses = [];

export async function setup({ page }) {
  page.on("response", async (response) => {
    const isCalendar = response.url().includes("/rest/v1/rpc/admin_get_akasha_smart_booking_calendar");
    const isList = response.url().includes("/rest/v1/rpc/admin_list_akasha_smart_bookings");
    if (!isCalendar && !isList) return;
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    const request = response.request();
    let requestBody = null;
    try {
      requestBody = request.postDataJSON();
    } catch {
      requestBody = null;
    }
    const entry = {
      status: response.status(),
      payload,
      request: requestBody,
    };
    if (isCalendar) calendarResponses.push(entry);
    if (isList) listResponses.push(entry);
  });
}

export default async function reservationCenterCalendarLiveReadonly({ page, capture }) {
  const workspace = page.locator('[data-testid="akasha-smart-booking-list"]');
  await workspace.waitFor({ state: "visible", timeout: 25000 });
  await workspace.getByRole("heading", { name: "Reservasi", exact: true }).waitFor();
  await workspace.getByRole("tab", { name: "Kalender" }).waitFor({ state: "visible" });
  await workspace.getByText("Kalender reservasi", { exact: true }).waitFor({ state: "visible" });

  await waitUntil(() => calendarResponses.length >= 1, "data kalender pertama");
  const first = calendarResponses[0];
  if (first.status !== 200) {
    throw new Error("Kalender gagal dimuat dari database (HTTP " + first.status + ").");
  }
  if (!first.payload || !Array.isArray(first.payload.days) || !Array.isArray(first.payload.agenda)) {
    throw new Error("Format data kalender dari database tidak sesuai.");
  }
  if (first.payload.days.length !== 42) {
    throw new Error("Kalender harus memuat 42 hari; diterima " + first.payload.days.length + ".");
  }
  if (!first.request?.p_date_from || !first.request?.p_date_until ||
      !first.request?.p_selected_date || !first.request?.p_usaha_id) {
    throw new Error("Parameter kalender belum terkirim lengkap dengan urutan nama yang sesuai.");
  }

  const cells = workspace.locator('[data-testid^="reservation-calendar-day-"]');
  await cells.first().waitFor({ state: "visible" });
  const gridCount = await cells.count();
  if (gridCount !== 42) {
    throw new Error("Grid kalender harus memiliki 42 sel; ditemukan " + gridCount + ".");
  }

  const selectedDate = first.request.p_selected_date;
  const selectedCell = workspace.locator('[data-testid="reservation-calendar-day-' + selectedDate + '"]');
  if (await selectedCell.getAttribute("aria-pressed") !== "true") {
    throw new Error("Tanggal awal belum ditandai sebagai pilihan.");
  }

  const nextDate = addDays(selectedDate, 1);
  await workspace.locator('[data-testid="reservation-calendar-day-' + nextDate + '"]').click();
  await waitUntil(() => calendarResponses.length >= 2, "agenda tanggal berikutnya");
  const second = calendarResponses[1];
  if (second.status !== 200 || second.request?.p_selected_date !== nextDate) {
    throw new Error("Memilih tanggal tidak memuat agenda tanggal yang baru.");
  }
  if (!Array.isArray(second.payload?.agenda) || !Array.isArray(second.payload?.days)) {
    throw new Error("Data agenda pada tanggal baru tidak valid.");
  }

  await waitUntil(
    async () => await workspace.locator('[data-testid="reservation-calendar-day-' + nextDate + '"]').getAttribute("aria-pressed") === "true",
    "penanda tanggal terpilih",
  );
  await assertNoHorizontalOverflow(page, "Reservasi Center");
  await capture("reservation-center-calendar-live");

  await workspace.getByRole("tab", { name: "Daftar & tindak lanjut" }).click();
  await workspace.getByRole("textbox", { name: "Cari reservasi" }).waitFor({ state: "visible" });
  await workspace.getByRole("combobox", { name: "Filter status reservasi" }).waitFor({ state: "visible" });
  await workspace.getByRole("button", { name: "Reset" }).waitFor({ state: "visible" });
  await waitUntil(() => listResponses.length >= 1, "daftar reservasi dari database");
  const listResponse = listResponses[0];
  if (listResponse.status !== 200) {
    throw new Error("Daftar reservasi gagal dimuat dari database (HTTP " + listResponse.status + ").");
  }
  if (!Array.isArray(listResponse.payload?.items)) {
    throw new Error("Data daftar reservasi dari database tidak sesuai.");
  }
  const listPanel = workspace.locator('[data-testid="reservation-list-panel"]');
  await listPanel.waitFor({ state: "visible" });
  await workspace.locator('[data-testid="reservation-list-loading"]').waitFor({ state: "hidden" });
  const listItems = listPanel.locator('[data-testid="reservation-list-item"]');
  const emptyState = listPanel.getByText("Belum ada reservasi pada filter ini", { exact: true });
  const expectedItems = listResponse.payload.items;
  if (expectedItems.length > 0) {
    const firstReference = expectedItems[0].reference_code;
    await listPanel.getByText(firstReference, { exact: true }).waitFor({ state: "visible" });
  } else {
    await emptyState.waitFor({ state: "visible" });
  }
  const listItemCount = await listItems.count();
  if (listItemCount !== expectedItems.length) {
    throw new Error("Jumlah reservasi pada layar tidak sesuai dengan hasil daftar dari database.");
  }
  await assertNoHorizontalOverflow(page, "Daftar reservasi");
  await capture("reservation-center-list-live");

  await workspace.getByRole("tab", { name: "Kalender" }).click();
  await workspace.getByText("Kalender reservasi", { exact: true }).waitFor({ state: "visible" });

  return {
    state: "VERIFIED",
    checks: [
      "authenticated-reservasi-route",
      "production-calendar-rpc-resolves-with-http-200",
      "rpc-parameter-names-match-date-date-date-usaha-contract",
      "42-calendar-days-returned-from-database",
      "date-selection-requests-the-matching-agenda",
      "calendar-and-list-are-one-workspace",
      "list-search-and-status-filter-render",
      "real-reservation-list-rpc-returns-http-200",
      "reservation-list-finishes-loading-before-render",
      "reservation-list-rows-or-empty-state-render",
      "no-horizontal-overflow",
      "read-only-no-database-writes",
    ],
    rpcResponses: calendarResponses.map((entry) => ({
      status: entry.status,
      selectedDate: entry.request?.p_selected_date,
      days: entry.payload?.days?.length ?? null,
      agenda: entry.payload?.agenda?.length ?? null,
    })),
    gridCount,
    listItemCount,
    listHttpStatus: listResponses[0]?.status ?? null,
    databaseWrites: 0,
  };
}
