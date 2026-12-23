export default async function isolatedGeminiLitePredictor({ page, capture }) {
  const identity = await page.evaluate(async () => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const { data: sessionResult, error } = await supabase.auth.getSession();
    if (error || !sessionResult.session?.access_token) throw new Error("AUTHENTICATED_SESSION_REQUIRED");
    const usahaId = sessionStorage.getItem("rental-admin.current-usaha-id");
    if (!usahaId) throw new Error("CURRENT_USAHA_CONTEXT_MISSING");
    return { usahaId };
  });
  const invoke = (action, payload = {}) => page.evaluate(async ({ usahaId, action, payload }) => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const response = await supabase.functions.invoke("akasha-assistant", { body: { action, usaha_id: usahaId, ...payload } });
    if (response.error) {
      let errorText = response.error.message;
      if (response.error.context instanceof Response) {
        try { errorText = await response.error.context.clone().text(); } catch {}
      }
      return { ok: false, error: errorText };
    }
    return { ok: true, data: response.data };
  }, { ...identity, action, payload });

  const before = await invoke("settings.get");
  if (!before.ok) throw new Error("SETTINGS_READ_FAILED: " + before.error);
  const original = before.data?.settings;
  if (!original?.provider || !original?.model_id) throw new Error("ORIGINAL_SETTINGS_MISSING");
  let restored = false;
  let result;
  let restoreError = null;
  try {
    const switchResult = await invoke("settings.update", { provider: "gemini", model_id: "gemini-3.5-flash-lite" });
    if (!switchResult.ok) throw new Error("MODEL_SWITCH_FAILED: " + switchResult.error);
    const verification = await invoke("settings.get");
    if (!verification.ok || verification.data?.settings?.provider !== "gemini" || verification.data?.settings?.model_id !== "gemini-3.5-flash-lite") {
      throw new Error("MODEL_SWITCH_NOT_PERSISTED");
    }
    const message = "Prediksi ketersediaan barang rental untuk Smart Booking pada 25 Desember 2026 sampai 26 Desember 2026. Kebutuhan 1 unit. Fokus pada barang aktif, tampilkan unit siap sekarang, kemungkinan pengembalian yang sudah melewati toleransi usaha sebelum pickup, kunci reservasi yang sudah tercatat, dan sinyal permintaan Smart Booking yang belum dikonversi. Pisahkan potensi kembali dari ketersediaan yang dijamin. Jangan melakukan perubahan data.";
    const response = await invoke("chat", { mode: "consultation", detail_level: "detailed", message, conversation_id: null });
    if (!response.ok) throw new Error("ISOLATED_PREDICTION_FAILED: " + response.error);
    const data = response.data || {};
    const answer = typeof data.answer === "string" ? data.answer : "";
    result = {
      provider: data.provider,
      model: data.model,
      answerPreview: answer.slice(0, 1800),
      answerLength: answer.length,
      toolCallCount: Number(data.usage?.tool_call_count ?? 0),
      latencyMs: data.usage?.latency_ms ?? null,
      totalTokens: data.usage?.total_tokens ?? null,
      separatesPotentialReturns: /kembali|pengembalian|toleransi/i.test(answer) && /potensi|kemungkinan|perkiraan/i.test(answer),
      disclaimsGuarantee: /tidak dijamin|belum dijamin/i.test(answer),
      mentionsBookingDemand: /booking|permintaan|reservasi/i.test(answer),
    };
    if (!result.answerLength || result.toolCallCount < 1 || !result.separatesPotentialReturns || !result.mentionsBookingDemand) {
      throw new Error("ISOLATED_PREDICTION_ASSERTION_FAILED: " + JSON.stringify(result));
    }
  } finally {
    const restore = await invoke("settings.update", { provider: original.provider, model_id: original.model_id });
    if (!restore.ok) restoreError = restore.error;
    else {
      const check = await invoke("settings.get");
      restored = Boolean(check.ok && check.data?.settings?.provider === original.provider && check.data?.settings?.model_id === original.model_id);
      if (!restored) restoreError = check.error || "ORIGINAL_SETTINGS_MISMATCH";
    }
  }
  if (!restored) throw new Error("ORIGINAL_MODEL_RESTORE_FAILED: " + (restoreError || "unknown"));
  console.log("AKASHA_ASSISTANT_ISOLATED_GEMINI_LITE_PREDICTION " + JSON.stringify({ result, restored, original: { provider: original.provider, model: original.model_id } }));
  await capture("akasha-assistant-isolated-prediction-restored");
  return { state: "VERIFIED", result, restored, original: { provider: original.provider, model: original.model_id } };
}
