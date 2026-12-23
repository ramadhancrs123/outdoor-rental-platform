export default async function akashaAssistantProviderReadiness({ page }) {
  const readiness = await page.evaluate(async () => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionResult.session?.access_token) throw new Error("AUTHENTICATED_SESSION_REQUIRED");
    const usahaId = window.sessionStorage.getItem("rental-admin.current-usaha-id");
    if (!usahaId) throw new Error("CURRENT_USAHA_CONTEXT_MISSING");
    const { data, error } = await supabase.functions.invoke("akasha-assistant", {
      body: { action: "settings.get", usaha_id: usahaId },
    });
    if (error) throw new Error("ASSISTANT_SETTINGS_READ_FAILED: " + error.message);
    return {
      provider: data?.settings?.provider ?? null,
      model: data?.settings?.model_id ?? null,
      geminiConfigured: Boolean(data?.providers?.gemini?.configured),
      openrouterConfigured: Boolean(data?.providers?.openrouter?.configured),
    };
  });
  console.log("AKASHA_ASSISTANT_PROVIDER_READINESS " + JSON.stringify(readiness));
  return { state: "VERIFIED", ...readiness };
}
