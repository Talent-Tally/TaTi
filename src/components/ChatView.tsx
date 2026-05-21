import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Markdown } from "@/components/Markdown";
import { ToolCallBubble, type ToolCallDisplay } from "@/components/ToolCallBubble";
import { ConversationProviderSelector } from "@/components/ConversationProviderSelector";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  ArrowUp,
  Bot,
  AlertTriangle,
  ArrowDown,
  Camera,
  FileText,
  Mic,
  Plus,
  Square,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

interface DbMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  tool_calls: unknown;
  tool_call_id: string | null;
  tool_name: string | null;
  server_name: string | null;
  created_at: string;
}

interface DisplayItem {
  type: "message" | "tool";
  id: string;
  role?: "user" | "assistant";
  content?: string;
  toolCall?: ToolCallDisplay;
  streaming?: boolean;
}

type ToolCallMeta = {
  id: string;
  function?: {
    name?: string;
    arguments?: string;
  };
};

type ChatSseEvent =
  | { type: "token"; content: string }
  | {
      type: "tool_call_start";
      id: string;
      name: string;
      serverName?: string;
      arguments?: unknown;
    }
  | { type: "tool_call_result"; id: string; result?: unknown; error?: string }
  | { type: "error"; message: string };

type ComposerAttachment = {
  id: string;
  type: "pdf" | "screenshot";
  name: string;
  summary: string;
  mediaType: string;
  data: string;
  previewUrl?: string;
};

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};

type SpeechRecognitionEventLike = {
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [index: number]: {
        transcript: string;
      };
    };
  };
};

type SpeechRecognitionWindow = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

type CaptureControllerLike = {
  setFocusBehavior?: (behavior: "focus-captured-surface" | "no-focus-change") => void;
};

type CaptureControllerConstructor = new () => CaptureControllerLike;

type CaptureWindow = Window & {
  CaptureController?: CaptureControllerConstructor;
};

