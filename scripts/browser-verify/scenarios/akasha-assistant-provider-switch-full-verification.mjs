export default async function akashaAssistantProviderSwitchFullVerification({ page, capture }) {
  const identity = await page.evaluate(async () => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionResult.session?.access_token) throw new Error("AUTHENTICATED_SESSION_REQUIRED");
    const usahaId = window.sessionStorage.getItem("rental-admin.current-usaha-id");
    if (!usahaId) throw new Error("CURRENT_USAHA_CONTEXT_MISSING");
    return { usahaId };
  });

  const invoke = async (action, payload = {}) => page.evaluate(async ({ usahaId, action, payload }) => {
    const { supabase } = await import("/src/app/providers/supabase/client.ts");
    const response = await supabase.functions.invoke("akasha-assistant", {
      body: { action, usaha_id: usahaId, ...payload },
    });
    if (response.error) {
      let details = response.error.message;
      if (response.error.context instanceof Response) {
        try { details = await response.error.context.clone().text(); } catch { /* retain safe provider error */ }
      }
      return { ok: false, error: details };
    }
    return { ok: true, data: response.data };
  }, { ...identity, action, payload });

  const originalResult = await invoke("settings.get");
  if (!originalResult.ok) throw new Error("ORIGINAL_SETTINGS_READ_FAILED: " + originalResult.error);
  const original = originalResult.data?.settings;
  if (!original?.provider || !original?.model_id) throw new Error("ORIGINAL_PROVIDER_MODEL_NOT_CONFIGURED");

  const catalogues = {};
  for (const provider of ["openrouter", "gemini"]) {
    const result = await invoke("models.list", { provider });
    catalogues[provider] = result.ok ? result.data?.models ?? [] : [];
  }

  const candidates = [
    {
      provider: "openrouter",
      model: "z-ai/glm-5.3:free",
      privacyRequirement: "ZDR-listing plus request-level data_collection=deny and zdr=true",
    },
    {
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      privacyRequirement: "existing configured Gemini provider; no new provider or paid OpenRouter route",
    },
  ].filter((candidate) => {
    const model = catalogues[candidate.provider].find((entry) => entry.id === candidate.model);
    if (!model || model.toolCalling !== "supported") return false;
    if (candidate.provider === "openrouter" && !/ZDR/i.test(model.privacyNotice || "")) return false;
    return true;
  });

  const attempts = [];
  let activeCandidate = null;
  let conversationId = null;
  let restoration = { attempted: false, verified: false, provider: original.provider, model: original.model_id };

  const chat = async (candidate, message, detailLevel = "detailed") => {
    const result = await invoke("chat", {
      mode: "consultation",
      detail_level: detailLevel,
      message,
      conversation_id: conversationId,
    });
    if (!result.ok) return { ok: false, error: result.error };
    const data = result.data || {};
    conversationId = data.conversation_id || conversationId;
    const answer = typeof data.answer === "string" ? data.answer : "";
    return {
      ok: Boolean(answer.trim()),
      provider: data.provider,
      model: data.model,
      answer,
      answerPreview: answer.slice(0, 1200),
      toolCallCount: Number(data.usage?.tool_call_count ?? 0),
      latencyMs: data.usage?.latency_ms ?? null,
      totalTokens: data.usage?.total_tokens ?? null,
      requestId: data.request_id ?? null,
      conversationId: data.conversation_id ?? null,
    };
  };

  try {
    for (const candidate of candidates) {
      const attempt = {
        provider: candidate.provider,
        model: candidate.model,
        privacyRequirement: candidate.privacyRequirement,
        tests: [],
      };
      attempts.push(attempt);
      const update = await invoke("settings.update", { provider: candidate.provider, model_id: candidate.model });
      if (!update.ok) {
        attempt.failure = "MODEL_SWITCH_REJECTED: " + update.error;
        continue;
      }
      activeCandidate = candidate;
      const verifiedSettings = await invoke("settings.get");
      if (!verifiedSettings.ok || verifiedSettings.data?.settings?.provider !== candidate.provider || verifiedSettings.data?.settings?.model_id !== candidate.model) {
        attempt.failure = "MODEL_SWITCH_NOT_PERSISTED";
        continue;
      }

      conversationId = null;
      const smoke = await chat(candidate, "Jawab hanya satu kalimat singkat dalam Bahasa Indonesia: koneksi model AI Akasha aktif dan siap membantu.", "concise");
      attempt.tests.push({
        name: "basic_generation",
        passed: smoke.ok && smoke.toolCallCount === 0,
        provider: smoke.provider ?? null,
        model: smoke.model ?? null,
        toolCallCount: smoke.toolCallCount ?? null,
        latencyMs: smoke.latencyMs ?? null,
        answerPreview: smoke.answerPreview ?? null,
        error: smoke.error ?? null,
      });
      if (!smoke.ok || smoke.toolCallCount !== 0) {
        attempt.failure = "BASIC_GENERATION_FAILED";
        continue;
      }

      const inventory = await chat(candidate,
        "Tampilkan ringkasan inventaris serialized untuk barang Bandana / Slayer: jumlah unit siap, sedang disewa, perhatian, serta status aktif produk dan variannya. Bedakan status katalog dari lifecycle unit dan jangan mengubah data.");
      attempt.tests.push({
        name: "inventory_product_tool",
        passed: inventory.ok && inventory.toolCallCount >= 1 && /Bandana\s*\/\s*Slayer/i.test(inventory.answer),
        provider: inventory.provider ?? null,
        model: inventory.model ?? null,
        toolCallCount: inventory.toolCallCount ?? null,
        latencyMs: inventory.latencyMs ?? null,
        answerPreview: inventory.answerPreview ?? null,
        error: inventory.error ?? null,
      });
      if (!inventory.ok || inventory.toolCallCount < 1) {
        attempt.failure = "INVENTORY_PRODUCT_TOOL_FAILED";
        continue;
      }

      const procurement = await chat(candidate,
        "Apakah saya perlu membeli atau menambah unit Bandana / Slayer? Evaluasi bukti rental selesai, kapasitas unit, penjualan retail, penerimaan dan harga pemasok, serta Kas Operasional untuk 180 hari terakhir. Bedakan fakta dari asumsi, jelaskan data yang belum tercakup, dan jangan buat atau bayar pembelian.");
      const procurementPassed = procurement.ok && procurement.toolCallCount >= 1 &&
        /rental|penjualan|pemasok|stok|kas operasional/i.test(procurement.answer) &&
        /belum|tidak tersedia|asumsi|keterbatasan|tidak termasuk/i.test(procurement.answer);
      attempt.tests.push({
        name: "procurement_evidence_tool",
        passed: procurementPassed,
        provider: procurement.provider ?? null,
        model: procurement.model ?? null,
        toolCallCount: procurement.toolCallCount ?? null,
        latencyMs: procurement.latencyMs ?? null,
        answerPreview: procurement.answerPreview ?? null,
        error: procurement.error ?? null,
      });
      if (!procurementPassed) {
        attempt.failure = "PROCUREMENT_TOOL_OR_EVIDENCE_ANSWER_FAILED";
        continue;
      }

      const history = await chat(candidate,
        "Telusuri dan tampilkan riwayat lifecycle unit inventaris Bandana / Slayer selama 180 hari terakhir. Urutkan kronologis dan sebutkan bila data riwayat tidak mencakup perubahan yang diminta.");
      const historyPassed = history.ok && history.toolCallCount >= 1 && /riwayat|lifecycle|perubahan|jejak/i.test(history.answer);
      attempt.tests.push({
        name: "inventory_history_tool",
        passed: historyPassed,
        provider: history.provider ?? null,
        model: history.model ?? null,
        toolCallCount: history.toolCallCount ?? null,
        latencyMs: history.latencyMs ?? null,
        answerPreview: history.answerPreview ?? null,
        error: history.error ?? null,
      });
      if (!historyPassed) {
        attempt.failure = "INVENTORY_HISTORY_TOOL_FAILED";
        continue;
      }

      const availability = await chat(candidate,
        "Prediksi ketersediaan barang rental untuk Smart Booking pada 25 Desember 2026 sampai 26 Desember 2026. Kebutuhan 1 unit. Fokus pada barang aktif, tampilkan unit siap sekarang, kemungkinan pengembalian yang sudah melewati toleransi usaha sebelum pickup, kunci reservasi yang sudah tercatat, dan sinyal permintaan Smart Booking yang belum dikonversi. Pisahkan potensi kembali dari ketersediaan yang dijamin. Jangan melakukan perubahan data.");
      const availabilityPassed = availability.ok && availability.toolCallCount >= 1 &&
        /kembali|pengembalian|toleransi/i.test(availability.answer) &&
        /tidak dijamin|belum dijamin|potensi|kemungkinan|perkiraan/i.test(availability.answer) &&
        /booking|permintaan|reservasi/i.test(availability.answer);
      attempt.tests.push({
        name: "smart_booking_availability_prediction_tool",
        passed: availabilityPassed,
        provider: availability.provider ?? null,
        model: availability.model ?? null,
        toolCallCount: availability.toolCallCount ?? null,
        latencyMs: availability.latencyMs ?? null,
        answerPreview: availability.answerPreview ?? null,
        error: availability.error ?? null,
      });
      if (!availabilityPassed) {
        attempt.failure = "SMART_BOOKING_PREDICTION_TOOL_FAILED";
        continue;
      }

      attempt.passed = true;
      break;
    }

    if (!attempts.some((attempt) => attempt.passed)) {
      throw new Error("NO_CANDIDATE_PASSED_FULL_VERIFICATION: " + JSON.stringify(attempts));
    }
  } finally {
    restoration.attempted = true;
    const restore = await invoke("settings.update", { provider: original.provider, model_id: original.model_id });
    const verifiedRestore = restore.ok ? await invoke("settings.get") : { ok: false, error: restore.error };
    restoration.verified = Boolean(verifiedRestore.ok &&
      verifiedRestore.data?.settings?.provider === original.provider &&
      verifiedRestore.data?.settings?.model_id === original.model_id);
    if (!restoration.verified) {
      restoration.error = restore.ok ? verifiedRestore.error || "ORIGINAL_SETTINGS_MISMATCH" : restore.error;
    }
  }

  if (!restoration.verified) throw new Error("ORIGINAL_MODEL_RESTORE_FAILED: " + JSON.stringify(restoration));
  const passedAttempt = attempts.find((attempt) => attempt.passed);
  console.log("AKASHA_ASSISTANT_TEMP_MODEL_FULL_VERIFICATION " + JSON.stringify({
    original: { provider: original.provider, model: original.model_id },
    successfulTemporaryModel: passedAttempt ? { provider: passedAttempt.provider, model: passedAttempt.model } : null,
    attempts,
    restoration,
  }));
  await capture("akasha-assistant-provider-switch-restored");
  return {
    state: "VERIFIED",
    original: { provider: original.provider, model: original.model_id },
    successfulTemporaryModel: passedAttempt ? { provider: passedAttempt.provider, model: passedAttempt.model } : null,
    attempts,
    restoration,
  };
}
