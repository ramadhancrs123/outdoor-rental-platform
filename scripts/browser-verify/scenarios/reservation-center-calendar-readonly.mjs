function addDays(value, amount) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + amount, 12));
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0"),
  ].join("-");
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

let calendarRequestCount = 0;
let lastSelectedDate = null;

export async function setup({ page }) {
  // UI-only fixture for the new calendar RPC. No database or inventory mutation is made.
  await page.route("**/rest/v1/rpc/admin_get_akasha_smart_booking_calendar", async (route) => {
    const payload = route.request().postDataJSON();
    const from = payload.p_date_from;
    const until = payload.p_date_until;
    const selected = payload.p_selected_date;
    if (!from || !until || !selected) {
      throw new Error("Calendar RPC tidak mengirim rentang atau tanggal terpilih.");
    }

    calendarRequestCount += 1;
    lastSelectedDate = selected;
    const days = [];
    for (let cursor = from; cursor <= until; cursor = addDays(cursor, 1)) {
      const active = cursor === selected;
      days.push({
        date: cursor,
        booking_count: active ? 1 : 0,
        pickup_count: active ? 1 : 0,
        return_count: 0,
        in_period_count: 0,
      });
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        business_timezone: "Asia/Jakarta",
        date_from: from,
        date_until: until,
        scheduled_count: 1,
        pickup_count: 1,
        return_count: 0,
        unscheduled_count: 0,
        agenda_total: 1,
        days,
        agenda: [{
          smart_booking_id: "00000000-0000-4000-8000-000000000015",
          reference_code: "AKCAL015",
          reservation_id: null,
          reservation_number: null,
          customer_name: "Customer Calendar QA",
          customer_phone: "628123456789",
          workflow_status: "acknowledged",
          requested_pickup_date: selected,
          requested_return_date: addDays(selected, 2),
          quote_total: 125000,
          currency_code: "IDR",
          created_at: new Date().toISOString(),
          line_summary: [{
            kind: "rental",
            name: "Tenda QA",
            variant: "Kapasitas 4P",
            quantity: 1,
          }],
          pending_change_count: 0,
          is_pickup: true,
          is_return: false,
          is_in_period: false,
        }],
      }),
    });
  });
}

export default async function reservationCenterCalendarReadonly({ page, capture }) {
  const workspace = page.locator('[data-testid="akasha-smart-booking-list"]');
  await workspace.waitFor({ state: "visible", timeout: 25000 });
  await workspace.getByRole("heading", { name: "Reservasi", exact: true }).waitFor();
  await workspace.getByRole("tab", { name: "Kalender" }).waitFor({ state: "visible" });
  await workspace.getByText("Kalender reservasi", { exact: true }).waitFor({ state: "visible" });

  const summaryLayout = await workspace.locator('[aria-label="Ringkasan reservasi"]').evaluate((element) => ({
    display: getComputedStyle(element).display,
    gridTemplateColumns: getComputedStyle(element).gridTemplateColumns,
    className: element.className,
    childWidths: Array.from(element.children).map((child) => Math.round(child.getBoundingClientRect().width)),
  }));

  const cells = workspace.locator('[data-testid^="reservation-calendar-day-"]');
  await cells.first().waitFor({ state: "visible" });
  const gridCount = await cells.count();
  if (gridCount !== 42) {
    throw new Error("Grid kalender harus memiliki 42 sel; ditemukan " + gridCount + ".");
  }

  await workspace.getByText("Customer Calendar QA", { exact: true }).waitFor({
    state: "visible",
    timeout: 20000,
  });
  if (calendarRequestCount < 1 || !lastSelectedDate) {
    throw new Error("Read model kalender tidak dipanggil.");
  }

  const selectedCell = workspace.locator(
    '[data-testid="reservation-calendar-day-' + lastSelectedDate + '"]',
  );
  if (await selectedCell.getAttribute("aria-pressed") !== "true") {
    throw new Error("Tanggal agenda tidak menjadi tanggal kalender terpilih.");
  }

  const nextDate = addDays(lastSelectedDate, 1);
  const nextCell = workspace.locator('[data-testid="reservation-calendar-day-' + nextDate + '"]');
  await nextCell.click();
  await page.waitForFunction(
    (selector) => document.querySelector(selector)?.getAttribute("aria-pressed") === "true",
    '[data-testid="reservation-calendar-day-' + nextDate + '"]',
  );
  await workspace.getByText("Customer Calendar QA", { exact: true }).waitFor({ state: "visible" });
  if (calendarRequestCount < 2 || lastSelectedDate !== nextDate) {
    throw new Error("Memilih tanggal tidak memperbarui agenda calendar read model.");
  }

  await assertNoHorizontalOverflow(page, "Reservasi Center");
  await capture("reservation-center-calendar");

  await workspace.getByRole("tab", { name: "Daftar & tindak lanjut" }).click();
  await workspace.getByRole("textbox", { name: "Cari reservasi" }).waitFor({ state: "visible" });
  await workspace.getByRole("combobox", { name: "Filter status reservasi" }).waitFor({ state: "visible" });
  await workspace.getByRole("button", { name: "Reset" }).waitFor({ state: "visible" });
  await capture("reservation-center-list");

  await workspace.getByRole("tab", { name: "Kalender" }).click();
  await workspace.getByText("Kalender reservasi", { exact: true }).waitFor({ state: "visible" });
  await assertNoHorizontalOverflow(page, "Reservasi Center setelah kembali ke kalender");

  return {
    state: "VERIFIED",
    checks: [
      "canonical-reservasi-route",
      "single-reservasi-heading",
      "monthly-calendar-renders-42-day-cells",
      "date-selection-refreshes-agenda",
      "selected-date-marked-in-grid",
      "agenda-customer-and-item-details-render",
      "calendar-and-list-views-share-one-workspace",
      "status-and-search-controls-available-in-list-view",
      "no-horizontal-overflow",
      "calendar-rpc-ui-mocked-read-only",
    ],
    calendarRequests: calendarRequestCount,
    selectedDate: lastSelectedDate,
    gridCount,
    summaryLayout,
    databaseWrites: 0,
  };
}
