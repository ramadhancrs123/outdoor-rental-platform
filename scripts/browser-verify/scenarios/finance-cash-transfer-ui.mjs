export default async function financeCashTransferUi({ page, baseURL, capture }) {
  await page.goto(baseURL + "/keuangan/akun", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.getByRole("heading", { name: "Akun Uang" }).first().waitFor({ state: "visible", timeout: 15000 });
  await page.getByRole("heading", { name: "Kas Operasional" }).waitFor({ state: "visible", timeout: 15000 });

  const reserveButton = page.getByRole("button", { name: "Atur saldo minimum" });
  const transferButton = page.getByRole("button", { name: "Transfer", exact: true });
  await reserveButton.waitFor({ state: "visible", timeout: 10000 });
  await transferButton.waitFor({ state: "visible", timeout: 10000 });

  let currentReserve = null;
  const reserveDialog = async () => {
    await reserveButton.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading", { name: "Saldo Minimum Operasional" }).waitFor({ state: "visible", timeout: 5000 });
    const reserveInput = dialog.locator("#operational-reserve-amount");
    const reserveValue = await reserveInput.inputValue();
    currentReserve = Number(reserveValue);
    if (!Number.isFinite(currentReserve) || currentReserve < 0) {
      throw new Error("Saldo minimum aktif tidak valid: " + reserveValue);
    }
    await reserveInput.fill(String(reserveValue));
    const saveReserveButton = dialog.getByRole("button", { name: "Simpan saldo minimum" });
    if (await saveReserveButton.isDisabled()) {
      throw new Error("Admin tidak dapat menyimpan saldo minimum dari dialog Akun Uang.");
    }
    await capture("finance-operational-reserve-config");
    await dialog.getByRole("button", { name: "Batal" }).click();
  };

  await reserveDialog();
  const operationalBalanceInfo = page.getByRole("button", { name: "Informasi saldo akun operasional" });
  await operationalBalanceInfo.click();
  await page.getByText(/Saldo dihitung dari saldo awal dan seluruh pergerakan keuangan/).waitFor({ state: "visible", timeout: 5000 });
  await operationalBalanceInfo.click();
  const ownerBalanceInfo = page.getByRole("button", { name: "Informasi saldo pemilik" });
  await ownerBalanceInfo.click();
  await page.getByText(/uang aktual pada akun khusus Investor atau Pengelola/).waitFor({ state: "visible", timeout: 5000 });
  await ownerBalanceInfo.click();
  const reserveInfo = page.getByRole("button", { name: "Informasi kas operasional" });
  await reserveInfo.click();
  const reserveInfoContent = page.getByText(/Saldo seluruh akun usaha untuk kebutuhan bisnis/);
  await reserveInfoContent.waitFor({ state: "visible", timeout: 5000 });
  await reserveInfo.click();
  const reserveSummary = await page.locator("body").innerText();
  const normalizedSummary = reserveSummary.replaceAll(" ", "");
  if (!normalizedSummary.includes("Saldo minimum") || !normalizedSummary.includes("Dapat ditransfer")) {
    throw new Error("Ringkasan saldo dan batas transfer tidak terlihat dengan benar. BODY=" + reserveSummary.slice(0, 2500));
  }
  if (await transferButton.isDisabled()) {
    throw new Error("Tombol transfer tidak aktif meskipun harus tersedia sesuai saldo aktual dan kebijakan minimum.");
  }
  await transferButton.click();
  const transferDialog = page.getByRole("dialog");
  await transferDialog.getByRole("heading", { name: "TRANSFER" }).waitFor({ state: "visible", timeout: 5000 });
  await transferDialog.locator("#cash-transfer-source").waitFor({ state: "visible", timeout: 5000 });
  const targetSelect = transferDialog.locator("#cash-transfer-target");
  await targetSelect.waitFor({ state: "visible", timeout: 5000 });
  if (await targetSelect.locator("option").count() < 2 || !(await targetSelect.inputValue())) {
    throw new Error("Akun tujuan belum tersedia sebagai dropdown dengan pilihan aktif.");
  }
  const amountInput = transferDialog.locator("#cash-transfer-amount");
  await amountInput.waitFor({ state: "visible", timeout: 5000 });
  await transferDialog.locator("#cash-transfer-note").waitFor({ state: "visible", timeout: 5000 });
  const maxTransferAmount = Number(await amountInput.getAttribute("max"));
  if (!Number.isFinite(maxTransferAmount) || maxTransferAmount <= 0) {
    throw new Error("Batas transfer maksimum tidak tersedia pada input nominal.");
  }
  await amountInput.fill(String(maxTransferAmount + 1));
  const overLimitWarning = transferDialog.getByRole("alert").filter({ hasText: "Nominal melebihi batas transfer yang tersedia" });
  await overLimitWarning.waitFor({ state: "visible", timeout: 5000 });
  const confirmTransferButton = transferDialog.getByRole("button", { name: "Konfirmasi Transfer" });
  if (!(await confirmTransferButton.isDisabled())) {
    throw new Error("Konfirmasi transfer masih aktif ketika nominal melebihi batas.");
  }
  const transferInfo = transferDialog.getByRole("button", { name: "Informasi transfer" });
  await transferInfo.click();
  await transferDialog.getByText(/tidak mengubah hak alokasi hasil periode/).waitFor({ state: "visible", timeout: 5000 });
  await transferInfo.click();
  await capture("finance-manager-transfer-dialog-over-limit");
  await transferDialog.getByRole("button", { name: "Tutup" }).click();

  await page.goto(baseURL + "/keuangan", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.getByRole("heading", { name: "Keuangan" }).first().waitFor({ state: "visible", timeout: 10000 });
  const netInfo = page.getByRole("button", { name: "Informasi selisih usaha" });
  await netInfo.click();
  await page.getByText(/bukan laba bersih/).waitFor({ state: "visible", timeout: 5000 });
  await netInfo.click();
  const sourcesInfo = page.getByRole("button", { name: "Informasi rincian sumber transaksi" });
  await sourcesInfo.click();
  await page.getByText(/Transfer internal dan penarikan pribadi tidak dihitung/).waitFor({ state: "visible", timeout: 5000 });
  await sourcesInfo.click();
  const accountDetails = page.locator("details").filter({ hasText: "Kelola akun kas, bank, dan dompet." }).first();
  await accountDetails.locator("summary").click();
  await accountDetails.getByRole("button", { name: "Tambah akun" }).click();
  const accountFunctionInfo = page.getByRole("button", { name: "Informasi fungsi akun uang" });
  await accountFunctionInfo.click();
  await page.getByText(/Akun baru dari form ini dibuat sebagai akun usaha\/operasional/).waitFor({ state: "visible", timeout: 5000 });
  await accountFunctionInfo.click();
  const investorConfigDetails = page.locator("details").filter({ hasText: "Pengaturan & Rekonsiliasi" }).first();
  await investorConfigDetails.locator("summary").click();
  const investorConfigInfo = page.getByRole("button", { name: "Informasi konfigurasi investor" });
  await investorConfigInfo.click();
  await page.getByText(/persentase pembagian hasil, saldo cadangan, rentang periode/).waitFor({ state: "visible", timeout: 5000 });
  await investorConfigInfo.click();

  await page.goto(baseURL + "/keuangan/akun", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.getByRole("heading", { name: "Akun Uang" }).first().waitFor({ state: "visible", timeout: 10000 });
  const managerLink = page.locator('a[href*="/keuangan/akun/"]').filter({ hasText: "Kas Pengelola" }).first();
  if (!(await managerLink.count())) throw new Error("Tautan detail akun Kas Pengelola tidak ditemukan pada daftar akun.");
  const managerHref = await managerLink.getAttribute("href");
  if (!managerHref || !managerHref.includes("/keuangan/akun/")) {
    throw new Error("Kartu Kas Pengelola tidak membuka detail akun.");
  }

  const metrics = await page.evaluate(() => ({
    viewportWidth: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
  }));
  if (metrics.documentWidth > metrics.viewportWidth + 2) {
    throw new Error("Horizontal overflow: " + JSON.stringify(metrics));
  }

  await capture("finance-cash-transfer-ui");
  await managerLink.click();
  await page.waitForURL((url) => url.pathname.startsWith("/keuangan/akun/") && url.pathname.split("/").length === 4, { timeout: 10000 });
  await page.waitForFunction(() => window.scrollY <= 2, { timeout: 5000 });
  await page.getByText("Kas Pribadi Pengelola", { exact: true }).first().waitFor({ state: "visible", timeout: 10000 });
  await page.getByText("Mutasi Akun", { exact: true }).first().waitFor({ state: "visible", timeout: 10000 });
  const managerDetail = await page.locator("body").innerText();
  if (managerDetail.includes("Detail akun belum dapat dibaca")) {
    throw new Error("Detail akun Pengelola gagal dimuat.");
  }
  const detailMetrics = await page.evaluate(() => ({
    viewportWidth: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
  }));
  if (detailMetrics.documentWidth > detailMetrics.viewportWidth + 2) {
    throw new Error("Horizontal overflow pada detail Kas Pengelola: " + JSON.stringify(detailMetrics));
  }
  await capture("finance-manager-account-ledger");

  return {
    state: "VERIFIED",
    reserveConfigVisible: true,
    currentReserve,
    transferTargetDropdown: true,
    overLimitWarningAndDisabledConfirmation: true,
    transferGuardedByReserve: true,
    homeInfoPopovers: true,
    accountBalanceInfoPopovers: true,
    accountFunctionInfoPopovers: true,
    managerAccountVisible: true,
    managerAccountDetailVisible: true,
    managerLedgerVisible: true,
    overflow: false,
  };
}
