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
  GitBranch,
  Maximize2,
  Mic,
  Minimize2,
  Plus,
  Square,
  X,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ConversationGraphPanel } from "@/components/ConversationGraphPanel";
import { useI18n } from "@/components/LanguageProvider";
import type { GraphEdgeEvent } from "@/lib/conversation-graph";
import { cn } from "@/lib/utils";
import {
  getMessageAttachments,
  saveMessageAttachments,
  type StoredChatAttachment,
} from "@/lib/chat-attachment-store";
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
  attachments?: DisplayAttachment[];
  toolCall?: ToolCallDisplay;
  streaming?: boolean;
}

type DisplayAttachment = StoredChatAttachment;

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
  | {
      type: "graph_edge";
      turnIndex: number;
      from: string | null;
      to: string;
      toolId: string;
      toolName: string;
      error?: boolean;
      durationMs?: number;
    }
  | { type: "error"; message: string }
  | { type: "status"; message: string };

type ComposerAttachment = {
  id: string;
  type: "pdf" | "screenshot" | "image" | "spreadsheet";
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

const CONTEXT_BLOCK_REGEX = /\n\nContexte joint:\n(?:- [^\n]+(?:\n|$))+/g;

function displayAttachmentSrc(attachment: DisplayAttachment) {
  return `data:${attachment.mediaType};base64,${attachment.data}`;
}

function isSpreadsheetMediaType(mediaType: string) {
  return (
    mediaType === "application/vnd.ms-excel" ||
    mediaType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    mediaType === "text/csv"
  );
}

function userVisibleContent(content: string) {
  return content.replace(CONTEXT_BLOCK_REGEX, "").trim();
}

function compressImageForDisplay(
  data: string,
  mediaType: string,
): Promise<DisplayAttachment | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxWidth = 960;
      const scale = Math.min(1, maxWidth / Math.max(img.width, 1));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d")?.drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
      const compressed = dataUrl.split(",")[1] ?? "";
      if (!compressed) {
        resolve({ type: "image", name: "capture-ecran.jpg", mediaType, data });
        return;
      }
      resolve({
        type: "image",
        name: "capture-ecran.jpg",
        mediaType: "image/jpeg",
        data: compressed,
      });
    };
    img.onerror = () => resolve({ type: "image", name: "capture-ecran.png", mediaType, data });
    img.src = `data:${mediaType};base64,${data}`;
  });
}

async function buildDisplayAttachments(
  attachments: ComposerAttachment[],
): Promise<DisplayAttachment[]> {
  const pdfs: DisplayAttachment[] = attachments
    .filter((attachment) => attachment.type === "pdf" && attachment.data)
    .map((attachment) => ({
      type: "pdf",
      name: attachment.name,
      mediaType: attachment.mediaType,
      data: attachment.data,
    }));
  const spreadsheets: DisplayAttachment[] = attachments
    .filter((attachment) => attachment.type === "spreadsheet" && attachment.data)
    .map((attachment) => ({
      type: "spreadsheet",
      name: attachment.name,
      mediaType: attachment.mediaType,
      data: attachment.data,
    }));
  const screenshots = attachments.filter(
    (attachment) =>
      (attachment.type === "screenshot" || attachment.type === "image") && attachment.data,
  );
  const built = await Promise.all(
    screenshots.map(async (attachment) => {
      const compressed = await compressImageForDisplay(attachment.data, attachment.mediaType);
      return (
        compressed ?? {
          type: "image" as const,
          name: attachment.name,
          mediaType: attachment.mediaType,
          data: attachment.data,
        }
      );
    }),
  );
  return [...pdfs, ...spreadsheets, ...built];
}

