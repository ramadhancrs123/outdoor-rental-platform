export default async function akashaAssistantProviderGenerationSmoke({ page }) {
  const started = Date.now();
  const result = await page.evaluate(async () => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionResult.session?.access_token) throw new Error("AUTHENTICATED_SESSION_REQUIRED");
    const usahaId = window.sessionStorage.getItem("rental-admin.current-usaha-id");
    if (!usahaId) throw new Error("CURRENT_USAHA_CONTEXT_MISSING");
    const settings = await supabase.functions.invoke("akasha-assistant", {
      body: { action: "settings.get", usaha_id: usahaId },
    });
    if (settings.error) throw new Error("ASSISTANT_SETTINGS_READ_FAILED: " + settings.error.message);
    const message = "Jawab hanya dengan satu kalimat singkat dalam Bahasa Indonesia: koneksi model AI Akasha berhasil.";
    const response = await supabase.functions.invoke("akasha-assistant", {
      body: { action: "chat", usaha_id: usahaId, mode: "assistant", detail_level: "concise", message },
    });
    if (response.error) {
      let details = response.error.message;
      if (response.error.context instanceof Response) {
        try { details = await response.error.context.clone().text(); } catch { /* use generic provider message */ }
      }
      throw new Error("PROVIDER_GENERATION_SMOKE_FAILED: " + details);
    }
    const payload = response.data;
    return {
      configuredProvider: settings.data?.settings?.provider,
      configuredModel: settings.data?.settings?.model_id,
      provider: payload?.provider,
      model: payload?.model,
      answer: typeof payload?.answer === "string" ? payload.answer : "",
      tokens: payload?.usage?.total_tokens ?? null,
      latencyMs: payload?.usage?.latency_ms ?? null,
      toolCallCount: Number(payload?.usage?.tool_call_count ?? 0),
    };
  });
  const elapsedMs = Date.now() - started;
  if (!result.answer || result.toolCallCount !== 0) throw new Error("UNEXPECTED_SMOKE_RESPONSE: " + JSON.stringify(result));
  console.log("AKASHA_ASSISTANT_PROVIDER_GENERATION_SMOKE " + JSON.stringify({ ...result, elapsedMs }));
  return { state: "VERIFIED", ...result, elapsedMs };
}
