import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/app/providers/supabase/client", () => ({
  supabase: { functions: { invoke } },
}));

afterEach(() => vi.clearAllMocks());

describe("Akasha Assistant service", () => {
  it("sends the selected answer detail level to the authenticated gateway", async () => {
    invoke.mockResolvedValue({
      data: { conversation_id: "conversation", request_id: "request", answer: "Data ditemukan", provider: "gemini", model: "gemini-3.5-flash-lite", detail_level: "detailed", usage: {} },
      error: null,
    });
    const { assistantApi } = await import("@/features/akasha-assistant/service");
    await assistantApi.chat("usaha-id", "assistant", "Cek barang nonaktif", "conversation-id", "detailed");
    expect(invoke).toHaveBeenCalledWith("akasha-assistant", {
      body: {
        action: "chat",
        usaha_id: "usaha-id",
        mode: "assistant",
        message: "Cek barang nonaktif",
        conversation_id: "conversation-id",
        detail_level: "detailed",
      },
    });
  });

  it("deletes a conversation through the authenticated assistant gateway", async () => {
    const conversationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    invoke.mockResolvedValue({
      data: { deleted: true, conversation_id: conversationId },
      error: null,
    });
    const { assistantApi } = await import("@/features/akasha-assistant/service");
    const result = await assistantApi.deleteConversation("usaha-id", conversationId);

    expect(result).toEqual({ deleted: true, conversation_id: conversationId });
    expect(invoke).toHaveBeenCalledWith("akasha-assistant", {
      body: {
        action: "conversation.delete",
        usaha_id: "usaha-id",
        conversation_id: conversationId,
      },
    });
  });

  it("defaults to adaptive detail for older callers", async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    const { assistantApi } = await import("@/features/akasha-assistant/service");
    await assistantApi.chat("usaha-id", "assistant", "Halo", null);
    expect(invoke.mock.calls[0][1].body.detail_level).toBe("auto");
  });
});
