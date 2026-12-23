const conversationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const session = {
  conversation_id: conversationId,
  mode: "assistant",
  title: "Sesi visual Akasha",
  status: "active",
  created_at: "2026-12-23T12:00:00.000Z",
  updated_at: "2026-12-23T12:00:00.000Z",
  last_message_at: "2026-12-23T12:00:00.000Z",
};

const model = {
  id: "gemini-3.5-flash-lite",
  name: "Gemini Flash Lite (Visual Test)",
  description: "Model tiruan untuk verifikasi tampilan.",
  contextLength: 128000,
  inputPerMillion: 0,
  outputPerMillion: 0,
  toolCalling: "supported",
  reasoning: "supported",
  costTier: "free",
  recommended: true,
  recommendationRank: 1,
  privacyNotice: null,
};

const answer = [
  "Ada 4 booking di sistem.",
  "",
  "- **AK4VXLMK** — Ada permintaan perubahan · Pickup 26–27 Desember 2026 · Rp350.000 · 1 barang",
  "- **AK9AQA53** — Diterima · Pickup 16–17 November 2026 · Rp65.000 · 3 barang",
  "- **AKKCYU7B** — Selesai · Pickup 16–17 November 2026 · Rp50.000 · 4 barang",
  "- **AKHN3KKE** — Siap checkout · Pickup 17–18 November 2026 · Rp132.000 · 4 barang",
  "",
  "Tidak ada pickup yang dijadwalkan hari ini.",
].join("\n");

export async function setup({ page }) {
  let activeSession = null;
  const corsHeaders = {
    "Access-Control-Allow-Origin": "http://127.0.0.1:5173",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization,apikey,content-type,x-client-info",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };

  await page.route("**/functions/v1/akasha-assistant", async (route) => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: corsHeaders, body: "" });
      return;
    }

    const body = route.request().postDataJSON();
    const action = body?.action;
    let payload;
    switch (action) {
      case "settings.get":
        payload = {
          settings: {
            usaha_id: body.usaha_id,
            provider: "gemini",
            model_id: model.id,
            updated_at: "2026-12-23T12:00:00.000Z",
          },
          providers: { gemini: { configured: true }, openrouter: { configured: false } },
        };
        break;
      case "models.list":
        payload = { provider: "gemini", models: [model] };
        break;
      case "conversations.list":
        payload = { conversations: activeSession ? [activeSession] : [] };
        break;
      case "conversation.create":
        activeSession = { ...session, mode: body.mode ?? "assistant" };
        payload = { conversation: activeSession };
        break;
      case "chat":
        if (body.conversation_id !== conversationId) throw new Error("Sesi visual tidak sesuai.");
        payload = {
          conversation_id: conversationId,
          request_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          answer,
          provider: "gemini",
          model: model.id,
          detail_level: body.detail_level ?? "auto",
          usage: {
            input_tokens: 120,
            output_tokens: 90,
            total_tokens: 210,
            reported_cost: 0,
            cost_currency: "USD",
            latency_ms: 350,
            tool_call_count: 0,
          },
        };
        break;
      case "conversation.delete":
        if (body.conversation_id !== conversationId) throw new Error("Sesi visual yang diminta untuk dihapus tidak sesuai.");
        activeSession = null;
        payload = { deleted: true, conversation_id: conversationId };
        break;
      default:
        throw new Error("Aksi Akasha Assistant tidak didukung dalam skenario visual: " + String(action));
    }

    await route.fulfill({
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
      body: JSON.stringify(payload),
    });
  });
}

export default async function akashaAssistantChatDeleteAndFormat({ page, capture }) {
  const launcher = page.getByRole("button", { name: "Buka Akasha Assistant" });
  await launcher.waitFor({ state: "visible", timeout: 25000 });
  await launcher.click();

  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: 10000 });
  await dialog.getByText("Apa yang bisa saya bantu?", { exact: true }).waitFor({ state: "visible", timeout: 15000 });
  await dialog.getByRole("combobox", { name: "Tingkat detail jawaban" }).waitFor({ state: "visible" });

  const composer = dialog.getByPlaceholder("Tulis pertanyaan atau instruksi…");
  await composer.fill("Tampilkan ringkasan booking dengan format yang mudah dibaca.");
  await dialog.getByRole("button", { name: "Kirim pesan" }).click();

  await dialog.getByText("AK4VXLMK", { exact: false }).waitFor({ state: "visible", timeout: 12000 });
  await dialog.getByText("AKHN3KKE", { exact: false }).waitFor({ state: "visible", timeout: 5000 });
  const renderedAnswer = dialog.locator("ul li");
  if (await renderedAnswer.count() !== 4) throw new Error("Daftar booking tidak dirender sebagai empat item yang terstruktur.");
  if (await dialog.locator("code").count() !== 0) throw new Error("Kode booking masih ditampilkan sebagai potongan kode inline.");
  const visibleText = await dialog.innerText();
  for (const forbidden of ["change_requested", "ready_for_checkout", "pickup_today", "IDR", "total_tokens", "pembacaan data"]) {
    if (visibleText.includes(forbidden)) throw new Error("Jawaban masih menampilkan metadata teknis: " + forbidden);
  }
  await capture("akasha-assistant-natural-booking-answer");

  if (page.viewportSize()?.width <= 639) {
    await dialog.getByRole("button", { name: "Buka riwayat" }).click();
  }

  const deleteButton = dialog.getByRole("button", { name: "Hapus percakapan Sesi visual Akasha" });
  await deleteButton.waitFor({ state: "visible", timeout: 8000 });
  await deleteButton.click();

  const confirmation = page.getByRole("alertdialog");
  await confirmation.waitFor({ state: "visible", timeout: 5000 });
  await confirmation.getByText("dan seluruh pesannya akan dihapus permanen", { exact: false }).waitFor({ state: "visible" });
  await capture("akasha-assistant-delete-confirmation");
  await confirmation.getByRole("button", { name: "Hapus percakapan", exact: true }).click();

  await confirmation.waitFor({ state: "hidden", timeout: 8000 });
  await dialog.getByText("Belum ada percakapan.", { exact: true }).waitFor({ state: "visible", timeout: 8000 });
  await dialog.getByText("Apa yang bisa saya bantu?", { exact: true }).waitFor({ state: "visible", timeout: 8000 });
  await capture("akasha-assistant-conversation-deleted");

  return {
    state: "VERIFIED",
    conversationCreatedThroughUI: true,
    responseRenderedAsReadableList: true,
    rawStatusAndMetadataHidden: true,
    inlineCodeNotUsedForBusinessReference: true,
    deleteIconVisible: true,
    confirmationDialogVisible: true,
    conversationRemovedFromSidebar: true,
    activeConversationCleared: true,
    backendRequestsMocked: true,
  };
}
