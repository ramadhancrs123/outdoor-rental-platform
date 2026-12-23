import { supabase } from "@/app/providers/supabase/client";

export type AssistantMode = "assistant" | "consultation" | "agent";
export type AssistantDetailLevel = "auto" | "concise" | "detailed";
export type AssistantProvider = "gemini" | "openrouter";
export type AssistantSettings = { usaha_id: string; provider: AssistantProvider | null; model_id: string | null; updated_at: string | null };
export type AssistantModel = {
  id: string; name: string; description: string | null; contextLength: number | null;
  inputPerMillion: number | null; outputPerMillion: number | null;
  toolCalling: "supported" | "unknown" | "unsupported"; reasoning: "supported" | "unknown";
  costTier: "free" | "paid" | "unknown"; recommended: boolean; recommendationRank: number; privacyNotice: string | null;
};
export type AssistantConversation = {
  conversation_id: string; mode: AssistantMode; title: string; status: string;
  created_at: string; updated_at: string; last_message_at: string | null;
};
export type AssistantMessage = {
  message_id: string; role: "user" | "assistant"; content: string;
  provider: AssistantProvider | null; model_id: string | null; created_at: string;
  detail_level?: AssistantDetailLevel;
  usage?: { input_tokens: number | null; output_tokens: number | null; total_tokens: number | null; latency_ms: number; tool_call_count: number };

};
export type AssistantProviderStatus = { gemini: { configured: boolean }; openrouter: { configured: boolean } };

async function functionErrorMessage(error: unknown): Promise<string> {
  const fallback = error instanceof Error && error.message
    ? error.message
    : "Akasha Assistant tidak dapat dihubungi.";
  const context = (error as { context?: unknown } | null)?.context;

  // Only FunctionsHttpError/FunctionsRelayError carry a Response as context.
  // FunctionsFetchError carries the underlying network error instead, so a
  // blind context.clone() would throw "context.clone is not a function".
  if (typeof Response === "undefined" || !(context instanceof Response)) {
    return fallback;
  }

  let raw = "";
  try {
    raw = await context.clone().text();
  } catch {
    raw = "";
  }
  if (raw) {
    try {
      const body = JSON.parse(raw) as { code?: unknown; message?: unknown };
      const message = typeof body.message === "string" ? body.message : "";
      const code = typeof body.code === "string" ? body.code : "";
      if (message || code) return message || code;
    } catch {
      // Non-JSON error body: keep the safe fallback instead of echoing raw HTML.
    }
  }
  return context.status ? `${fallback} (HTTP ${context.status})` : fallback;
}

async function invoke<T>(usahaId: string, action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke("akasha-assistant", {
    body: { action, usaha_id: usahaId, ...payload },
  });
  if (error) throw new Error(await functionErrorMessage(error));
  if (!data || typeof data !== "object") throw new Error("Respons Akasha Assistant tidak valid.");
  return data as T;
}

export const assistantApi = {
  settings: (usahaId: string) => invoke<{ settings: AssistantSettings; providers: AssistantProviderStatus }>(usahaId, "settings.get"),
  models: (usahaId: string, provider: AssistantProvider) => invoke<{ provider: AssistantProvider; models: AssistantModel[] }>(usahaId, "models.list", { provider }),
  updateSettings: (usahaId: string, provider: AssistantProvider, modelId: string) => invoke<{ settings: AssistantSettings }>(usahaId, "settings.update", { provider, model_id: modelId }),
  conversations: (usahaId: string) => invoke<{ conversations: AssistantConversation[] }>(usahaId, "conversations.list"),
  messages: (usahaId: string, conversationId: string) => invoke<{ messages: AssistantMessage[] }>(usahaId, "conversation.messages", { conversation_id: conversationId }),
  createConversation: (usahaId: string, mode: AssistantMode) => invoke<{ conversation: AssistantConversation }>(usahaId, "conversation.create", { mode }),
  chat: (usahaId: string, mode: AssistantMode, message: string, conversationId: string | null, detailLevel: AssistantDetailLevel = "auto") => invoke<{
    conversation_id: string; request_id: string; answer: string; provider: AssistantProvider; model: string;
    detail_level: AssistantDetailLevel;
    usage: { input_tokens: number | null; output_tokens: number | null; total_tokens: number | null; reported_cost: number | null; cost_currency: string | null; latency_ms: number; tool_call_count: number };
  }>(usahaId, "chat", { mode, message, conversation_id: conversationId, detail_level: detailLevel }),
};