export function ChatView({ conversationId }: { conversationId: string }) {
  const [items, setItems] = useState<DisplayItem[]>([]);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceBaseTextRef = useRef("");
  const streamingMsgRef = useRef<{ id: string; text: string } | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const auth = useAuth();

  const isNearBottom = () => {
    const el = scrollRef.current;
    if (!el) return true;
    const distanceFromBottom = el.scrollHeight - (el.scrollTop + el.clientHeight);
    return distanceFromBottom < 140;
  };

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  };

  const resizeComposer = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "40px";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  // Load existing messages
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("messages")
        .select("*")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true });
      if (cancelled) return;
      const msgs = (data ?? []) as DbMessage[];
      setItems(buildItemsFromDb(msgs));
    })();
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  // Auto-scroll
  useEffect(() => {
    if (!showScrollToBottom) {
      scrollToBottom("smooth");
    }
  }, [items, showScrollToBottom]);

  useEffect(() => {
    resizeComposer();
  }, [input]);

  const onScroll = () => {
    setShowScrollToBottom(!isNearBottom());
  };

  const stopStreaming = () => {
    chatAbortRef.current?.abort();
  };

  const refocusComposer = () => {
    window.focus();
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      scrollToBottom("smooth");
    });
  };

  const refocusComposerRepeatedly = () => {
    refocusComposer();
    window.setTimeout(refocusComposer, 80);
    window.setTimeout(refocusComposer, 250);
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => {
      const found = prev.find((x) => x.id === id);
      if (found?.previewUrl) URL.revokeObjectURL(found.previewUrl);
      return prev.filter((x) => x.id !== id);
    });
    refocusComposer();
  };

  const onPdfPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.type !== "application/pdf") {
      setError("Sélectionne un fichier PDF.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("PDF trop volumineux : limite actuelle 10 Mo.");
      return;
    }
    const sizeMb = (file.size / 1024 / 1024).toFixed(1);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      const data = dataUrl.split(",")[1] ?? "";
      if (!data) {
        setError("Impossible de lire ce PDF.");
        return;
      }
      setAttachments((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          type: "pdf",
          name: file.name,
          summary: `PDF joint: ${file.name} (${sizeMb} Mo).`,
          mediaType: file.type,
          data,
        },
      ]);
      setAttachMenuOpen(false);
    };
    reader.onerror = () => setError("Impossible de lire ce PDF.");
    reader.readAsDataURL(file);
  };

  const captureScreen = async () => {
    setAttachMenuOpen(false);
    try {
      const Controller = (window as CaptureWindow).CaptureController;
      const controller = Controller ? new Controller() : undefined;
      const displayMediaOptions: DisplayMediaStreamOptions = {
        video: { displaySurface: "browser" },
        audio: false,
      };
      if (controller) {
        (
          displayMediaOptions as DisplayMediaStreamOptions & { controller: CaptureControllerLike }
        ).controller = controller;
        try {
          controller.setFocusBehavior?.("no-focus-change");
        } catch {
          /* Some browsers only allow setting this after permission is granted. */
        }
      }
      const stream = await navigator.mediaDevices.getDisplayMedia(displayMediaOptions);
      try {
        controller?.setFocusBehavior?.("no-focus-change");
      } catch {
        /* Best effort: browsers may ignore focus behavior. */
      }
      const video = document.createElement("video");
      video.srcObject = stream;
      await video.play();
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
      stream.getTracks().forEach((track) => track.stop());
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Capture impossible");
      const previewUrl = URL.createObjectURL(blob);
      const dataUrl = canvas.toDataURL("image/png");
      const data = dataUrl.split(",")[1] ?? "";
      setAttachments((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          type: "screenshot",
          name: "capture-ecran.png",
          summary: "Capture d’écran jointe depuis un onglet/fenêtre sélectionné.",
          mediaType: "image/png",
          data,
          previewUrl,
        },
      ]);
      refocusComposerRepeatedly();
    } catch (e) {
      if (e instanceof DOMException && e.name === "NotAllowedError") return;
      setError(e instanceof Error ? e.message : "Capture d’écran impossible");
    } finally {
      refocusComposerRepeatedly();
    }
  };

  const toggleVoiceInput = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const SpeechRecognition =
      (window as SpeechRecognitionWindow).SpeechRecognition ??
      (window as SpeechRecognitionWindow).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError("La dictée vocale n’est pas supportée par ce navigateur.");
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = "fr-FR";
    recognition.interimResults = true;
    recognition.continuous = false;
    voiceBaseTextRef.current = input.trimEnd();
    recognition.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
      }
      const base = voiceBaseTextRef.current;
      setInput(`${base}${base ? " " : ""}${transcript}`.trimStart());
    };
    recognition.onerror = () => {
      setListening(false);
      setError("La dictée vocale a échoué. Vérifie l’accès au micro.");
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  };

  const send = async () => {
    const attachmentText =
      attachments.length > 0
        ? `\n\nContexte joint:\n${attachments.map((a) => `- ${a.summary}`).join("\n")}`
        : "";
    const text = `${input.trim()}${attachmentText}`.trim();
    if (!text || streaming) return;
    setError(null);
    setInput("");
    setAttachments((prev) => {
      prev.forEach((a) => {
        if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      });
      return [];
    });
    setStreaming(true);

    // Persist user message
    const { data: userMsg } = await supabase
      .from("messages")
      .insert({ conversation_id: conversationId, role: "user", content: text })
      .select()
      .single();

    // If first message, set conversation title
    const { count } = await supabase
      .from("messages")
      .select("*", { count: "exact", head: true })
      .eq("conversation_id", conversationId)
      .eq("role", "user");
    if (count === 1) {
      await supabase
        .from("conversations")
        .update({ title: text.slice(0, 60) })
        .eq("id", conversationId);
    }

    if (userMsg) {
      setItems((prev) => [
        ...prev,
        { type: "message", id: userMsg.id, role: "user", content: text },
      ]);
    }

    // Prepare streaming assistant placeholder
    const tempId = `temp-${Date.now()}`;
    streamingMsgRef.current = { id: tempId, text: "" };
    setItems((prev) => [
      ...prev,
      { type: "message", id: tempId, role: "assistant", content: "", streaming: true },
    ]);

    const ac = new AbortController();
    chatAbortRef.current = ac;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId,
          attachments: attachments.map(({ type, name, mediaType, data }) => ({
            type,
            name,
            mediaType,
            data,
          })),
        }),
        signal: ac.signal,
      });
      if (!res.ok || !res.body) throw new Error(`Chat failed: ${res.status}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf("\n\n")) !== -1) {
          const chunk = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          for (const line of chunk.split("\n")) {
            if (!line.startsWith("data: ")) continue;
            try {
              const evt = JSON.parse(line.slice(6));
              handleEvent(evt);
            } catch {
              /* skip */
            }
          }
        }
      }
    } catch (e) {
      const aborted =
        (e instanceof DOMException && e.name === "AbortError") ||
        (e instanceof Error && e.name === "AbortError");
      if (!aborted) {
        setError(e instanceof Error ? e.message : "Erreur de connexion");
      }
    } finally {
      chatAbortRef.current = null;
      setStreaming(false);
      streamingMsgRef.current = null;
      // Reload from DB to get final state with proper IDs
      const { data } = await supabase
        .from("messages")
        .select("*")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true });
      setItems(buildItemsFromDb((data ?? []) as DbMessage[]));
    }
  };

  const handleEvent = (evt: ChatSseEvent) => {
    if (evt.type === "token") {
      const cur = streamingMsgRef.current;
      if (!cur) return;
      cur.text += evt.content;
      setItems((prev) => prev.map((it) => (it.id === cur.id ? { ...it, content: cur.text } : it)));
    } else if (evt.type === "tool_call_start") {
      setItems((prev) => [
        ...prev,
        {
          type: "tool",
          id: evt.id,
          toolCall: {
            id: evt.id,
            name: evt.name,
            serverName: evt.serverName ?? "—",
            arguments: evt.arguments,
            status: "running",
          },
        },
      ]);
      // Reset streaming buffer for next assistant turn
      const newTempId = `temp-${Date.now()}-${Math.random()}`;
      streamingMsgRef.current = { id: newTempId, text: "" };
      setItems((prev) => [
        ...prev,
        { type: "message", id: newTempId, role: "assistant", content: "", streaming: true },
      ]);
    } else if (evt.type === "tool_call_result") {
      setItems((prev) =>
        prev.map((it) =>
          it.type === "tool" && it.toolCall?.id === evt.id
            ? {
                ...it,
                toolCall: {
                  ...it.toolCall!,
                  status: evt.error ? "error" : "done",
                  result: evt.result,
                  error: evt.error,
                },
              }
            : it,
        ),
      );
    } else if (evt.type === "error") {
      setError(evt.message);
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className="relative flex h-screen flex-1 flex-col overflow-hidden min-w-0">
      <div className="border-b border-border bg-background/80 backdrop-blur px-4 py-2">
        <div className="max-w-6xl mx-auto">
          <ConversationProviderSelector conversationId={conversationId} />
        </div>
      </div>
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="relative flex-1 overflow-y-auto"
      >
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_18%,hsl(var(--primary)/0.14),transparent_30%),radial-gradient(circle_at_84%_12%,rgba(34,211,238,0.12),transparent_30%)]" />
          <div className="absolute left-1/2 top-8 h-72 w-72 -translate-x-1/2 rounded-full bg-primary/10 blur-3xl animate-pulse" />
          <div className="absolute right-[10%] top-1/4 h-64 w-64 rounded-full bg-cyan-400/10 blur-3xl" />
          <div className="absolute -left-20 bottom-12 h-72 w-72 rounded-full bg-violet-500/10 blur-3xl" />
          <div className="absolute inset-x-0 bottom-0 h-2/3 origin-bottom opacity-[0.08] [background-image:linear-gradient(to_right,hsl(var(--foreground))_1px,transparent_1px),linear-gradient(to_bottom,hsl(var(--foreground))_1px,transparent_1px)] [background-size:56px_56px] [mask-image:linear-gradient(to_top,black,transparent_78%)] [transform:perspective(760px)_rotateX(62deg)_translateY(10%)] dark:opacity-[0.12]" />
        </div>
        <div className="relative z-10 max-w-6xl mx-auto px-4 pt-6 pb-36 space-y-4">
          {items.length === 0 && (
            <div className="text-center text-muted-foreground py-20">
              <Bot className="h-10 w-10 mx-auto mb-3 opacity-30" />
              <p className="text-sm">Pose ta question pour démarrer la conversation.</p>
              <p className="text-xs mt-1">L'IA peut appeler tes serveurs MCP automatiquement.</p>
            </div>
          )}
          {items.map((it) =>
            it.type === "tool" && it.toolCall ? (
              <ToolCallBubble key={it.id} call={it.toolCall} />
            ) : (
              <MessageBubble
                key={it.id}
                role={it.role!}
                content={it.content ?? ""}
                streaming={it.streaming}
                userProfile={
                  auth.user
                    ? {
                        firstName: auth.user.first_name,
                        lastName: auth.user.last_name,
                        email: auth.user.email,
                        avatarUrl: auth.user.avatar_url,
                      }
                    : null
                }
              />
            ),
          )}
          {error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 text-destructive px-3 py-2 text-sm flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>{error}</div>
            </div>
          )}
        </div>
        {showScrollToBottom && (
          <Button
            type="button"
            size="icon"
            className="absolute bottom-32 right-4 h-10 w-10 rounded-full shadow-lg"
            onClick={() => scrollToBottom("smooth")}
            aria-label="Aller en bas de la conversation"
          >
            <ArrowDown className="h-4 w-4" />
          </Button>
        )}
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-4 pb-5 pt-8">
        <div className="pointer-events-auto mx-auto flex max-w-[820px] flex-col items-center gap-3">
          <div className="group relative w-full">
            <div className="absolute -inset-1 rounded-[2rem] bg-gradient-to-r from-primary/15 via-violet-500/10 to-cyan-400/15 opacity-0 blur-xl transition-all duration-500 group-focus-within:opacity-100" />
            <div className="relative flex min-h-[58px] items-center gap-3 rounded-[2rem] border border-border/70 bg-card/95 px-3 py-2 text-card-foreground shadow-2xl shadow-black/10 ring-1 ring-border/40 transition-all duration-300 focus-within:-translate-y-0.5 focus-within:border-primary/30 focus-within:shadow-primary/10 dark:border-white/10 dark:bg-zinc-950/90 dark:ring-white/5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn(
                  "h-10 w-10 shrink-0 rounded-full text-muted-foreground transition-all duration-200 hover:bg-muted hover:text-foreground dark:hover:bg-white/10 dark:hover:text-white",
                  attachMenuOpen && "rotate-45 bg-muted text-foreground dark:bg-white/10 dark:text-white",
                )}
                aria-label="Ajouter un contexte"
                disabled={streaming}
                onClick={() => setAttachMenuOpen((open) => !open)}
              >
                <Plus className="h-4 w-4" />
              </Button>
              {attachMenuOpen && (
                <div className="absolute bottom-[calc(100%+10px)] left-3 z-20 w-64 overflow-hidden rounded-2xl border border-zinc-200 bg-white p-1.5 text-sm text-zinc-950 shadow-2xl shadow-black/20 backdrop-blur dark:border-white/10 dark:bg-zinc-950/95 dark:text-white">
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-zinc-100 dark:hover:bg-white/10"
                    onClick={() => pdfInputRef.current?.click()}
                  >
                    <FileText className="h-4 w-4 text-red-300" />
                    <span>Insérer un PDF</span>
                  </button>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-zinc-100 dark:hover:bg-white/10"
                    onClick={captureScreen}
                  >
                    <Camera className="h-4 w-4 text-cyan-300" />
                    <span>Capturer un onglet</span>
                  </button>
                </div>
              )}
              <input
                ref={pdfInputRef}
                type="file"
                accept="application/pdf"
                className="hidden"
                onChange={onPdfPicked}
              />

              <Textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKey}
                placeholder="Pose ta question..."
                rows={1}
                className="max-h-40 min-h-10 flex-1 resize-none overflow-y-auto border-0 bg-transparent px-0 py-2 text-[15px] leading-6 text-foreground shadow-none outline-none [scrollbar-color:hsl(var(--muted-foreground))_transparent] [scrollbar-width:thin] placeholder:text-muted-foreground focus-visible:ring-0 disabled:opacity-70 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30 dark:[&::-webkit-scrollbar-thumb]:bg-white/25"
                disabled={streaming}
              />

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "h-10 w-10 shrink-0 rounded-full text-muted-foreground transition-all duration-300 hover:bg-muted hover:text-foreground dark:hover:bg-white/10 dark:hover:text-white",
                    listening && "bg-red-500/20 text-red-200 ring-1 ring-red-300/40",
                  )}
                  aria-label={listening ? "Arrêter la dictée vocale" : "Dicter le message"}
                  disabled={streaming}
                  onClick={toggleVoiceInput}
                >
                  <Mic className={cn("h-4 w-4", listening && "animate-pulse")} />
                </Button>
                {streaming ? (
                  <Button
                    type="button"
                    onClick={stopStreaming}
                    size="icon"
                    className="h-10 w-10 shrink-0 rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/20 transition-all duration-200 hover:scale-105 hover:bg-primary/90 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-100"
                    aria-label="Arrêter la génération"
                  >
                    <Square className="h-4 w-4 fill-current" />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    onClick={send}
                    disabled={!input.trim() && attachments.length === 0}
                    size="icon"
                    className={cn(
                      "h-10 w-10 shrink-0 rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/20 transition-all duration-300 hover:scale-105 hover:bg-primary/90 disabled:pointer-events-none dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-100",
                      input.trim() || attachments.length > 0
                        ? "scale-100 opacity-100"
                        : "scale-75 opacity-40",
                    )}
                    aria-label="Envoyer"
                  >
                    <ArrowUp className="h-4 w-4 stroke-[3]" />
                  </Button>
                )}
              </div>
            </div>
            {attachments.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2 px-2">
                {attachments.map((attachment) => (
                  <div
                    key={attachment.id}
                    className={cn(
                      "group/attachment relative z-10 flex max-w-[280px] items-center gap-2 rounded-2xl border border-border bg-card/95 p-1.5 pr-2 text-xs text-card-foreground shadow-lg shadow-black/10",
                      attachment.type === "pdf" && "rounded-full px-2.5 py-1.5",
                    )}
                  >
                    {attachment.type === "screenshot" && attachment.previewUrl ? (
                      <img
                        src={attachment.previewUrl}
                        alt={attachment.name}
                        className="h-9 w-12 rounded-xl object-cover ring-1 ring-white/10"
                      />
                    ) : attachment.type === "pdf" ? (
                      <FileText className="h-3.5 w-3.5 shrink-0 text-red-300" />
                    ) : (
                      <Camera className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
                    )}
                    <span className="truncate pr-1">{attachment.name}</span>
                    <button
                      type="button"
                      className="relative z-20 ml-auto rounded-full bg-muted p-1 text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        removeAttachment(attachment.id);
                      }}
                      aria-label={`Retirer ${attachment.name}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground/70">
            Entrée pour envoyer, Shift + Entrée pour aller à la ligne.
          </p>
        </div>
      </div>
    </div>
  );
}

