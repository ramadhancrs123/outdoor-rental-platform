import { supabase } from "@/app/providers/supabase/client";
import { storeAkashaSmartBookingAccess } from "@/features/akasha-smart-booking/portal-link";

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
export type AssistantActionNotice = {
  type: "smart_booking_created";
  smart_booking_id: string;
  reference_code: string;
  credentials_available_in_detail: boolean;
  expires_at: string | null;
};

export type AssistantMessage = {
  message_id: string; role: "user" | "assistant"; content: string;
  provider: AssistantProvider | null; model_id: string | null; created_at: string;
  detail_level?: AssistantDetailLevel;
  usage?: { input_tokens: number | null; output_tokens: number | null; total_tokens: number | null; latency_ms: number; tool_call_count: number };
  action_notices?: AssistantActionNotice[];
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
  deleteConversation: (usahaId: string, conversationId: string) => invoke<{ deleted: boolean; conversation_id: string }>(usahaId, "conversation.delete", { conversation_id: conversationId }),
  messages: (usahaId: string, conversationId: string) => invoke<{ messages: AssistantMessage[] }>(usahaId, "conversation.messages", { conversation_id: conversationId }),
  createConversation: (usahaId: string, mode: AssistantMode) => invoke<{ conversation: AssistantConversation }>(usahaId, "conversation.create", { mode }),
  chat: async (usahaId: string, mode: AssistantMode, message: string, conversationId: string | null, detailLevel: AssistantDetailLevel = "auto") => {
    const result = await invoke<{
      conversation_id: string; request_id: string; answer: string; provider: AssistantProvider; model: string;
      detail_level: AssistantDetailLevel;
      usage: { input_tokens: number | null; output_tokens: number | null; total_tokens: number | null; reported_cost: number | null; cost_currency: string | null; latency_ms: number; tool_call_count: number };
      admin_action_results?: unknown;
    }>(usahaId, "chat", { mode, message, conversation_id: conversationId, detail_level: detailLevel });

    const actionNotices: AssistantActionNotice[] = [];
    if (Array.isArray(result.admin_action_results)) {
      for (const raw of result.admin_action_results) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const action = raw as Record<string, unknown>;
        if (action.type !== "smart_booking_credentials" ||
          typeof action.smart_booking_id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(action.smart_booking_id) ||
          typeof action.reference_code !== "string" ||
          !/^AK[A-HJ-NP-Z2-9]{6}$/.test(action.reference_code) ||
          typeof action.access_code !== "string" ||
          typeof action.portal_link_token !== "string" ||
          typeof action.expires_at !== "string") continue;

        const credentialsAvailable = storeAkashaSmartBookingAccess(
          action.smart_booking_id,
          action.access_code,
          action.portal_link_token,
          action.expires_at,
        );
        actionNotices.push({
          type: "smart_booking_created",
          smart_booking_id: action.smart_booking_id,
          reference_code: action.reference_code,
          credentials_available_in_detail: credentialsAvailable,
          expires_at: action.expires_at,
        });
      }
    }

    // Do not expose the secret response envelope to components or AssistantMessage.
    // Credentials have already been transferred into the tab-scoped private store.
    return {
      conversation_id: result.conversation_id,
      request_id: result.request_id,
      answer: result.answer,
      provider: result.provider,
      model: result.model,
      detail_level: result.detail_level,
      usage: result.usage,
      action_notices: actionNotices,
    };
  },
};


export type AssistantActionProposal = {
  proposal_id: string;
  conversation_id: string | null;
  request_id: string | null;
  action_key: string;
  target_type: string;
  target_id: string | null;
  title: string;
  summary: string;
  reason: string;
  risk_class: "R2" | "R3" | "R4";
  current_state: Record<string, unknown>;
  proposed_change: Record<string, unknown>;
  source_refs: Array<Record<string, unknown>>;
  expected_updated_at: string | null;
  status: "pending_approval" | "approved" | "rejected" | "expired" | "executing" | "executed" | "failed" | "stale" | "cancelled";
  expires_at: string;
  approved_by_admin_id: string | null;
  approved_at: string | null;
  rejected_by_admin_id: string | null;
  rejected_at: string | null;
  decision_note: string | null;
  created_at: string;
  updated_at: string;
};

async function currentAuthUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.id) throw new Error("Sesi admin tidak valid. Silakan masuk kembali.");
  return data.user.id;
}

export async function listAssistantActionProposals(
  usahaId: string,
  options: { conversationId?: string | null; status?: string; limit?: number } = {},
): Promise<{ proposals: AssistantActionProposal[]; as_of: string | null }> {
  const authUserId = await currentAuthUserId();
  const { data, error } = await supabase.rpc("akasha_assistant_list_action_proposals", {
    p_auth_user_id: authUserId,
    p_usaha_id: usahaId,
    p_conversation_id: options.conversationId ?? null,
    p_status: options.status ?? "pending_approval",
    p_limit: Math.min(50, Math.max(1, options.limit ?? 20)),
  });
  if (error) throw new Error(error.message || "Proposal tindakan tidak dapat dimuat.");
  if (!data || typeof data !== "object") throw new Error("Respons proposal tidak valid.");
  const payload = data as { proposals?: unknown; as_of?: unknown };
  return {
    proposals: Array.isArray(payload.proposals) ? payload.proposals as AssistantActionProposal[] : [],
    as_of: typeof payload.as_of === "string" ? payload.as_of : null,
  };
}

export async function decideAssistantActionProposal(
  usahaId: string,
  proposalId: string,
  decision: "approve" | "reject",
  note?: string,
): Promise<{ proposal_id: string; status: string; risk_class: string; updated_at: string | null }> {
  if (!/^[0-9a-f-]{36}$/i.test(proposalId)) throw new Error("ID proposal tidak valid.");
  const authUserId = await currentAuthUserId();
  const { data, error } = await supabase.rpc("akasha_assistant_decide_action_proposal", {
    p_auth_user_id: authUserId,
    p_usaha_id: usahaId,
    p_proposal_id: proposalId,
    p_decision: decision,
    p_decision_note: note?.trim().slice(0, 500) || null,
  });
  if (error) throw new Error(error.message || "Keputusan proposal gagal disimpan.");
  if (!data || typeof data !== "object") throw new Error("Respons keputusan proposal tidak valid.");
  const result = data as Record<string, unknown>;
  return {
    proposal_id: typeof result.proposal_id === "string" ? result.proposal_id : proposalId,
    status: typeof result.status === "string" ? result.status : "unknown",
    risk_class: typeof result.risk_class === "string" ? result.risk_class : "unknown",
    updated_at: typeof result.updated_at === "string" ? result.updated_at : null,
  };
}
