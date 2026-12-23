export const MAX_USER_MESSAGE_LENGTH = 8_000;
export const MAX_ASSISTANT_MESSAGE_LENGTH = 20_000;
export const MAX_MODEL_ID_LENGTH = 180;

export type ProviderId = "gemini" | "openrouter";
export type ConversationMode = "assistant" | "consultation" | "agent";

export interface NormalizedModel {
  id: string;
  name: string;
  description: string | null;
  contextLength: number | null;
  inputPerMillion: number | null;
  outputPerMillion: number | null;
  toolCalling: "supported" | "unknown" | "unsupported";
  reasoning: "supported" | "unknown";
  costTier: "free" | "paid" | "unknown";
  recommended: boolean;
  recommendationRank: number;
  privacyNotice: string | null;
}

export interface NormalizedToolCall {
  id: string | null;
  name: string;
  arguments: Record<string, unknown>;
}

export interface NormalizedUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  reportedCost: number | null;
  costCurrency: "USD" | null;
  providerRequestId: string | null;
  effectiveModel: string | null;
}

export interface NormalizedCompletion {
  text: string;
  usage: NormalizedUsage;
  toolCalls: NormalizedToolCall[];
  geminiTurn: Record<string, unknown> | null;
  openRouterReasoningDetails: unknown[] | null;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function isProviderId(value: unknown): value is ProviderId {
  return value === "gemini" || value === "openrouter";
}

export function isConversationMode(value: unknown): value is ConversationMode {
  return value === "assistant" || value === "consultation" || value === "agent";
}

export function isSafeModelId(provider: ProviderId, value: unknown): value is string {
  if (typeof value !== "string" || value.length < 1 || value.length > MAX_MODEL_ID_LENGTH) return false;
  if (provider === "gemini") return /^[a-zA-Z0-9._-]+$/.test(value);
  return /^[a-zA-Z0-9._:/-]+$/.test(value);
}

export function normalizeUserMessage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (!normalized || normalized.length > MAX_USER_MESSAGE_LENGTH || normalized.includes("\u0000")) {
    return null;
  }
  return normalized;
}

