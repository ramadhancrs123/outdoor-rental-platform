export default async function akashaAssistantProviderModelCatalog({ page }) {
  const result = await page.evaluate(async () => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionResult.session?.access_token) throw new Error("AUTHENTICATED_SESSION_REQUIRED");
    const usahaId = window.sessionStorage.getItem("rental-admin.current-usaha-id");
    if (!usahaId) throw new Error("CURRENT_USAHA_CONTEXT_MISSING");

    const providers = ["gemini", "openrouter"];
    const catalogs = {};
    for (const provider of providers) {
      const response = await supabase.functions.invoke("akasha-assistant", {
        body: { action: "models.list", usaha_id: usahaId, provider },
      });
      if (response.error) {
        catalogs[provider] = { error: response.error.message };
        continue;
      }
      const models = response.data?.models ?? [];
      catalogs[provider] = {
        totalModels: models.length,
        toolCallingCandidates: models
          .filter((model) => model.toolCalling === "supported")
          .sort((a, b) => a.recommendationRank - b.recommendationRank)
          .slice(0, 12)
          .map((model) => ({
            id: model.id,
            name: model.name,
            costTier: model.costTier,
            contextLength: model.contextLength,
            inputPerMillion: model.inputPerMillion,
            outputPerMillion: model.outputPerMillion,
            recommendationRank: model.recommendationRank,
            privacyNotice: model.privacyNotice,
          })),
      };
    }

    const settingsResponse = await supabase.functions.invoke("akasha-assistant", {
      body: { action: "settings.get", usaha_id: usahaId },
    });
    if (settingsResponse.error) throw new Error("ASSISTANT_SETTINGS_READ_FAILED: " + settingsResponse.error.message);
    return {
      activeSelection: {
        provider: settingsResponse.data?.settings?.provider,
        model: settingsResponse.data?.settings?.model_id,
      },
      providers: catalogs,
    };
  });
  console.log("AKASHA_ASSISTANT_PROVIDER_MODEL_CATALOG " + JSON.stringify(result));
  return { state: "VERIFIED", ...result };
}
