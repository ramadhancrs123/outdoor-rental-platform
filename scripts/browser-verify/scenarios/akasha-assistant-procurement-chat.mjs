export default async function akashaAssistantProcurementChat({ page, capture }) {
  const identity = await page.evaluate(async () => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionResult.session?.access_token) throw new Error("AUTHENTICATED_SESSION_REQUIRED");
    const usahaId = window.sessionStorage.getItem("rental-admin.current-usaha-id");
    if (!usahaId) throw new Error("CURRENT_USAHA_CONTEXT_MISSING");
    return { usahaId };
  });

  const message = "Apakah saya perlu membeli atau menambah unit Bandana / Slayer? Evaluasi bukti rental selesai, kapasitas unit, penjualan retail, penerimaan dan harga pemasok, serta Kas Operasional untuk 180 hari terakhir. Bedakan fakta dari asumsi, jelaskan data yang belum tercakup, dan jangan buat atau bayar pembelian.";
  const result = await page.evaluate(async ({ usahaId, message }) => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const response = await supabase.functions.invoke("akasha-assistant", {
      body: { action: "chat", usaha_id: usahaId, mode: "consultation", detail_level: "detailed", message },
    });
    if (response.error) {
      let details = response.error.message;
      if (response.error.context instanceof Response) {
        try { details = await response.error.context.clone().text(); } catch { /* keep generic detail */ }
      }
      throw new Error("LIVE_PROCUREMENT_TOOL_CALL_FAILED: " + details);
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
      mentionsProduct: /Bandana\s*\/\s*Slayer/i.test(answer),
      mentionsPurchaseEvidence: /rental|penjualan|pemasok|stok|kas operasional/i.test(answer),
      acknowledgesLimitations: /belum|tidak termasuk|asumsi|keterbatasan|tidak tersedia/i.test(answer),
    };
  }, { ...identity, message });
  if (!result.answerLength || result.toolCallCount < 1) {
    throw new Error("LIVE_PROCUREMENT_CHAT_DID_NOT_USE_A_DOMAIN_TOOL: " + JSON.stringify(result));
  }
  if (!result.mentionsPurchaseEvidence || !result.acknowledgesLimitations) {
    throw new Error("LIVE_PROCUREMENT_ANSWER_MISSED_EVIDENCE_OR_LIMITATIONS: " + JSON.stringify(result));
  }
  console.log("AKASHA_ASSISTANT_LIVE_PROCUREMENT_CHAT " + JSON.stringify(result));
  await capture("akasha-assistant-live-procurement-answer");
  return { state: "VERIFIED", ...result };
}
