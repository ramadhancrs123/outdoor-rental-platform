export default async function geminiLiteMultiTurnVerification({ page, capture }) {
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
      let message = response.error.message;
      if (response.error.context instanceof Response) {
        try { message = await response.error.context.clone().text(); } catch {}
      }
      return { ok: false, error: message };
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
    const sw = await invoke("settings.update", { provider: "gemini", model_id: "gemini-3.5-flash-lite" });
    if (!sw.ok) throw new Error("MODEL_SWITCH_FAILED: " + sw.error);
    const set = await invoke("settings.get");
    if (!set.ok || set.data?.settings?.provider !== "gemini" || set.data?.settings?.model_id !== "gemini-3.5-flash-lite") throw new Error("MODEL_SWITCH_NOT_PERSISTED");

    const first = await invoke("chat", { mode: "consultation", detail_level: "concise", message: "Halo, saya ingin menganalisis kesiapan operasional rental untuk akhir pekan ini. Apa saja faktor utama yang perlu saya periksa?", conversation_id: null });
    if (!first.ok) throw new Error("FIRST_TURN_FAILED: " + first.error);
    const firstData = first.data || {};
    const conversationId = firstData.conversation_id;
    if (!conversationId || !String(firstData.answer || "").trim()) throw new Error("FIRST_TURN_INVALID");

    const secondMessage = "Sekarang prediksi ketersediaan khusus Bandana / Slayer untuk AKASHA SMART BOOKING pada 25 Desember 2026 sampai 26 Desember 2026, kebutuhan 1 unit. Sebutkan unit siap sekarang, potensi kembali sesudah toleransi default Usaha, reservasi terkunci, sinyal booking belum dikonversi, dan tegaskan potensi kembali bukan jaminan.";
    const second = await invoke("chat", { mode: "consultation", detail_level: "detailed", message: secondMessage, conversation_id: conversationId });
    if (!second.ok) throw new Error("SECOND_TURN_FAILED: " + second.error);
    const data = second.data || {};
    const answer = String(data.answer || "");
    result = {
      provider: data.provider,
      model: data.model,
      firstTurn: { provider: firstData.provider, model: firstData.model, toolCallCount: Number(firstData.usage?.tool_call_count ?? 0), answerLength: String(firstData.answer || "").length },
      secondTurn: {
        toolCallCount: Number(data.usage?.tool_call_count ?? 0),
        latencyMs: data.usage?.latency_ms ?? null,
        totalTokens: data.usage?.total_tokens ?? null,
        answerPreview: answer.slice(0, 2600),
        mentionsReadyUnits: /siap sekarang|ready/i.test(answer),
        mentionsPotentialReturn: /potensi kembali|kemungkinan kembali|pengembalian/i.test(answer),
        disclaimsGuarantee: /bukan jaminan|tidak dijamin|belum dijamin/i.test(answer),
        mentionsBookingSignal: /booking|permintaan|reservasi/i.test(answer),
      },
    };
    if (!answer.trim() || result.secondTurn.toolCallCount < 1 || !result.secondTurn.mentionsReadyUnits || !result.secondTurn.mentionsPotentialReturn || !result.secondTurn.disclaimsGuarantee || !result.secondTurn.mentionsBookingSignal) {
      throw new Error("MULTITURN_ASSERTION_FAILED: " + JSON.stringify(result));
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    const restore = await invoke("settings.update", { provider: original.provider, model_id: original.model_id });
    if (restore.ok) {
      const verify = await invoke("settings.get");
      restored = Boolean(verify.ok && verify.data?.settings?.provider === original.provider && verify.data?.settings?.model_id === original.model_id);
    }
  }
  if (!restored) throw new Error("ORIGINAL_MODEL_RESTORE_FAILED");
  if (failure) throw new Error(failure + " (original model restored)");
  console.log("AKASHA_ASSISTANT_GEMINI_LITE_MULTITURN_VERIFICATION " + JSON.stringify({ ...result, restored, original: { provider: original.provider, model: original.model_id } }));
  await capture("akasha-assistant-multiturn-restored");
  return { state: "VERIFIED", ...result, restored, original: { provider: original.provider, model: original.model_id } };
}
