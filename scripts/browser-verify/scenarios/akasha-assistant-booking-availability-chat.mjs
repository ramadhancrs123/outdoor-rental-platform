export default async function akashaAssistantBookingAvailabilityChat({ page, capture }) {
  const identity = await page.evaluate(async () => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionResult.session?.access_token) throw new Error("AUTHENTICATED_SESSION_REQUIRED");
    const usahaId = window.sessionStorage.getItem("rental-admin.current-usaha-id");
    if (!usahaId) throw new Error("CURRENT_USAHA_CONTEXT_MISSING");
    return { usahaId };
  });

  const settings = await page.evaluate(async (usahaId) => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const response = await supabase.functions.invoke("akasha-assistant", {
      body: { action: "settings.get", usaha_id: usahaId },
    });
    if (response.error) throw new Error("ASSISTANT_SETTINGS_READ_FAILED: " + response.error.message);
    const provider = response.data?.settings?.provider;
    const model = response.data?.settings?.model_id;
    if (!provider || !model || !response.data?.providers?.[provider]?.configured) {
      throw new Error("ASSISTANT_PROVIDER_OR_MODEL_NOT_CONFIGURED");
    }
    return { provider, model };
  }, identity.usahaId);

  const modelCatalog = await page.evaluate(async ({ usahaId, provider }) => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const response = await supabase.functions.invoke("akasha-assistant", {
      body: { action: "models.list", usaha_id: usahaId, provider },
    });
    if (response.error) throw new Error("ASSISTANT_MODEL_CATALOG_FAILED: " + response.error.message);
    return { models: response.data?.models ?? [] };
  }, { usahaId: identity.usahaId, provider: settings.provider });

  const selectedModel = modelCatalog.models.find((item) => item.id === settings.model);
  if (!selectedModel || selectedModel.toolCalling !== "supported") {
    throw new Error("SELECTED_MODEL_TOOL_CALLING_NOT_VERIFIED: " + JSON.stringify({ provider: settings.provider, model: settings.model, match: selectedModel ?? null }));
  }

  const message = "Prediksi ketersediaan barang rental untuk Smart Booking pada 25 Desember 2026 sampai 26 Desember 2026. Kebutuhan 1 unit. Fokus pada barang aktif, tampilkan unit siap sekarang, kemungkinan pengembalian yang sudah melewati toleransi usaha sebelum pickup, kunci reservasi yang sudah tercatat, dan sinyal permintaan Smart Booking yang belum dikonversi. Pisahkan potensi kembali dari ketersediaan yang dijamin. Jangan melakukan perubahan data.";
  const chat = await page.evaluate(async ({ usahaId, message }) => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const response = await supabase.functions.invoke("akasha-assistant", {
      body: { action: "chat", usaha_id: usahaId, mode: "consultation", detail_level: "detailed", message },
    });
    if (response.error) {
      let details = response.error.message;
      if (response.error.context instanceof Response) {
        try { details = await response.error.context.clone().text(); } catch { /* preserve the safe fallback */ }
      }
      throw new Error("LIVE_AI_TOOL_CALL_FAILED: " + details);
    }
    const payload = response.data;
    const answer = typeof payload?.answer === "string" ? payload.answer : "";
    return {
      provider: payload?.provider,
      model: payload?.model,
      detailLevel: payload?.detail_level,
      toolCallCount: Number(payload?.usage?.tool_call_count ?? 0),
      totalTokens: payload?.usage?.total_tokens ?? null,
      latencyMs: payload?.usage?.latency_ms ?? null,
      answerLength: answer.length,
      answerPreview: answer.slice(0, 1_500),
      answerMentionsReturn: /kembali|pengembalian|toleransi/i.test(answer),
      answerSeparatesGuarantee: /tidak dijamin|belum dijamin|potensi|perkiraan/i.test(answer),
      answerMentionsBookingSignal: /booking|permintaan/i.test(answer),
    };
  }, { usahaId: identity.usahaId, message });

  if (!chat.answerLength || chat.toolCallCount < 1) {
    throw new Error("LIVE_AI_DID_NOT_USE_REQUIRED_DOMAIN_TOOL: " + JSON.stringify(chat));
  }
  if (!chat.answerMentionsReturn || !chat.answerSeparatesGuarantee) {
    throw new Error("LIVE_AI_ANSWER_MISSED_KEY_AVAILABILITY_CAVEATS: " + JSON.stringify(chat));
  }
  console.log("AKASHA_ASSISTANT_LIVE_TOOL_CALL " + JSON.stringify({ ...chat, modelCapability: selectedModel.toolCalling }));
  await capture("akasha-assistant-live-availability-answer");
  return { state: "VERIFIED", ...chat, modelCapability: selectedModel.toolCalling };
}
