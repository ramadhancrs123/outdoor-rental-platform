export default async function focusedGeminiLitePredictor({ page, capture }) {
  const identity = await page.evaluate(async () => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session?.access_token) throw new Error("AUTHENTICATED_SESSION_REQUIRED");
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
  let result = null;
  let failure = null;
  try {
    const switchResult = await invoke("settings.update", { provider: "gemini", model_id: "gemini-3.5-flash-lite" });
    if (!switchResult.ok) throw new Error("MODEL_SWITCH_FAILED: " + switchResult.error);
    const verify = await invoke("settings.get");
    if (!verify.ok || verify.data?.settings?.provider !== "gemini" || verify.data?.settings?.model_id !== "gemini-3.5-flash-lite") throw new Error("MODEL_SWITCH_NOT_PERSISTED");

    const message = "Prediksi khusus barang Bandana / Slayer untuk AKASHA SMART BOOKING pada 25 Desember 2026 sampai 26 Desember 2026, kebutuhan tepat 1 unit. Gunakan pencarian nama barang Bandana / Slayer; tampilkan jumlah unit siap sekarang, kemungkinan pengembalian sebelum awal pickup setelah toleransi default Usaha, kunci reservasi, serta sinyal permintaan Smart Booking belum dikonversi. Nyatakan nilai toleransi default dalam jam, jelaskan secara eksplisit bahwa potensi kembali bukan jaminan dan unit baru tersedia setelah benar-benar kembali serta lolos pemeriksaan. Jangan ubah atau alokasikan stok.";
    const response = await invoke("chat", { mode: "consultation", detail_level: "detailed", message, conversation_id: null });
    if (!response.ok) throw new Error("FOCUSED_PREDICTION_FAILED: " + response.error);
    const data = response.data || {};
    const answer = typeof data.answer === "string" ? data.answer : "";
    result = {
      provider: data.provider,
      model: data.model,
      answer,
      toolCallCount: Number(data.usage?.tool_call_count ?? 0),
      latencyMs: data.usage?.latency_ms ?? null,
      totalTokens: data.usage?.total_tokens ?? null,
      mentionsProduct: /Bandana\s*\/\s*Slayer/i.test(answer),
      mentionsReadyUnits: /siap sekarang|ready/i.test(answer),
      mentionsReturnPotential: /potensi kembali|kemungkinan kembali|pengembalian/i.test(answer),
      disclaimsGuarantee: /bukan jaminan|tidak dijamin|belum dijamin/i.test(answer),
      mentionsTolerance: /10\s*jam/i.test(answer),
      mentionsBookingLocks: /reservasi|kunci/i.test(answer),
      mentionsUnconvertedDemand: /belum dikonversi|sinyal permintaan|demand/i.test(answer),
    };
    if (!answer.trim() || result.toolCallCount < 1 || !result.mentionsProduct || !result.mentionsReadyUnits || !result.mentionsReturnPotential || !result.disclaimsGuarantee || !result.mentionsTolerance || !result.mentionsBookingLocks || !result.mentionsUnconvertedDemand) {
      throw new Error("FOCUSED_PREDICTION_QUALITY_ASSERTION_FAILED: " + JSON.stringify({ ...result, answer: answer.slice(0, 2500) }));
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    const restore = await invoke("settings.update", { provider: original.provider, model_id: original.model_id });
    if (restore.ok) {
      const check = await invoke("settings.get");
      restored = Boolean(check.ok && check.data?.settings?.provider === original.provider && check.data?.settings?.model_id === original.model_id);
    }
  }
  if (!restored) throw new Error("ORIGINAL_MODEL_RESTORE_FAILED");
  if (failure) throw new Error(failure + " (original model restored)");
  console.log("AKASHA_ASSISTANT_FOCUSED_GEMINI_LITE_PREDICTION " + JSON.stringify({ ...result, answer: result.answer.slice(0, 3000), restored, original: { provider: original.provider, model: original.model_id } }));
  await capture("akasha-assistant-focused-prediction-restored");
  return { state: "VERIFIED", result: { ...result, answer: result.answer.slice(0, 3000) }, restored, original: { provider: original.provider, model: original.model_id } };
}