function MessageBubble({
  role,
  content,
  streaming,
  userProfile,
}: {
  role: "user" | "assistant";
  content: string;
  streaming?: boolean;
  userProfile?: {
    firstName?: string;
    lastName?: string;
    email?: string;
    avatarUrl?: string | null;
  } | null;
}) {
  const isUser = role === "user";
  const initials = isUser
    ? (
        `${userProfile?.firstName?.[0] ?? ""}${userProfile?.lastName?.[0] ?? ""}` ||
        `${userProfile?.email?.[0] ?? "U"}`
      ).toUpperCase()
    : "A";
  return (
    <div className={cn("flex min-w-0 gap-3", isUser && "flex-row-reverse")}>
      {isUser ? (
        <Avatar className="h-7 w-7 shrink-0">
          <AvatarImage src={userProfile?.avatarUrl ?? ""} alt="Profil utilisateur" />
          <AvatarFallback className="text-[10px]">{initials}</AvatarFallback>
        </Avatar>
      ) : (
        <div className="h-7 w-7 rounded-full flex items-center justify-center shrink-0 text-xs font-medium bg-muted text-foreground">
          <Bot className="h-3.5 w-3.5" />
        </div>
      )}
      <div
        className={cn(
          "max-w-[94%] min-w-0 rounded-lg px-3 py-2",
          isUser ? "bg-primary text-primary-foreground" : "bg-muted/50 border border-border",
        )}
      >
        {content ? (
          isUser ? (
            <div className="text-sm whitespace-pre-wrap">{content}</div>
          ) : (
            <Markdown>{content}</Markdown>
          )
        ) : streaming ? (
          <div className="flex gap-1 py-1">
            <span
              className="h-1.5 w-1.5 bg-muted-foreground rounded-full animate-bounce"
              style={{ animationDelay: "0ms" }}
            />
            <span
              className="h-1.5 w-1.5 bg-muted-foreground rounded-full animate-bounce"
              style={{ animationDelay: "150ms" }}
            />
            <span
              className="h-1.5 w-1.5 bg-muted-foreground rounded-full animate-bounce"
              style={{ animationDelay: "300ms" }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function buildItemsFromDb(msgs: DbMessage[]): DisplayItem[] {
  const items: DisplayItem[] = [];
  for (const m of msgs) {
    if (m.role === "user") {
      items.push({ type: "message", id: m.id, role: "user", content: m.content });
    } else if (m.role === "assistant") {
      // First, render any tool_calls metadata (will be paired with subsequent tool messages)
      if (m.content) {
        items.push({ type: "message", id: m.id, role: "assistant", content: m.content });
      }
      const tcs = (m.tool_calls ?? []) as ToolCallMeta[];
      for (const tc of tcs) {
        // Find matching tool result
        const toolMsg = msgs.find((x) => x.role === "tool" && x.tool_call_id === tc.id);
        let parsedArgs: unknown = {};
        try {
          parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = tc.function?.arguments ?? {};
        }
        let parsedResult: unknown = toolMsg?.content ?? "";
        if (toolMsg) {
          try {
            parsedResult = JSON.parse(toolMsg.content);
          } catch {
            /* keep as string */
          }
        }
        items.push({
          type: "tool",
          id: `${m.id}-${tc.id}`,
          toolCall: {
            id: tc.id,
            name: toolMsg?.tool_name ?? tc.function?.name ?? "tool",
            serverName: toolMsg?.server_name ?? "—",
            arguments: parsedArgs,
            result: parsedResult,
            status: toolMsg ? "done" : "running",
          },
        });
      }
    }
    // tool messages are folded into the assistant turn above; skip
  }
  return items;
}