function ChatBackground3d() {
  return (
    <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      <style>
        {`
          @keyframes tati-orb-a {
            0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
            45% { transform: translate3d(12%, 9%, 0) scale(1.18); }
            72% { transform: translate3d(-7%, 15%, 0) scale(0.94); }
          }
          @keyframes tati-orb-b {
            0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
            50% { transform: translate3d(-14%, 8%, 0) scale(1.12); }
            78% { transform: translate3d(8%, -10%, 0) scale(0.96); }
          }
          @keyframes tati-orb-c {
            0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
            42% { transform: translate3d(18%, -12%, 0) scale(1.16); }
            76% { transform: translate3d(5%, 12%, 0) scale(0.9); }
          }
          @keyframes tati-grid-drift {
            0%, 100% { transform: perspective(760px) rotateX(62deg) translate3d(0, 10%, 0); }
            50% { transform: perspective(760px) rotateX(62deg) translate3d(-2%, 13%, 0); }
          }
        `}
      </style>
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_38%,rgba(99,102,241,0.14),transparent_28%),radial-gradient(circle_at_78%_34%,rgba(34,211,238,0.12),transparent_26%),radial-gradient(circle_at_28%_72%,rgba(168,85,247,0.08),transparent_30%),linear-gradient(180deg,rgba(255,255,255,0.72),rgba(255,255,255,0.36))] dark:bg-[radial-gradient(circle_at_18%_18%,hsl(var(--primary)/0.24),transparent_36%),radial-gradient(circle_at_84%_12%,rgba(34,211,238,0.2),transparent_34%),radial-gradient(circle_at_48%_62%,rgba(168,85,247,0.18),transparent_38%),linear-gradient(180deg,transparent,rgba(0,0,0,0.28))]" />
      <div
        className="absolute left-[42%] top-24 h-72 w-72 rounded-full bg-indigo-400/14 blur-3xl dark:h-80 dark:w-80 dark:bg-primary/20"
        style={{ animation: "tati-orb-a 18s ease-in-out infinite" }}
      />
      <div
        className="absolute right-[7%] top-[24%] h-64 w-64 rounded-full bg-cyan-300/14 blur-3xl dark:h-72 dark:w-72 dark:bg-cyan-400/20"
        style={{ animation: "tati-orb-b 22s ease-in-out infinite" }}
      />
      <div
        className="absolute -left-24 bottom-10 h-72 w-72 rounded-full bg-violet-400/12 blur-3xl dark:h-80 dark:w-80 dark:bg-violet-500/20"
        style={{ animation: "tati-orb-c 26s ease-in-out infinite" }}
      />
      <div
        className="absolute left-[12%] top-[48%] h-52 w-52 rounded-full bg-amber-200/14 blur-3xl dark:h-56 dark:w-56 dark:bg-amber-300/16"
        style={{ animation: "tati-orb-b 28s ease-in-out infinite reverse" }}
      />
      <div
        className="absolute inset-x-0 bottom-0 h-2/3 origin-bottom opacity-[0.045] [background-image:linear-gradient(to_right,hsl(var(--foreground))_1px,transparent_1px),linear-gradient(to_bottom,hsl(var(--foreground))_1px,transparent_1px)] [background-size:56px_56px] [mask-image:linear-gradient(to_top,black,transparent_78%)] dark:opacity-[0.16]"
        style={{ animation: "tati-grid-drift 18s ease-in-out infinite" }}
      />
    </div>
  );
}

