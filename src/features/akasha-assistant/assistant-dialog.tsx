import { AssistantActionProposalsPanel } from "./action-proposals-panel";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { paths } from "@/routes/paths";
import { Bot, ChevronDown, Database, LoaderCircle, MessageSquarePlus, PanelLeft, Send, Settings2, Sparkles, Trash2, X } from "lucide-react";
import { useCurrentUsaha } from "@/app/current-usaha-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { assistantApi, type AssistantConversation, type AssistantMessage, type AssistantMode, type AssistantModel, type AssistantProvider, type AssistantProviderStatus, type AssistantSettings, type AssistantDetailLevel } from "./service";
import { DatabaseWorkspace } from "./database-workspace";
import { AssistantAnswerContent } from "./answer-content";

const modes: { id: AssistantMode; label: string; hint: string }[] = [
  { id: "assistant", label: "Assistant", hint: "Bantuan operasional" },
  { id: "consultation", label: "Konsultasi", hint: "Analisis & keputusan" },
  { id: "agent", label: "Agent & Tasks", hint: "Alur kerja bertahap" },
];

function friendlyError(error: unknown) {
  const raw = error instanceof Error ? error.message : "Terjadi kesalahan yang tidak diketahui.";
  const known: Record<string, string> = {
    MODEL_NOT_SELECTED: "Pilih provider dan model terlebih dahulu di Pengaturan.",
    PROVIDER_NOT_CONFIGURED: "Provider ini belum dikonfigurasi di server.",
    MODEL_TOOL_CALLING_UNVERIFIED: "Kemampuan tool calling model ini belum terverifikasi.",
    MODEL_TOOL_CALLING_UNSUPPORTED: "Model ini belum mendukung tool calling.",
    REQUIRED_DATA_TOOL_NOT_CALLED: "Model tidak menjalankan pemeriksaan database yang diwajibkan. Coba kembali atau pilih model lain.",
    AKASHA_ASSISTANT_ADMIN_ACCESS_REQUIRED: "Akun ini belum memiliki akses admin aktif pada Usaha yang dipilih.",
  };
  return known[raw] || raw.replaceAll("_", " ");
}

function timeLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit" }).format(date);
}

