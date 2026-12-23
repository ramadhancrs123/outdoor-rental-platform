import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({
  settings: vi.fn(), conversations: vi.fn(), models: vi.fn(), messages: vi.fn(),
  chat: vi.fn(), updateSettings: vi.fn(), createConversation: vi.fn(), deleteConversation: vi.fn(),
}));

vi.mock("@/app/current-usaha-context", () => ({
  useCurrentUsaha: () => ({ current: { usahaId: "11111111-1111-4111-8111-111111111111", usahaNama: "Akasha Outdoor" }, status: "ready" }),
}));
vi.mock("@/features/akasha-assistant/service", () => ({
  assistantApi: {
    settings: mocks.settings, conversations: mocks.conversations, models: mocks.models,
    messages: mocks.messages, chat: mocks.chat, updateSettings: mocks.updateSettings,
    createConversation: mocks.createConversation, deleteConversation: mocks.deleteConversation,
  },
}));
vi.mock("@/features/akasha-assistant/database-workspace", () => ({
  DatabaseWorkspace: ({ usahaId }: { usahaId: string }) => <div data-testid="database-workspace">Data SQL untuk {usahaId}</div>,
}));
vi.mock("@/features/akasha-assistant/action-proposals-panel", () => ({
  AssistantActionProposalsPanel: () => null,
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Akasha Assistant frontend", () => {
  it("opens the global launcher dialog and loads tenant-scoped settings", async () => {
    mocks.settings.mockResolvedValue({
      settings: { usaha_id: "11111111-1111-4111-8111-111111111111", provider: null, model_id: null, updated_at: null },
      providers: { gemini: { configured: true }, openrouter: { configured: false } },
    });
    mocks.conversations.mockResolvedValue({ conversations: [] });
    const { AkashaAssistantEntry } = await import("@/features/akasha-assistant/assistant-entry");
    render(<AkashaAssistantEntry />);
    await userEvent.click(screen.getByRole("button", { name: "Buka Akasha Assistant" }));
    expect(await screen.findByText("Apa yang bisa saya bantu?")).toBeInTheDocument();
    const detailSelect = screen.getByRole("combobox", { name: "Tingkat detail jawaban" });
    expect(detailSelect).toHaveValue("auto");
    await userEvent.selectOptions(detailSelect, "detailed");
    expect(detailSelect).toHaveValue("detailed");
    await waitFor(() => expect(mocks.settings).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111"));
    expect(mocks.conversations).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("tab", { name: "Data & Analisis" }));
    expect(screen.getByTestId("database-workspace")).toHaveTextContent("Data SQL untuk 11111111-1111-4111-8111-111111111111");
    expect(mocks.chat).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("tab", { name: "AI Assistant" }));
    expect(await screen.findByText("Apa yang bisa saya bantu?")).toBeInTheDocument();
  });

  it("deletes the selected conversation after confirmation and clears the active session", async () => {
    const conversationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    mocks.settings.mockResolvedValue({
      settings: { usaha_id: "11111111-1111-4111-8111-111111111111", provider: null, model_id: null, updated_at: null },
      providers: { gemini: { configured: true }, openrouter: { configured: false } },
    });
    mocks.conversations.mockResolvedValue({ conversations: [{
      conversation_id: conversationId,
      mode: "assistant",
      title: "Sesi Operasional",
      status: "active",
      created_at: "2026-12-23T08:00:00.000Z",
      updated_at: "2026-12-23T08:10:00.000Z",
      last_message_at: "2026-12-23T08:10:00.000Z",
    }] });
    mocks.messages.mockResolvedValue({ messages: [{
      message_id: "message-1", role: "assistant", content: "Sesi sebelumnya", provider: null,
      model_id: null, created_at: "2026-12-23T08:10:00.000Z",
    }] });
    mocks.deleteConversation.mockResolvedValue({ deleted: true, conversation_id: conversationId });
    const { AkashaAssistantEntry } = await import("@/features/akasha-assistant/assistant-entry");
    render(<AkashaAssistantEntry />);
    await userEvent.click(screen.getByRole("button", { name: "Buka Akasha Assistant" }));
    await userEvent.click((await screen.findAllByRole("button", { name: /Sesi Operasional/ }))[0]);
    expect(await screen.findByText("Sesi sebelumnya")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Hapus percakapan Sesi Operasional" }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Hapus percakapan", exact: true }));

    await waitFor(() => expect(mocks.deleteConversation).toHaveBeenCalledWith(
      "11111111-1111-4111-8111-111111111111", conversationId,
    ));
    expect(await screen.findByText("Belum ada percakapan.")).toBeInTheDocument();
    expect(await screen.findByText("Apa yang bisa saya bantu?")).toBeInTheDocument();
    expect(screen.queryByText("Sesi sebelumnya")).not.toBeInTheDocument();
  });

  it("opens the shared assistant dialog from a navigation trigger without a duplicate mobile floating launcher", async () => {
    mocks.settings.mockResolvedValue({
      settings: { usaha_id: "11111111-1111-4111-8111-111111111111", provider: null, model_id: null, updated_at: null },
      providers: { gemini: { configured: true }, openrouter: { configured: false } },
    });
    mocks.conversations.mockResolvedValue({ conversations: [] });
    const { AkashaAssistantEntry } = await import("@/features/akasha-assistant/assistant-entry");

    function NavigationHarness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Buka dari navigasi</button>
          <AkashaAssistantEntry open={open} onOpenChange={setOpen} showOnMobile={false} />
        </>
      );
    }

    render(<NavigationHarness />);
    const floatingLauncher = screen.getByRole("button", { name: "Buka Akasha Assistant" });
    expect(floatingLauncher.className).toContain("hidden");
    expect(floatingLauncher.className).toContain("lg:flex");
    await userEvent.click(screen.getByRole("button", { name: "Buka dari navigasi" }));
    expect(await screen.findByText("Apa yang bisa saya bantu?")).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
});
