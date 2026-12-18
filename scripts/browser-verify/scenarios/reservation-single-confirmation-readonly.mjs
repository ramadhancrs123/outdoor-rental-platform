export default async function reservationSingleConfirmationReadonly({ page, capture }) {
  const detail = page.locator('[data-testid="akasha-smart-booking-detail"]');
  await detail.waitFor({ state: "visible", timeout: 25000 });
  await detail.getByText("Reservasi sudah dikonfirmasi", { exact: true }).waitFor({ state: "visible" });
  await detail.getByText("Siap diproses", { exact: true }).first().waitFor({ state: "visible" });

  const obsoleteActions = [
    "Mulai tinjau",
    "Tandai ditinjau",
    "Tinjau kembali",
    "Minta informasi tambahan",
  ];
  for (const obsolete of obsoleteActions) {
    if (await detail.getByRole("button", { name: obsolete, exact: true }).count() > 0) {
      throw new Error("Tombol status lama masih terlihat: " + obsolete);
    }
  }

  const confirmCount = await detail.getByRole("button", { name: "Konfirmasi", exact: true }).count();
  if (confirmCount !== 0) {
    throw new Error("Reservasi yang sudah dikonfirmasi tidak boleh menampilkan tombol Konfirmasi lagi.");
  }

  await capture("reservation-confirmed-detail");
  return {
    state: "VERIFIED",
    checks: [
      "production-reservation-detail-loads",
      "confirmed-reservation-shows-ready-state",
      "no-intermediate-admin-status-actions",
      "confirmation-action-not-duplicated-after-confirmation",
      "read-only-no-database-writes",
    ],
    confirmButtonCount: confirmCount,
    databaseWrites: 0,
  };
}