export function AkashaAssistantDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { current, status: usahaStatus } = useCurrentUsaha();
  const usahaId = current?.usahaId ?? "";
  const [mode, setMode] = useState<AssistantMode>("assistant");
  const [workspaceTab, setWorkspaceTab] = useState<"assistant" | "database">("assistant");
  const [settings, setSettings] = useState<AssistantSettings | null>(null);
  const [providerStatus, setProviderStatus] = useState<AssistantProviderStatus | null>(null);
  const [models, setModels] = useState<AssistantModel[]>([]);
  const [conversations, setConversations] = useState<AssistantConversation[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [detailLevel, setDetailLevel] = useState<AssistantDetailLevel>("auto");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AssistantConversation | null>(null);
  const [deletingConversationId, setDeletingConversationId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [modelsLoading, setModelsLoading] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const activeUsahaIdRef = useRef(usahaId);
  activeUsahaIdRef.current = usahaId;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const selectedProvider = settings?.provider ?? "gemini";
  const selectedModel = settings?.model_id ?? "";

  useEffect(() => {
    setSettings(null); setProviderStatus(null); setModels([]); setConversations([]);
    setConversationId(null); setMessages([]); setDraft(""); setError("");
    setSending(false); setSettingsOpen(false); setHistoryOpen(false); setDeleteTarget(null); setDeletingConversationId(null); setWorkspaceTab("assistant");
  }, [usahaId]);

  const loadWorkspace = useCallback(async () => {
    if (!usahaId) return;
    setLoading(true); setError("");
    try {
      const [settingResult, conversationResult] = await Promise.all([
        assistantApi.settings(usahaId), assistantApi.conversations(usahaId),
      ]);
      if (activeUsahaIdRef.current !== usahaId) return;
      setSettings(settingResult.settings);
      setProviderStatus(settingResult.providers);
      setConversations(conversationResult.conversations || []);
    } catch (cause) { setError(friendlyError(cause)); }
    finally { if (activeUsahaIdRef.current === usahaId) setLoading(false); }
  }, [usahaId]);

  useEffect(() => {
    if (open && workspaceTab === "assistant" && usahaStatus === "ready" && usahaId) void loadWorkspace();
  }, [open, workspaceTab, usahaStatus, usahaId, loadWorkspace]);

  useEffect(() => {
    if (!open || workspaceTab !== "assistant" || !usahaId || !settings?.provider) { setModels([]); return; }
    let active = true; setModelsLoading(true);
    assistantApi.models(usahaId, settings.provider).then((result) => { if (active) setModels(result.models || []); })
      .catch((cause) => { if (active) setError(friendlyError(cause)); })
      .finally(() => { if (active) setModelsLoading(false); });
    return () => { active = false; };
  }, [open, workspaceTab, usahaId, settings?.provider]);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, sending]);

  const selectConversation = async (conversation: AssistantConversation) => {
    setLoading(true); setError(""); setHistoryOpen(false); setConversationId(conversation.conversation_id); setMode(conversation.mode);
    try { const result = await assistantApi.messages(usahaId, conversation.conversation_id); if (activeUsahaIdRef.current === usahaId) setMessages(result.messages || []); }
    catch (cause) { setError(friendlyError(cause)); }
    finally { if (activeUsahaIdRef.current === usahaId) setLoading(false); }
  };

  const newConversation = () => { setConversationId(null); setMessages([]); setError(""); setDraft(""); setHistoryOpen(false); };

  const deleteConversation = async () => {
    const target = deleteTarget;
    if (!target || !usahaId || deletingConversationId) return;
    if (sending && conversationId === target.conversation_id) return;

    setDeletingConversationId(target.conversation_id);
    setError("");
    try {
      const result = await assistantApi.deleteConversation(usahaId, target.conversation_id);
      if (activeUsahaIdRef.current !== usahaId) return;
      if (!result.deleted || result.conversation_id !== target.conversation_id) {
        throw new Error("Percakapan belum berhasil dihapus.");
      }
      setConversations((previous) => previous.filter((item) => item.conversation_id !== target.conversation_id));
      if (conversationId === target.conversation_id) {
        setConversationId(null);
        setMessages([]);
        setDraft("");
      }
      setDeleteTarget(null);
    } catch (cause) {
      if (activeUsahaIdRef.current === usahaId) setError(friendlyError(cause));
    } finally {
      if (activeUsahaIdRef.current === usahaId) setDeletingConversationId(null);
    }
  };

  const sendMessage = async () => {
    const content = draft.trim();
    if (!content || sending || !usahaId) return;
    const optimistic: AssistantMessage = { message_id: `local-${Date.now()}`, role: "user", content, provider: null, model_id: null, created_at: new Date().toISOString() };
    setMessages((previous) => [...previous, optimistic]); setDraft(""); setSending(true); setError("");
    let chatStarted = false;
    try {
      let activeConversationId = conversationId;
      if (!activeConversationId) {
        const created = await assistantApi.createConversation(usahaId, mode);
        activeConversationId = created.conversation.conversation_id;
        if (activeUsahaIdRef.current !== usahaId) return;
        setConversationId(activeConversationId);
      }
      chatStarted = true;
      const result = await assistantApi.chat(usahaId, mode, content, activeConversationId, detailLevel);
      if (activeUsahaIdRef.current !== usahaId) return;
      setConversationId(result.conversation_id);
      const assistantMessage: AssistantMessage = {
        message_id: result.request_id,
        role: "assistant",
        content: result.answer,
        provider: result.provider,
        model_id: result.model,
        created_at: new Date().toISOString(),
        detail_level: result.detail_level,
        usage: result.usage,
        action_notices: result.action_notices,
      };
      setMessages((previous) => [...previous, assistantMessage]);
      const refreshed = await assistantApi.conversations(usahaId); setConversations(refreshed.conversations || []);
    } catch (cause) {
      setError(friendlyError(cause));
      if (!chatStarted) {
        setMessages((previous) => previous.filter((message) => message.message_id !== optimistic.message_id));
        setDraft(content);
      } else {
        try { const refreshed = await assistantApi.conversations(usahaId); setConversations(refreshed.conversations || []); } catch { /* preserve the original request error */ }
      }
    } finally { if (activeUsahaIdRef.current === usahaId) { setSending(false); textareaRef.current?.focus(); } }
  };

  const saveModel = async (provider: AssistantProvider, modelId: string) => {
    if (!usahaId || !modelId) return;
    setLoading(true); setError("");
    try { const result = await assistantApi.updateSettings(usahaId, provider, modelId); setSettings(result.settings); setSettingsOpen(false); }
    catch (cause) { setError(friendlyError(cause)); }
    finally { setLoading(false); }
  };

  const changeProvider = async (provider: AssistantProvider) => {
    if (!usahaId) return;
    setSettings((previous) => previous ? { ...previous, provider, model_id: null } : previous);
    setModels([]); setModelsLoading(true); setError("");
    try { const result = await assistantApi.models(usahaId, provider); setModels(result.models || []); }
    catch (cause) { setError(friendlyError(cause)); }
    finally { setModelsLoading(false); }
  };

  const activeModel = models.find((model) => model.id === selectedModel);
  const openSettings = () => { setSettingsOpen(true); setHistoryOpen(true); };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="fixed inset-0 left-0 top-0 z-[80] flex h-[100dvh] w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 bg-background p-0 shadow-2xl sm:inset-y-0 sm:right-0 sm:left-auto sm:top-0 sm:h-dvh sm:w-[min(1100px,94vw)] sm:max-w-[1100px] sm:translate-x-0 sm:translate-y-0 sm:rounded-l-2xl sm:rounded-r-none sm:border-y-0 sm:border-r-0">
        <DialogTitle className="sr-only">Akasha Assistant</DialogTitle>
        <DialogDescription className="sr-only">Asisten operasional dan konsultasi bisnis Akasha Outdoor.</DialogDescription>
        <div className="flex min-h-0 flex-1">
          {workspaceTab === "assistant" && <aside className={cn("absolute inset-y-0 left-0 z-40 flex w-[min(84vw,300px)] -translate-x-full flex-col border-r bg-card transition-transform duration-200 sm:relative sm:w-[270px] sm:translate-x-0", historyOpen && "translate-x-0")}>
            <div className="flex h-[68px] items-center justify-between border-b px-4">
              <div className="flex items-center gap-2.5"><div className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground"><Sparkles className="size-5" /></div><div><p className="text-sm font-semibold">Akasha Assistant</p><p className="text-[11px] text-muted-foreground">Asisten operasional</p></div></div>
              <Button variant="ghost" size="icon" className="size-8 sm:hidden" onClick={() => setHistoryOpen(false)} aria-label="Tutup riwayat"><X className="size-4" /></Button>
            </div>
            <div className="p-3"><Button className="h-10 w-full justify-start gap-2" onClick={newConversation}><MessageSquarePlus className="size-4" /> Percakapan baru</Button></div>
            <div className="px-4 pb-2 text-[10px] font-semibold uppercase tracking-[.14em] text-muted-foreground">Terbaru</div>
            <ScrollArea className="min-h-0 flex-1 px-2">
              <div className="space-y-1 pb-3">
                {conversations.map((conversation) => <div key={conversation.conversation_id} className={cn("group flex items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-muted", conversationId === conversation.conversation_id && "bg-primary/10")}>
                  <button type="button" onClick={() => void selectConversation(conversation)} className={cn("min-w-0 flex-1 rounded-lg px-3 py-2.5 text-left transition-colors", conversationId === conversation.conversation_id && "text-primary")}>
                    <span className="block truncate text-xs font-medium">{conversation.title || "Percakapan baru"}</span>
                    <span className="mt-1 block truncate text-[10px] text-muted-foreground">{modes.find((item) => item.id === conversation.mode)?.label || "Assistant"} · {timeLabel(conversation.updated_at)}</span>
                  </button>
                  <Button type="button" variant="ghost" size="icon" title="Hapus percakapan"
                    aria-label={`Hapus percakapan ${conversation.title || "Percakapan baru"}`}
                    disabled={deletingConversationId !== null || (sending && conversationId === conversation.conversation_id)}
                    onClick={() => setDeleteTarget(conversation)}
                    className="size-8 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30">
                    {deletingConversationId === conversation.conversation_id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                  </Button>
                </div>)}
                {!conversations.length && <p className="px-3 py-5 text-xs text-muted-foreground">Belum ada percakapan.</p>}
              </div>
            </ScrollArea>
            <div className="border-t p-3"><Button variant="outline" className="h-10 w-full justify-start gap-2" onClick={() => setSettingsOpen((value) => !value)}><Settings2 className="size-4" /> Provider & model <ChevronDown className="ml-auto size-3.5" /></Button>
              {settingsOpen && <div className="mt-3 space-y-3 rounded-xl border bg-background p-3">
                <div><label className="mb-1.5 block text-[11px] font-medium text-muted-foreground">Provider aktif</label><div className="grid grid-cols-2 gap-1.5">{(["gemini", "openrouter"] as const).map((provider) => <button key={provider} onClick={() => void changeProvider(provider)} disabled={!providerStatus?.[provider].configured} title={providerStatus?.[provider].configured ? provider : "Provider belum dikonfigurasi di server"} className={cn("h-8 rounded-md border text-xs font-medium capitalize disabled:cursor-not-allowed disabled:opacity-40", selectedProvider === provider ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}>{provider}</button>)}</div></div>
                <div><label className="mb-1.5 block text-[11px] font-medium text-muted-foreground">Model</label><select value={selectedModel} onChange={(event) => void saveModel(selectedProvider, event.target.value)} disabled={modelsLoading || loading || !models.length} className="h-9 w-full rounded-md border bg-background px-2 text-xs"><option value="">{modelsLoading ? "Memuat model…" : "Pilih model"}</option>{models.map((model) => <option key={model.id} value={model.id}>{model.recommended ? "★ " : ""}{model.name} · {model.costTier === "free" ? "Gratis" : model.costTier === "paid" ? "Berbayar" : "Biaya tidak diketahui"}</option>)}</select></div>
                {activeModel?.privacyNotice && <p className="rounded-lg bg-amber-500/10 p-2 text-[10px] leading-relaxed text-amber-700 dark:text-amber-300">{activeModel.privacyNotice}</p>}
                {providerStatus && !providerStatus[selectedProvider].configured && <p className="text-[10px] text-amber-700 dark:text-amber-300">Provider belum dikonfigurasi di server.</p>}
                {settings?.provider && settings.model_id && <p className="text-[10px] text-muted-foreground">Tersimpan untuk Usaha aktif.</p>}
              </div>}
            </div>
          </aside>}
          {workspaceTab === "assistant" && historyOpen && <button className="absolute inset-0 z-10 bg-black/40 sm:hidden" onClick={() => setHistoryOpen(false)} aria-label="Tutup panel riwayat" />}
          <section className="flex min-w-0 flex-1 flex-col bg-background">
            <header className="relative z-30 flex h-[68px] shrink-0 items-center justify-between border-b bg-background px-3 sm:px-5">
              <div className="flex min-w-0 items-center gap-2">{workspaceTab === "assistant" && <Button variant="ghost" size="icon" className="size-9 sm:hidden" onClick={() => setHistoryOpen(true)} aria-label="Buka riwayat"><PanelLeft className="size-4" /></Button>}<div className="min-w-0"><p className="truncate text-sm font-semibold">{current?.usahaNama || "Akasha Assistant"}</p><p className="text-[10px] text-muted-foreground">{workspaceTab === "database" ? "Ringkasan data dan analisis usaha" : selectedModel ? "Siap membantu operasional" : "Atur model untuk memulai"}</p></div></div>
              <div className="flex items-center gap-1">{workspaceTab === "assistant" && <Button variant="ghost" size="icon" className="size-9" onClick={openSettings} aria-label="Pengaturan model"><Settings2 className="size-4" /></Button>}<Button variant="ghost" size="icon" className="size-9" onClick={() => onOpenChange(false)} aria-label="Tutup Akasha Assistant"><X className="size-4" /></Button></div>
            </header>
            <div className="flex shrink-0 gap-1 border-b px-3 py-2 sm:px-5" role="tablist" aria-label="Workspace Akasha Assistant">
              <button type="button" role="tab" aria-selected={workspaceTab === "assistant"} onClick={() => { setWorkspaceTab("assistant"); setHistoryOpen(false); }} className={cn("flex h-9 flex-1 items-center justify-center gap-2 rounded-lg text-xs font-semibold transition-colors", workspaceTab === "assistant" ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted")}><Sparkles className="size-3.5" />AI Assistant</button>
              <button type="button" role="tab" aria-selected={workspaceTab === "database"} onClick={() => { setWorkspaceTab("database"); setHistoryOpen(false); setSettingsOpen(false); }} className={cn("flex h-9 flex-1 items-center justify-center gap-2 rounded-lg text-xs font-semibold transition-colors", workspaceTab === "database" ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted")}><Database className="size-3.5" />Data & Analisis</button>
            </div>
            {workspaceTab === "database" ? <DatabaseWorkspace usahaId={usahaId} /> : <>
            <div className="flex shrink-0 gap-1 border-b px-3 py-2 sm:px-5">{modes.map((item) => <button key={item.id} onClick={() => { setMode(item.id); setConversationId(null); setMessages([]); }} className={cn("flex min-w-0 flex-1 flex-col items-center rounded-lg px-2 py-2 text-center transition-colors sm:flex-row sm:justify-center sm:gap-2", mode === item.id ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted")}><span className="text-xs font-semibold">{item.label}</span><span className="hidden text-[10px] opacity-70 sm:inline">{item.hint}</span></button>)}</div>
            {mode === "agent" && <div className="border-b bg-muted/40 px-4 py-2 text-[10px] leading-relaxed text-muted-foreground sm:px-5">Mode Agent & Tasks saat ini menggunakan percakapan assistant. Pelacakan task dan persetujuan tindakan akan aktif setelah fondasi backend tersedia.</div>}
            <ScrollArea className="min-h-0 flex-1">
              <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 py-5 sm:px-8 sm:py-7">
                {loading && !messages.length && <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground"><LoaderCircle className="size-4 animate-spin" /> Menyiapkan workspace…</div>}
                {!messages.length && !loading && <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
                  <div className="mb-5 grid size-16 place-items-center rounded-[22px] border bg-gradient-to-br from-primary/15 to-primary/5 text-primary shadow-sm"><Sparkles className="size-8" /></div>
                  <p className="text-xl font-semibold tracking-tight sm:text-2xl">Apa yang bisa saya bantu?</p><p className="mt-2 max-w-sm text-xs leading-relaxed text-muted-foreground sm:text-sm">Tanyakan kondisi operasional, pahami data bisnis, atau susun langkah kerja Akasha Outdoor.</p>
                  <div className="mt-6 grid w-full max-w-xl gap-2 sm:grid-cols-2">{["Ringkas kondisi operasional hari ini", "Tinjau booking yang perlu ditindaklanjuti", "Cari barang & unit nonaktif", "Telusuri riwayat inventaris"].map((prompt) => <button key={prompt} onClick={() => setDraft(prompt)} className="rounded-xl border bg-card px-3 py-3 text-left text-xs font-medium transition-colors hover:border-primary/40 hover:bg-primary/5">{prompt}<span className="float-right text-primary">↗</span></button>)}</div>
                  {!selectedModel && <Button variant="outline" className="mt-4 h-9 gap-2" onClick={openSettings}><Settings2 className="size-4" /> Atur provider & model</Button>}
                </div>}
                <div className="space-y-5">{messages.map((message) => <div key={message.message_id} className={cn("flex gap-2.5", message.role === "user" && "flex-row-reverse")}><div className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg", message.role === "assistant" ? "bg-primary/10 text-primary" : "bg-muted text-foreground")}><Bot className="size-4" /></div><div className={cn("max-w-[88%] rounded-2xl px-3.5 py-3 text-[13px] leading-relaxed sm:max-w-[82%]", message.role === "assistant" ? "rounded-tl-md border bg-card" : "rounded-tr-md bg-primary text-primary-foreground") }>{message.role === "assistant" ? <AssistantAnswerContent content={message.content} /> : <p className="whitespace-pre-wrap break-words">{message.content}</p>}{message.role === "assistant" && message.action_notices?.map((notice) => <div key={notice.smart_booking_id} className="mt-3 space-y-2 rounded-xl border border-primary/25 bg-primary/[0.04] p-3"><div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold text-foreground">Smart Booking berhasil dibuat</p><span className="rounded-md bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">{notice.reference_code}</span></div><p className="text-[11px] leading-relaxed text-muted-foreground">{notice.credentials_available_in_detail ? "Kode akses dan tautan login pelanggan tersedia pada detail Smart Booking di bagian Akses." : "Kredensial belum tersimpan pada sesi ini. Buka detail Smart Booking untuk menerbitkan ulang kode dan tautan login."}</p><Link to={paths.reservasi + "/" + notice.smart_booking_id} className="inline-flex h-8 items-center rounded-lg border border-primary/30 bg-background px-3 text-[11px] font-semibold text-primary hover:bg-primary/5">Buka detail Smart Booking</Link></div>)}</div></div>)}</div>
                {sending && <div className="mt-5 flex items-center gap-2 text-xs text-muted-foreground"><span className="grid size-7 place-items-center rounded-lg bg-primary/10 text-primary"><Sparkles className="size-4" /></span><span className="inline-flex items-center gap-2">Sedang menyusun jawaban <span className="flex gap-1"><i className="size-1 animate-bounce rounded-full bg-primary" /><i className="size-1 animate-bounce rounded-full bg-primary [animation-delay:120ms]" /><i className="size-1 animate-bounce rounded-full bg-primary [animation-delay:240ms]" /></span></span></div>}
                <div ref={bottomRef} />
              </div>
            </ScrollArea>
            <div className="shrink-0 border-t bg-background px-3 pb-[max(env(safe-area-inset-bottom),12px)] pt-3 sm:px-6 sm:pb-4">
              {error && <div className="mx-auto mb-2 flex max-w-3xl items-start justify-between gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive"><span>{error}</span><button onClick={() => setError("")} aria-label="Tutup pesan error"><X className="size-3.5" /></button></div>}
              <div className="mx-auto max-w-3xl rounded-2xl border bg-card p-2 shadow-sm focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/10">
                <Textarea ref={textareaRef} value={draft} onChange={(event) => setDraft(event.target.value.slice(0, 8000))} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendMessage(); } }} placeholder="Tulis pertanyaan atau instruksi…" rows={2} className="max-h-36 min-h-[54px] resize-none border-0 bg-transparent px-2 py-2 text-sm shadow-none focus-visible:ring-0" disabled={sending || usahaStatus !== "ready"} />
                <div className="flex flex-wrap items-center justify-between gap-2 px-1"><div className="flex min-w-0 items-center gap-2"><label htmlFor="assistant-detail-level" className="text-[10px] text-muted-foreground">Detail</label><select id="assistant-detail-level" aria-label="Tingkat detail jawaban" value={detailLevel} onChange={(event) => setDetailLevel(event.target.value as AssistantDetailLevel)} disabled={sending} className="h-7 max-w-[145px] rounded-md border bg-background px-2 text-[10px]"><option value="auto">Otomatis</option><option value="concise">Ringkas</option><option value="detailed">Lebih detail</option></select><span className="hidden text-[10px] text-muted-foreground sm:inline">Enter untuk kirim · Shift + Enter untuk baris baru</span></div><Button size="icon" className="size-9 rounded-xl" onClick={() => void sendMessage()} disabled={!draft.trim() || sending || !selectedModel} aria-label="Kirim pesan"><Send className="size-4" /></Button></div>
              </div>
              <p className="mx-auto mt-2 max-w-3xl text-center text-[9px] text-muted-foreground">AI dapat keliru. Verifikasi keputusan penting dengan data dan prosedur operasional.</p>
            </div>
            </>}
          </section>
        </div>
      <AssistantActionProposalsPanel usahaId={usahaId} />
      </DialogContent>
      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => { if (!open && deletingConversationId === null) setDeleteTarget(null); }}>
        <AlertDialogContent className="z-[101] max-w-[min(92vw,420px)]">
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus percakapan?</AlertDialogTitle>
            <AlertDialogDescription>
              Percakapan “{deleteTarget?.title || "Percakapan baru"}” dan seluruh pesannya akan dihapus permanen. Data penggunaan model tetap disimpan sebagai catatan biaya.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingConversationId !== null}>Batal</AlertDialogCancel>
            <AlertDialogAction disabled={deletingConversationId !== null}
              onClick={(event) => { event.preventDefault(); void deleteConversation(); }}
              className="bg-destructive text-white hover:bg-destructive/90">
              {deletingConversationId ? <LoaderCircle className="mr-2 size-4 animate-spin" /> : <Trash2 className="mr-2 size-4" />}
              Hapus percakapan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}
