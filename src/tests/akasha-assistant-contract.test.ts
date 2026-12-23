import { describe, expect, test } from "vitest";

import {
  isConversationMode,
  isProviderId,
  isSafeModelId,
  isUuid,
  normalizeGeminiCompletion,
  normalizeGeminiModel,
  normalizeOpenRouterCompletion,
  normalizeOpenRouterModel,
  normalizeUserMessage,
} from "../../supabase/functions/akasha-assistant/contracts";

describe("Akasha Assistant backend contracts", () => {
  test("accepts only development providers and supported conversation modes", () => {
    expect(isProviderId("gemini")).toBe(true);
    expect(isProviderId("openrouter")).toBe(true);
    expect(isProviderId("tokenkoding")).toBe(false);
    expect(isConversationMode("consultation")).toBe(true);
    expect(isConversationMode("root")).toBe(false);
  });

  test("validates UUIDs and provider-specific model identifiers", () => {
    expect(isUuid("d9428888-122b-4a2a-bd31-cc82b3c9b3c7")).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isSafeModelId("gemini", "gemini-3.5-flash")).toBe(true);
    expect(isSafeModelId("gemini", "../secret")).toBe(false);
    expect(isSafeModelId("openrouter", "meta-llama/model:free")).toBe(true);
    expect(isSafeModelId("openrouter", "model id with spaces")).toBe(false);
  });

  test("bounds user prompts and rejects empty or oversized input", () => {
    expect(normalizeUserMessage("  Halo Akasha  ")).toBe("Halo Akasha");
    expect(normalizeUserMessage("  ")).toBeNull();
    expect(normalizeUserMessage("x".repeat(8_001))).toBeNull();
    expect(normalizeUserMessage(null)).toBeNull();
  });

  test("normalizes Gemini text, usage and generation-capable model metadata", () => {
    const completion = normalizeGeminiCompletion({
      candidates: [{ content: { parts: [{ text: "Halo " }, { text: "admin." }] } }],
      usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4, totalTokenCount: 16 },
    });
    expect(completion.text).toBe("Halo admin.");
    expect(completion.usage).toMatchObject({
      inputTokens: 12,
      outputTokens: 4,
      totalTokens: 16,
      reportedCost: null,
    });

    expect(normalizeGeminiModel({
      name: "models/gemini-3.5-flash-lite",
      displayName: "Gemini Flash-Lite",
      supportedGenerationMethods: ["generateContent"],
      inputTokenLimit: 1_048_576,
    })).toMatchObject({
      id: "gemini-3.5-flash-lite",
      contextLength: 1_048_576,
      toolCalling: "supported",
      reasoning: "supported",
      recommended: true,
      recommendationRank: 0,
    });
    expect(normalizeGeminiModel({
      name: "models/gemini-3.8-flash",
      supportedGenerationMethods: ["generateContent"],
      inputTokenLimit: 1_048_576,
    })).toMatchObject({ toolCalling: "supported", recommended: true, recommendationRank: 1 });
    expect(normalizeGeminiModel({
      name: "models/gemini-experimental-model",
      supportedGenerationMethods: ["generateContent"],
    })?.toolCalling).toBe("unknown");

    expect(normalizeGeminiModel({
      name: "models/embedding-test",
      supportedGenerationMethods: ["embedContent"],
    })).toBeNull();
  });

  test("normalizes OpenRouter content, model selection, usage and reported USD cost", () => {
    const completion = normalizeOpenRouterCompletion({
      id: "request-01",
      model: "openai/gpt-test",
      choices: [{ message: { content: [{ type: "text", text: "Jawaban " }, { type: "text", text: "AI" }] } }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: "0.000012" },
    });

    expect(completion.text).toBe("Jawaban AI");
    expect(completion.usage).toMatchObject({
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      reportedCost: 0.000012,
      costCurrency: "USD",
      providerRequestId: "request-01",
      effectiveModel: "openai/gpt-test",
    });

    expect(normalizeOpenRouterModel({
      id: "meta-llama/model:free",
      name: "Llama Free",
      context_length: 64_000,
      pricing: { prompt: "0.0000001", completion: "0.0000002" },
    })).toMatchObject({
      id: "meta-llama/model:free",
      contextLength: 64_000,
    });
    expect(normalizeOpenRouterModel({
      id: "meta-llama/model:free",
      name: "Llama Free",
      context_length: 64_000,
      pricing: { prompt: "0.0000001", completion: "0.0000002" },
    })?.inputPerMillion).toBeCloseTo(0.1, 8);
    expect(normalizeOpenRouterModel({
      id: "meta-llama/model:free",
      name: "Llama Free",
      context_length: 64_000,
      pricing: { prompt: "0.0000001", completion: "0.0000002" },
    })?.outputPerMillion).toBeCloseTo(0.2, 8);
    expect(normalizeOpenRouterModel({
      id: "meta-llama/model:tools",
      supported_parameters: ["tools", "temperature"],
    })?.toolCalling).toBe("supported");
    expect(normalizeOpenRouterModel({
      id: "meta-llama/model:no-tools",
      supported_parameters: ["temperature"],
    })?.toolCalling).toBe("unsupported");

    expect(normalizeOpenRouterModel({
      id: "nvidia/nemotron-3.5-super-vl:free",
      name: "NVIDIA: Nemotron 3.5 Super VL (free)",
      context_length: 1_000_000,
      pricing: { prompt: "0", completion: "0" },
      supported_parameters: ["tools", "tool_choice", "reasoning"],
    })).toMatchObject({
      toolCalling: "supported",
      reasoning: "supported",
      costTier: "free",
      recommended: true,
      recommendationRank: 0,
    });
    expect(normalizeOpenRouterModel({
      id: "nvidia/nemotron-3.5-super-vl",
      name: "NVIDIA: Nemotron 3.5 Super VL",
      context_length: 1_048_576,
      pricing: { prompt: "0.00000006", completion: "0.00000035" },
      supported_parameters: ["tools", "tool_choice", "reasoning"],
    })).toMatchObject({
      toolCalling: "supported",
      reasoning: "supported",
      costTier: "paid",
      recommended: true,
      recommendationRank: 2,
    });
    expect(normalizeOpenRouterModel({
      id: "nvidia/nemotron-3.5-super-vl",
      pricing: { prompt: "0.00000006", completion: "0.00000035" },
      supported_parameters: ["tools", "reasoning"],
    })?.privacyNotice).toContain("endpoint ZDR terdaftar");
    expect(normalizeOpenRouterModel({
      id: "nvidia/nemotron-3.5-super-vl:free",
      name: "NVIDIA Nemotron free",
      pricing: { prompt: "0", completion: "0" },
      supported_parameters: ["tools"],
    })?.privacyNotice).toContain("melarang data rahasia");

    expect(normalizeOpenRouterModel({
      id: "nvidia/nemotron-3-ultra-550b-a55b:free",
      pricing: { prompt: "0", completion: "0" },
      supported_parameters: ["tools", "tool_choice"],
    })).toMatchObject({ recommended: true, recommendationRank: 3, costTier: "free" });
    expect(normalizeOpenRouterModel({
      id: "z-ai/glm-5.3:free",
      name: "Z.ai GLM 5.3 (free)",
      context_length: 1_048_576,
      pricing: { prompt: "0", completion: "0" },
      supported_parameters: ["tools", "tool_choice", "reasoning"],
    })).toMatchObject({
      toolCalling: "supported",
      reasoning: "supported",
      costTier: "free",
      recommended: true,
      recommendationRank: 1,
    });
    expect(normalizeOpenRouterModel({
      id: "z-ai/glm-5.3:free",
      pricing: { prompt: "0", completion: "0" },
      supported_parameters: ["reasoning", "tools"],
    })?.privacyNotice).toContain("tercantum pada daftar ZDR");
    expect(normalizeOpenRouterModel({
      id: "nvidia/nemotron-3.5-lightning:free",
      pricing: { prompt: "0", completion: "0" },
      supported_parameters: ["tools", "tool_choice"],
    })).toMatchObject({ recommended: true, recommendationRank: 4, costTier: "free" });
    expect(normalizeOpenRouterModel({
      id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
      pricing: { prompt: "0", completion: "0" },
      supported_parameters: ["tools", "tool_choice"],
    })).toMatchObject({ recommended: true, recommendationRank: 5, reasoning: "supported" });
  });

  test("rejects provider payloads without usable assistant text", () => {
    expect(() => normalizeGeminiCompletion({ candidates: [] })).toThrow("PROVIDER_EMPTY_RESPONSE");
    expect(() => normalizeOpenRouterCompletion({
      choices: [{ message: { content: null, refusal: "Blocked" } }],
    })).toThrow("PROVIDER_CONTENT_BLOCKED");
  });


  test("normalizes Gemini function calls and preserves the model turn", () => {
    const turn = {
      role: "model",
      parts: [{
        functionCall: {
          id: "call-01",
          name: "get_smart_booking_summary",
          args: {},
        },
        thoughtSignature: "opaque-signature",
      }],
    };
    const completion = normalizeGeminiCompletion({
      candidates: [{ content: turn }],
      usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 3, totalTokenCount: 11 },
    });

    expect(completion.text).toBe("");
    expect(completion.toolCalls).toEqual([{
      id: "call-01",
      name: "get_smart_booking_summary",
      arguments: {},
    }]);
    expect(completion.geminiTurn).toEqual(turn);
    expect(completion.usage.totalTokens).toBe(11);
  });

  test("normalizes OpenRouter tool calls and rejects malformed tool arguments", () => {
    const completion = normalizeOpenRouterCompletion({
      id: "request-tool",
      model: "meta-llama/model:free",
      choices: [{
        message: {
          content: null,
          reasoning_details: [{ id: "reasoning-01", type: "reasoning.text", text: "opaque provider reasoning state" }],
          tool_calls: [{
            id: "call-02",
            type: "function",
            function: {
              name: "get_inventory_product_overview",
              arguments: "{\"search\":\"tenda\"}",
            },
          }],
        },
      }],
      usage: { prompt_tokens: 14, completion_tokens: 2, total_tokens: 16 },
    });

    expect(completion.toolCalls).toEqual([{
      id: "call-02",
      name: "get_inventory_product_overview",
      arguments: { search: "tenda" },
    }]);
    expect(completion.usage.totalTokens).toBe(16);
    expect(completion.openRouterReasoningDetails).toEqual([
      { id: "reasoning-01", type: "reasoning.text", text: "opaque provider reasoning state" },
    ]);

    expect(() => normalizeOpenRouterCompletion({
      choices: [{
        message: {
          content: null,
          tool_calls: [{
            id: "call-invalid",
            function: { name: "list_smart_bookings", arguments: "{invalid" },
          }],
        },
      }],
    })).toThrow("PROVIDER_TOOL_ARGUMENTS_INVALID");
  });

});