export function ChatView({ conversationId }: { conversationId: string }) {
  const [items, setItems] = useState<DisplayItem[]>([]);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [searchStatus, setSearchStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const spreadsheetInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceBaseTextRef = useRef("");
  const streamingMsgRef = useRef<{ id: string; text: string } | null>(null);
  const itemsMirrorRef = useRef<DisplayItem[]>([]);
  itemsMirrorRef.current = items;
  const chatAbortRef = useRef<AbortController | null>(null);

  const commitItems = (updater: (prev: DisplayItem[]) => DisplayItem[]) => {
    const next = updater(itemsMirrorRef.current);
    itemsMirrorRef.current = next;
    setItems(next);
  };
  const auth = useAuth();
  const { t } = useI18n();
  const [graphOpen, setGraphOpen] = useState(false);
  const [graphSelectedTurnId, setGraphSelectedTurnId] = useState<string | null>(null);
  const [graphHighlightedServer, setGraphHighlightedServer] = useState<string | null>(null);
  const [graphExpanded, setGraphExpanded] = useState(false);
  const [liveGraphEvents, setLiveGraphEvents] = useState<GraphEdgeEvent[]>([]);
  const graphOwnerName =
    [auth.user?.first_name, auth.user?.last_name].filter(Boolean).join(" ").trim() ||
    auth.user?.email ||
    undefined;

  const isNearBottom = () => {
    const el = scrollRef.current;
    if (!el) return true;
    const distanceFromBottom = el.scrollHeight - (el.scrollTop + el.clientHeight);
    return distanceFromBottom < 48;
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
    setLiveGraphEvents([]);
    setGraphSelectedTurnId(null);
    setGraphHighlightedServer(null);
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

  const onImagePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Sélectionne une image.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Image trop volumineuse : limite actuelle 10 Mo.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      const data = dataUrl.split(",")[1] ?? "";
      if (!data) {
        setError("Impossible de lire cette image.");
        return;
      }
      setAttachments((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          type: "image",
          name: file.name,
          summary: `Image jointe: ${file.name}.`,
          mediaType: file.type,
          data,
          previewUrl: dataUrl,
        },
      ]);
      setAttachMenuOpen(false);
    };
    reader.onerror = () => setError("Impossible de lire cette image.");
    reader.readAsDataURL(file);
  };

  const onSpreadsheetPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const allowed = isSpreadsheetMediaType(file.type) || /\.(xlsx|xls|csv)$/i.test(file.name);
    if (!allowed) {
      setError("Sélectionne un fichier Excel (.xlsx, .xls) ou CSV.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Fichier Excel trop volumineux : limite actuelle 10 Mo.");
      return;
    }
    const sizeMb = (file.size / 1024 / 1024).toFixed(1);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      const data = dataUrl.split(",")[1] ?? "";
      if (!data) {
        setError("Impossible de lire ce fichier Excel.");
        return;
      }
      setAttachments((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          type: "spreadsheet",
          name: file.name,
          summary: `Fichier tableur joint: ${file.name} (${sizeMb} Mo).`,
          mediaType: file.type || "application/octet-stream",
          data,
        },
      ]);
      setAttachMenuOpen(false);
    };
    reader.onerror = () => setError("Impossible de lire ce fichier Excel.");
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
    const pendingAttachments = attachments;
    const userText = input.trim();
    if ((!userText && pendingAttachments.length === 0) || streaming) return;
    const displayAttachments = await buildDisplayAttachments(pendingAttachments);
    setError(null);
    setSearchStatus(null);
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
      .insert({ conversation_id: conversationId, role: "user", content: userText })
      .select()
      .single();

    // If first message, set conversation title
    const { count } = await supabase
      .from("messages")
      .select("*", { count: "exact", head: true })
      .eq("conversation_id", conversationId)
      .eq("role", "user");
    if (count === 1) {
      const titleText =
        userText ||
        pendingAttachments.map((attachment) => attachment.name).join(", ") ||
        "Message avec pièce jointe";
      await supabase
        .from("conversations")
        .update({ title: titleText.slice(0, 60) })
        .eq("id", conversationId);
    }

    if (userMsg) {
      if (displayAttachments.length > 0) {
        saveMessageAttachments(userMsg.id, displayAttachments);
      }
      setItems((prev) => [
        ...prev,
        {
          type: "message",
          id: userMsg.id,
          role: "user",
          content: userText,
          attachments: displayAttachments,
        },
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
          attachments: pendingAttachments.map(({ type, name, mediaType, data }) => ({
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
      setSearchStatus(null);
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
      const text = cur.text;
      commitItems((prev) => prev.map((it) => (it.id === cur.id ? { ...it, content: text } : it)));
    } else if (evt.type === "tool_call_start") {
      const toolItem: DisplayItem = {
        type: "tool",
        id: evt.id,
        toolCall: {
          id: evt.id,
          name: evt.name,
          serverName: evt.serverName ?? "—",
          arguments: evt.arguments,
          status: "running",
          createdAt: new Date().toISOString(),
        },
      };
      commitItems((prev) => {
        const last = prev[prev.length - 1];
        const hasPlaceholder =
          last?.type === "message" &&
          last.role === "assistant" &&
          last.streaming &&
          !(last.content ?? "").trim();
        if (hasPlaceholder) {
          streamingMsgRef.current = { id: last.id, text: last.content ?? "" };
          return [...prev.slice(0, -1), toolItem, last];
        }
        const newTempId = `temp-${Date.now()}-${Math.random()}`;
        streamingMsgRef.current = { id: newTempId, text: "" };
        return [
          ...prev,
          toolItem,
          { type: "message", id: newTempId, role: "assistant", content: "", streaming: true },
        ];
      });
    } else if (evt.type === "status") {
      setSearchStatus(evt.message);
    } else if (evt.type === "tool_call_result") {
      commitItems((prev) =>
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
    } else if (evt.type === "graph_edge") {
      setLiveGraphEvents((prev) => [
        ...prev,
        {
          turnIndex: evt.turnIndex,
          from: evt.from,
          to: evt.to,
          toolId: evt.toolId,
          toolName: evt.toolName,
          error: evt.error,
          durationMs: evt.durationMs,
        },
      ]);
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
      <ChatBackground3d />
      <div className="relative z-30 border-b border-border bg-background/80 backdrop-blur px-4 py-2">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <ConversationProviderSelector conversationId={conversationId} />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={() => setGraphOpen(true)}
          >
            <GitBranch className="h-4 w-4 mr-1.5" />
            {t("chat.openGraph")}
          </Button>
        </div>
      </div>
      <Sheet open={graphOpen} onOpenChange={setGraphOpen}>
        <SheetContent
          side="right"
          className={cn(
            "flex h-full w-full flex-col gap-0 p-0 transition-[max-width,width] duration-300",
            graphExpanded ? "sm:max-w-[calc(100vw-24px)]" : "sm:max-w-3xl",
          )}
        >
          <SheetHeader className="shrink-0 border-b border-border px-4 py-3 pr-12 text-left">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <SheetTitle>{t("chat.graphTitle")}</SheetTitle>
                <SheetDescription className="text-xs">
                  {t("chat.graphMacro")} / {t("chat.graphMicro")}
                </SheetDescription>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0"
                title={graphExpanded ? t("chat.graphCollapse") : t("chat.graphExpand")}
                onClick={() => setGraphExpanded((value) => !value)}
              >
                {graphExpanded ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
                <span className="sr-only">
                  {graphExpanded ? t("chat.graphCollapse") : t("chat.graphExpand")}
                </span>
              </Button>
            </div>
          </SheetHeader>
          <div className="min-h-0 flex-1">
            <ConversationGraphPanel
              items={items}
              liveGraphEvents={liveGraphEvents}
              selectedTurnId={graphSelectedTurnId}
              onSelectTurn={setGraphSelectedTurnId}
              highlightedServer={graphHighlightedServer}
              onHighlightServer={setGraphHighlightedServer}
              ownerName={graphOwnerName}
            />
          </div>
        </SheetContent>
      </Sheet>
      <div ref={scrollRef} onScroll={onScroll} className="relative z-10 flex-1 overflow-y-auto">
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
                attachments={it.attachments}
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
      </div>

      {showScrollToBottom && (
        <Button
          type="button"
          size="icon"
          className="absolute bottom-24 right-5 z-30 h-11 w-11 rounded-full bg-primary text-primary-foreground shadow-2xl shadow-primary/25 transition-all duration-200 hover:-translate-y-0.5 hover:bg-primary/90"
          onClick={() => scrollToBottom("smooth")}
          aria-label="Aller en bas de la conversation"
        >
          <ArrowDown className="h-4 w-4" />
        </Button>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-4 pb-5 pt-8">
        <div className="pointer-events-auto mx-auto flex max-w-[820px] flex-col items-center gap-3">
          {streaming && searchStatus ? (
            <p className="w-full px-4 text-center text-xs text-muted-foreground">{searchStatus}</p>
          ) : null}
          <div className="group relative w-full">
            <div className="absolute -inset-1 rounded-[2rem] bg-gradient-to-r from-primary/15 via-violet-500/10 to-cyan-400/15 opacity-0 blur-xl transition-all duration-500 group-focus-within:opacity-100" />
            <div className="relative flex min-h-[58px] items-center gap-3 rounded-[2rem] border border-border/70 bg-card/95 px-3 py-2 text-card-foreground shadow-2xl shadow-black/10 ring-1 ring-border/40 transition-all duration-300 focus-within:-translate-y-0.5 focus-within:border-primary/30 focus-within:shadow-primary/10 dark:border-white/10 dark:bg-zinc-950/90 dark:ring-white/5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn(
                  "h-10 w-10 shrink-0 rounded-full text-muted-foreground transition-all duration-200 hover:bg-muted hover:text-foreground dark:hover:bg-white/10 dark:hover:text-white",
                  attachMenuOpen &&
                    "rotate-45 bg-muted text-foreground dark:bg-white/10 dark:text-white",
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
                    onClick={() => imageInputRef.current?.click()}
                  >
                    <Camera className="h-4 w-4 text-violet-300" />
                    <span>Insérer une image</span>
                  </button>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-zinc-100 dark:hover:bg-white/10"
                    onClick={() => spreadsheetInputRef.current?.click()}
                  >
                    <FileText className="h-4 w-4 text-emerald-300" />
                    <span>Insérer un Excel</span>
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
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={onImagePicked}
              />
              <input
                ref={spreadsheetInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                className="hidden"
                onChange={onSpreadsheetPicked}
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
                    {(attachment.type === "screenshot" || attachment.type === "image") &&
                    attachment.previewUrl ? (
                      <img
                        src={attachment.previewUrl}
                        alt={attachment.name}
                        className="h-9 w-12 rounded-xl object-cover ring-1 ring-white/10"
                      />
                    ) : attachment.type === "pdf" ? (
                      <FileText className="h-3.5 w-3.5 shrink-0 text-red-300" />
                    ) : attachment.type === "spreadsheet" ? (
                      <FileText className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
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
  attachments = [],
  streaming,
  userProfile,
}: {
  role: "user" | "assistant";
  content: string;
  attachments?: DisplayAttachment[];
  streaming?: boolean;
  userProfile?: {
    firstName?: string;
    lastName?: string;
    email?: string;
    avatarUrl?: string | null;
  } | null;
}) {
  const isUser = role === "user";
  const [previewAttachment, setPreviewAttachment] = useState<DisplayAttachment | null>(null);
  const initials = isUser
    ? (
        `${userProfile?.firstName?.[0] ?? ""}${userProfile?.lastName?.[0] ?? ""}` ||
        `${userProfile?.email?.[0] ?? "U"}`
      ).toUpperCase()
    : "A";
  return (
    <div className={cn("flex min-w-0 gap-3", isUser && "flex-row-reverse")}>
      {isUser ? (
        <Avatar className="mt-0.5 h-8 w-8 shrink-0 ring-1 ring-white/10">
          <AvatarImage src={userProfile?.avatarUrl ?? ""} alt="Profil utilisateur" />
          <AvatarFallback className="bg-zinc-800 text-[10px] text-zinc-100">
            {initials}
          </AvatarFallback>
        </Avatar>
      ) : (
        <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-900/80 text-zinc-200 ring-1 ring-white/10 dark:bg-zinc-900">
          <Bot className="h-3.5 w-3.5 text-zinc-300" />
        </div>
      )}
      <div
        className={cn(
          "min-w-0 text-[15px] leading-relaxed",
          isUser
            ? "max-w-[min(86%,34rem)] rounded-[1.35rem] rounded-br-md bg-zinc-800 px-4 py-3 text-zinc-50 shadow-[0_1px_0_rgba(255,255,255,0.06)_inset,0_8px_22px_rgba(0,0,0,0.18)] dark:bg-[#303030]"
            : "max-w-[min(92%,46rem)] rounded-2xl rounded-bl-md px-0 py-1 text-foreground shadow-none",
        )}
      >
        {attachments.length > 0 && (
          <div className="mb-2.5 grid gap-2">
            {attachments.map((attachment, index) => (
              <div
                key={`${attachment.name}-${index}`}
                className={cn(
                  "group/image relative overflow-hidden rounded-2xl bg-black/10",
                  isUser ? "border border-white/10" : "border border-white/10 dark:border-white/10",
                )}
              >
                {attachment.type === "image" ? (
                  <>
                    <button
                      type="button"
                      className="block transition-transform hover:scale-[1.01]"
                      title="Agrandir l'image"
                      onClick={() => setPreviewAttachment(attachment)}
                    >
                      <img
                        src={displayAttachmentSrc(attachment)}
                        alt={attachment.name}
                        className="max-h-80 w-full max-w-[420px] object-contain"
                      />
                    </button>
                    <a
                      href={displayAttachmentSrc(attachment)}
                      download={attachment.name}
                      className="absolute right-2 top-2 rounded-full bg-black/60 px-2 py-1 text-[11px] font-medium text-white opacity-0 shadow-lg backdrop-blur transition-opacity group-hover/image:opacity-100"
                    >
                      Télécharger
                    </a>
                  </>
                ) : (
                  <div className="flex min-w-[260px] max-w-[420px] items-center gap-3 p-3">
                    <div
                      className={cn(
                        "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl",
                        attachment.type === "spreadsheet"
                          ? "bg-emerald-500/15 text-emerald-200"
                          : "bg-red-500/15 text-red-200",
                      )}
                    >
                      <FileText className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{attachment.name}</div>
                      <div className="text-xs text-white/60">
                        {attachment.type === "spreadsheet" ? "Fichier Excel joint" : "PDF joint"}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-white/20"
                        onClick={() => setPreviewAttachment(attachment)}
                      >
                        Ouvrir
                      </button>
                      <a
                        href={displayAttachmentSrc(attachment)}
                        download={attachment.name}
                        className="rounded-full bg-black/30 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-black/45"
                      >
                        Télécharger
                      </a>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {previewAttachment && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label="Aperçu de la pièce jointe"
            onClick={() => setPreviewAttachment(null)}
          >
            {previewAttachment.type === "image" ? (
              <img
                src={displayAttachmentSrc(previewAttachment)}
                alt={previewAttachment.name}
                className="max-h-[92vh] max-w-[92vw] object-contain"
                onClick={(e) => e.stopPropagation()}
              />
            ) : previewAttachment.type === "pdf" ? (
              <iframe
                src={displayAttachmentSrc(previewAttachment)}
                title={previewAttachment.name}
                className="h-[92vh] w-[min(92vw,980px)] rounded-none border-0 bg-white"
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <div
                className="flex max-w-[520px] flex-col items-center gap-4 rounded-3xl bg-zinc-950/90 p-8 text-center text-white shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-emerald-500/15 text-emerald-200">
                  <FileText className="h-8 w-8" />
                </div>
                <div>
                  <h3 className="text-lg font-semibold">{previewAttachment.name}</h3>
                  <p className="mt-1 text-sm text-white/65">
                    Aperçu intégré non disponible pour les fichiers Excel. Tu peux le télécharger
                    pour l’ouvrir dans ton tableur.
                  </p>
                </div>
              </div>
            )}
            <a
              href={displayAttachmentSrc(previewAttachment)}
              download={previewAttachment.name}
              className="absolute right-5 top-5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-medium text-white backdrop-blur transition-colors hover:bg-white/25"
              onClick={(e) => e.stopPropagation()}
            >
              Télécharger
            </a>
          </div>
        )}
        {content ? (
          isUser ? (
            <div className="whitespace-pre-wrap text-[15px] leading-relaxed">{content}</div>
          ) : (
            <Markdown>{content}</Markdown>
          )
        ) : streaming ? (
          <div className="flex gap-1.5 py-0.5">
            <span
              className={cn(
                "h-2 w-2 rounded-full animate-bounce",
                isUser ? "bg-white/70" : "bg-muted-foreground/70",
              )}
              style={{ animationDelay: "0ms" }}
            />
            <span
              className={cn(
                "h-2 w-2 rounded-full animate-bounce",
                isUser ? "bg-white/70" : "bg-muted-foreground/70",
              )}
              style={{ animationDelay: "150ms" }}
            />
            <span
              className={cn(
                "h-2 w-2 rounded-full animate-bounce",
                isUser ? "bg-white/70" : "bg-muted-foreground/70",
              )}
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
  const toolIdsReferencedByAssistant = new Set<string>();

  for (const m of msgs) {
    if (m.role !== "assistant") continue;
    const tcs = (m.tool_calls ?? []) as ToolCallMeta[];
    for (const tc of tcs) {
      toolIdsReferencedByAssistant.add(tc.id);
    }
  }

  const parseToolResult = (content: string): unknown => {
    try {
      return JSON.parse(content);
    } catch {
      return content;
    }
  };

  for (const m of msgs) {
    if (m.role === "user") {
      const storedAttachments = getMessageAttachments(m.id);
      items.push({
        type: "message",
        id: m.id,
        role: "user",
        content: userVisibleContent(m.content),
        attachments: storedAttachments,
      });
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
            createdAt: toolMsg?.created_at ?? m.created_at,
          },
        });
      }
    } else if (m.role === "tool" && !toolIdsReferencedByAssistant.has(m.tool_call_id ?? "")) {
      items.push({
        type: "tool",
        id: m.id,
        toolCall: {
          id: m.tool_call_id ?? m.id,
          name: m.tool_name ?? "tool",
          serverName: m.server_name ?? "—",
          arguments: {},
          result: parseToolResult(m.content),
          status: "done",
          createdAt: m.created_at,
        },
      });
    }
  }
  return items;
}