function nonNegativeInteger(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function nonNegativeNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function makeUsage(
  inputTokens: unknown,
  outputTokens: unknown,
  totalTokens: unknown,
  reportedCost: unknown,
  providerRequestId: unknown,
  effectiveModel: unknown,
): NormalizedUsage {
  const normalizedCost = nonNegativeNumber(reportedCost);
  return {
    inputTokens: nonNegativeInteger(inputTokens),
    outputTokens: nonNegativeInteger(outputTokens),
    totalTokens: nonNegativeInteger(totalTokens),
    reportedCost: normalizedCost,
    costCurrency: normalizedCost === null ? null : "USD",
    providerRequestId: typeof providerRequestId === "string" ? providerRequestId.slice(0, 180) : null,
    effectiveModel: typeof effectiveModel === "string" ? effectiveModel.slice(0, MAX_MODEL_ID_LENGTH) : null,
  };
}

function normalizeToolArguments(value: unknown): Record<string, unknown> | null {
  if (isObject(value)) return value;
  if (typeof value !== "string" || value.length > 8_000) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function normalizeGeminiCompletion(payload: unknown): NormalizedCompletion {
  if (!isObject(payload)) throw new Error("PROVIDER_INVALID_RESPONSE");
  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  const first = candidates[0];
  if (!isObject(first)) throw new Error("PROVIDER_EMPTY_RESPONSE");
  if (!isObject(first.content) || !Array.isArray(first.content.parts)) {
    const reason = typeof first.finishReason === "string" ? first.finishReason.toUpperCase() : "";
    throw new Error(reason === "SAFETY" || reason === "BLOCKLIST" ? "PROVIDER_CONTENT_BLOCKED" : "PROVIDER_EMPTY_RESPONSE");
  }

  const parts = first.content.parts.filter(isObject);
  const result = parts
    .map((part) => typeof part.text === "string" ? part.text : "")
    .join("")
    .trim();
  const toolCalls: NormalizedToolCall[] = [];

  for (const part of parts) {
    if (!isObject(part.functionCall)) continue;
    const name = part.functionCall.name;
    const args = normalizeToolArguments(part.functionCall.args ?? {});
    if (typeof name !== "string" || !args) {
      throw new Error("PROVIDER_TOOL_ARGUMENTS_INVALID");
    }
    toolCalls.push({
      id: typeof part.functionCall.id === "string" ? part.functionCall.id.slice(0, 180) : null,
      name,
      arguments: args,
    });
  }

  if (!result && toolCalls.length === 0) throw new Error("PROVIDER_EMPTY_RESPONSE");

  const meta = isObject(payload.usageMetadata) ? payload.usageMetadata : {};
  return {
    text: result.slice(0, MAX_ASSISTANT_MESSAGE_LENGTH),
    usage: makeUsage(
      meta.promptTokenCount,
      meta.candidatesTokenCount,
      meta.totalTokenCount,
      null,
      null,
      null,
    ),
    toolCalls,
    geminiTurn: first.content,
    openRouterReasoningDetails: null,
  };
}

export function normalizeOpenRouterCompletion(payload: unknown): NormalizedCompletion {
  if (!isObject(payload)) throw new Error("PROVIDER_INVALID_RESPONSE");
  const choices = Array.isArray(payload.choices) ? payload.choices : [];
  const first = choices[0];
  if (!isObject(first) || !isObject(first.message)) throw new Error("PROVIDER_EMPTY_RESPONSE");

  const rawContent = first.message.content;
  const result = typeof rawContent === "string"
    ? rawContent.trim()
    : Array.isArray(rawContent)
      ? rawContent.filter(isObject).map((part) => typeof part.text === "string" ? part.text : "").join("").trim()
      : "";
  const toolCalls: NormalizedToolCall[] = [];

  if (Array.isArray(first.message.tool_calls)) {
    first.message.tool_calls.forEach((rawCall, index) => {
      if (!isObject(rawCall) || !isObject(rawCall.function)) {
        throw new Error("PROVIDER_TOOL_ARGUMENTS_INVALID");
      }
      const name = rawCall.function.name;
      const args = normalizeToolArguments(rawCall.function.arguments ?? "{}");
      if (typeof name !== "string" || !args) {
        throw new Error("PROVIDER_TOOL_ARGUMENTS_INVALID");
      }
      toolCalls.push({
        id: typeof rawCall.id === "string" && rawCall.id.length > 0
          ? rawCall.id
          : "openrouter-tool-" + index,
        name,
        arguments: args,
      });
    });
  }

  if (!result && toolCalls.length === 0) {
    if (typeof first.message.refusal === "string" && first.message.refusal) {
      throw new Error("PROVIDER_CONTENT_BLOCKED");
    }
    throw new Error("PROVIDER_EMPTY_RESPONSE");
  }

  const meta = isObject(payload.usage) ? payload.usage : {};
  return {
    text: result.slice(0, MAX_ASSISTANT_MESSAGE_LENGTH),
    usage: makeUsage(
      meta.prompt_tokens,
      meta.completion_tokens,
      meta.total_tokens,
      meta.cost ?? meta.cost_usd,
      payload.id,
      payload.model,
    ),
    toolCalls,
    geminiTurn: null,
    // Reasoning-capable OpenRouter models may require this exact opaque state on tool round-trips.
    openRouterReasoningDetails: Array.isArray(first.message.reasoning_details)
      ? first.message.reasoning_details
      : null,
  };
}

const GEMINI_TOOL_CALLING_MODELS = new Set([
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
]);

const OPENROUTER_RECOMMENDATIONS = new Map<string, number>([
  ["nvidia/nemotron-3.5-super-vl:free", 0],
  ["z-ai/glm-5.3:free", 1],
  ["nvidia/nemotron-3.5-super-vl", 2],
  ["nvidia/nemotron-3-ultra-550b-a55b:free", 3],
  ["nvidia/nemotron-3.5-lightning:free", 4],
  ["nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", 5],
]);

export function normalizeGeminiModel(raw: unknown): NormalizedModel | null {
  if (!isObject(raw) || typeof raw.name !== "string") return null;
  const methods = Array.isArray(raw.supportedGenerationMethods) ? raw.supportedGenerationMethods : [];
  if (!methods.includes("generateContent")) return null;
  const id = raw.name.replace(/^models\//, "");
  if (!isSafeModelId("gemini", id)) return null;

  const toolCalling = GEMINI_TOOL_CALLING_MODELS.has(id) ? "supported" : "unknown";
  const recommendationRank = id === "gemini-3.5-flash-lite" ? 0 :
    id === "gemini-3.8-flash" ? 1 : 100;

  return {
    id,
    name: typeof raw.displayName === "string" ? raw.displayName : id,
    description: typeof raw.description === "string" ? raw.description.slice(0, 400) : null,
    contextLength: nonNegativeInteger(raw.inputTokenLimit),
    inputPerMillion: null,
    outputPerMillion: null,
    toolCalling,
    reasoning: toolCalling === "supported" ? "supported" : "unknown",
    costTier: "unknown",
    recommended: recommendationRank < 100,
    recommendationRank,
    privacyNotice: null,
  };
}

export function normalizeOpenRouterModel(raw: unknown): NormalizedModel | null {
  if (!isObject(raw) || !isSafeModelId("openrouter", raw.id)) return null;
  const pricing = isObject(raw.pricing) ? raw.pricing : {};
  const prompt = nonNegativeNumber(pricing.prompt);
  const completion = nonNegativeNumber(pricing.completion);
  const supported = Array.isArray(raw.supported_parameters) ? raw.supported_parameters : [];
  const isFree = raw.id.endsWith(":free") || (prompt === 0 && completion === 0);
  const recommendationRank = OPENROUTER_RECOMMENDATIONS.get(raw.id) ?? 100;
  const isNemotronFree = raw.id.startsWith("nvidia/") && raw.id.endsWith(":free");
  const isZdrListedFreeGlm = raw.id === "z-ai/glm-5.3:free";
  const isRecommendedPaidSuperVl = raw.id === "nvidia/nemotron-3.5-super-vl";
  const hasParameters = Array.isArray(raw.supported_parameters);
  const reasoningSupported = supported.includes("reasoning") ||
    isNemotronFree || raw.id === "z-ai/glm-5.3:free";

  return {
    id: raw.id,
    name: typeof raw.name === "string" ? raw.name : raw.id,
    description: typeof raw.description === "string" ? raw.description.slice(0, 400) : null,
    contextLength: nonNegativeInteger(raw.context_length),
    inputPerMillion: prompt === null ? null : prompt * 1_000_000,
    outputPerMillion: completion === null ? null : completion * 1_000_000,
    toolCalling: !hasParameters ? "unknown" : supported.includes("tools") ? "supported" : "unsupported",
    reasoning: reasoningSupported ? "supported" : "unknown",
    costTier: isFree ? "free" : prompt === null || completion === null ? "unknown" : "paid",
    recommended: recommendationRank < 100,
    recommendationRank,
    privacyNotice: isNemotronFree
      ? "Endpoint gratis NVIDIA melarang data rahasia dan data pribadi serta mencatat penggunaan untuk peningkatan layanan. Gunakan hanya data sintetis. Gateway mewajibkan endpoint ZDR dan data_collection=deny sehingga endpoint gratis NVIDIA ini akan ditolak."
      : isZdrListedFreeGlm
      ? "Endpoint Decart untuk model gratis ini tercantum pada daftar ZDR OpenRouter saat audit 22 Desember 2026. Gateway tetap memeriksa ZDR dan data_collection=deny pada setiap permintaan; bila kebijakan berubah, permintaan akan ditolak."
      : isFree
      ? "Endpoint gratis ini belum dibuktikan memenuhi ZDR dan data_collection=deny. Gunakan hanya data sintetis; gateway akan menolak endpoint yang tidak lolos kebijakan."
      : isRecommendedPaidSuperVl
      ? "Kandidat berbayar dengan beberapa endpoint ZDR terdaftar saat audit. Gateway tetap memverifikasi kebijakan ZDR dan data_collection=deny pada setiap permintaan; tidak ada jaminan endpoint selalu tersedia."
      : null,
  };
}
