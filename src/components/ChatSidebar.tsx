import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import {
  Pencil,
  Plus,
  Settings,
  Trash2,
  Server,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  Search,
  Activity,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import tatiLogo from "@/assets/tati-logo.png";
import { useAuth } from "@/hooks/use-auth";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "sonner";
import { useI18n } from "@/components/LanguageProvider";

interface Conv {
  id: string;
  title: string;
  updated_at: string;
}

type PulseTotals = {
  connected: number;
  slow: number;
  failed: number;
  idle: number;
};

const SIDEBAR_HEALTH_REFRESH_MS = 30_000;

export function ChatSidebar({
  activeId,
  collapsed = false,
  onToggleCollapse,
}: {
  activeId?: string;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}) {
  const [convs, setConvs] = useState<Conv[]>([]);
  const [serverCount, setServerCount] = useState(0);
  const [pulseTotals, setPulseTotals] = useState<PulseTotals | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Conv | null>(null);
  const [pendingRename, setPendingRename] = useState<Conv | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const navigate = useNavigate();
  const auth = useAuth();
  const { t } = useI18n();

  const load = async () => {
    const { data } = await supabase
      .from("conversations")
      .select("id, title, updated_at")
      .order("updated_at", { ascending: false });
    setConvs(data ?? []);
    try {
      const res = await fetch("/api/mcp/count");
      const json = await res.json();
      setServerCount(Number(json?.count ?? 0));
    } catch {
      setServerCount(0);
    }
    try {
      const res = await fetch("/api/pulse");
      if (!res.ok) throw new Error("Pulse unavailable");
      const json = (await res.json()) as { totals?: Partial<PulseTotals> };
      setPulseTotals({
        connected: Number(json.totals?.connected ?? 0),
        slow: Number(json.totals?.slow ?? 0),
        failed: Number(json.totals?.failed ?? 0),
        idle: Number(json.totals?.idle ?? 0),
      });
    } catch {
      setPulseTotals(null);
    }
  };

  useEffect(() => {
    if (auth.authRequired && !auth.authenticated) {
      setConvs([]);
      setServerCount(0);
      setPulseTotals(null);
      return;
    }
    load();
    const healthTimer = window.setInterval(() => {
      void load();
    }, SIDEBAR_HEALTH_REFRESH_MS);
    const channel = supabase
      .channel("conv-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations" }, load)
      .subscribe();
    return () => {
      window.clearInterval(healthTimer);
      supabase.removeChannel(channel);
    };
  }, [auth.authRequired, auth.authenticated]);

  const newChat = async () => {
    try {
      const res = await fetch("/api/conversations/ensure", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data?.ok || !data?.conversationId) {
        throw new Error(data?.error ?? "Impossible de créer une conversation");
      }
      if (data.reused) {
        toast.message("Tu as déjà un chat vide, on l'a rouvert.");
      }
      navigate({ to: "/c/$id", params: { id: data.conversationId } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Impossible d'ouvrir un chat");
    }
  };

  const openDeleteDialog = (conv: Conv, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setPendingDelete(conv);
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const id = pendingDelete.id;
    await supabase.from("conversations").delete().eq("id", id);
    if (activeId === id) navigate({ to: "/" });
    setPendingDelete(null);
  };

  const renameConv = async (c: Conv, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setPendingRename(c);
    setRenameValue(c.title);
  };

  const confirmRename = async () => {
    if (!pendingRename) return;
    const title = renameValue.trim();
    if (!title || title === pendingRename.title) {
      setPendingRename(null);
      return;
    }
    await supabase.from("conversations").update({ title }).eq("id", pendingRename.id);
    setPendingRename(null);
  };

  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    // Recharge immédiat pour vider l'état courant et recharger les données anonymes/auth
    window.location.assign("/");
  };

  const displayName =
    auth.user && `${auth.user.first_name ?? ""} ${auth.user.last_name ?? ""}`.trim()
      ? `${auth.user.first_name ?? ""} ${auth.user.last_name ?? ""}`.trim()
      : (auth.user?.email ?? "");
  const visibleConvs = convs.filter((conv) =>
    conv.title.toLowerCase().includes(searchQuery.trim().toLowerCase()),
  );

  return (
    <aside
      className={cn(
        "relative flex h-screen shrink-0 flex-col overflow-hidden border-r border-zinc-200/80 bg-white/88 text-zinc-900 shadow-2xl shadow-black/10 transition-[width] duration-200 dark:border-white/10 dark:bg-zinc-950 dark:text-zinc-100 dark:shadow-black/30",
        collapsed ? "w-16" : "w-64",
      )}
    >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_16%_10%,hsl(var(--primary)/0.12),transparent_34%),radial-gradient(circle_at_90%_28%,rgba(34,211,238,0.1),transparent_30%),linear-gradient(180deg,rgba(255,255,255,0.9),transparent_40%)] dark:bg-[radial-gradient(circle_at_16%_10%,hsl(var(--primary)/0.18),transparent_34%),radial-gradient(circle_at_90%_28%,rgba(34,211,238,0.14),transparent_30%),linear-gradient(180deg,rgba(255,255,255,0.04),transparent_28%)]" />

      <div className="relative z-10 border-b border-zinc-200/80 p-3 dark:border-white/10">
        <div className="flex items-center justify-between mb-3">
          <Link
            to="/"
            className={cn(
              "flex items-center min-w-0",
              collapsed ? "justify-center w-full" : "gap-2",
            )}
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-white shadow-lg shadow-black/10 ring-1 ring-zinc-200 dark:shadow-black/20 dark:ring-white/20">
              <img src={tatiLogo} alt="TaTi logo" className="h-7 w-7 object-contain" />
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold tracking-tight text-zinc-950 dark:text-white">
                  TaTi
                </div>
                <div className="truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                  Talent Artificial Tally Intelligence
                </div>
              </div>
            )}
          </Link>
          {!collapsed && (
            <div className="flex items-center gap-1">
              {onToggleCollapse && (
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-zinc-500 transition-colors hover:bg-zinc-900/5 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
                  title="Réduire la barre latérale"
                  aria-label="Réduire la barre latérale"
                >
                  <PanelLeftClose className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
        </div>
        {collapsed ? (
          <div className="flex justify-center">
            <Button
              onClick={newChat}
              size="icon"
              className="h-9 w-9 rounded-2xl bg-zinc-900/7 text-zinc-900 shadow-lg shadow-black/10 hover:bg-zinc-900/10 dark:bg-white/10 dark:text-white dark:shadow-black/20 dark:hover:bg-white/15"
              title={t("sidebar.newChat")}
              aria-label={t("sidebar.newChat")}
            >
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <Button
            onClick={newChat}
            className="h-9 w-full rounded-2xl border-0 bg-zinc-900/7 text-zinc-900 shadow-lg shadow-black/10 ring-0 transition-all hover:-translate-y-0.5 hover:bg-zinc-900/10 dark:bg-white/10 dark:text-white dark:shadow-black/20 dark:hover:bg-white/15"
            size="sm"
          >
            <Plus className="h-4 w-4 mr-1" /> {t("sidebar.newChat")}
          </Button>
        )}
        {!collapsed && (
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("sidebar.searchPlaceholder")}
              className="h-9 rounded-2xl border-zinc-200 bg-white/70 pl-9 text-xs text-zinc-900 shadow-inner shadow-black/5 placeholder:text-zinc-400 focus-visible:ring-primary/30 dark:border-white/10 dark:bg-black/20 dark:text-zinc-100 dark:shadow-black/20 dark:placeholder:text-zinc-500"
            />
          </div>
        )}
      </div>

      <div className="relative z-10 flex-1 space-y-0.5 overflow-y-auto px-2 py-2 [scrollbar-color:rgba(113,113,122,0.35)_transparent] [scrollbar-width:thin]">
        {convs.length === 0 &&
          (!collapsed ? (
            <div className="rounded-2xl border border-zinc-200 bg-white/60 p-3 text-center text-xs text-zinc-500 dark:border-white/10 dark:bg-white/[0.03]">
              {t("sidebar.noConversation")}
            </div>
          ) : null)}
        {convs.length > 0 && visibleConvs.length === 0 && !collapsed && (
          <div className="rounded-2xl border border-zinc-200 bg-white/60 p-3 text-center text-xs text-zinc-500 dark:border-white/10 dark:bg-white/[0.03]">
            {t("sidebar.noChatFound")}
          </div>
        )}
        {visibleConvs.map((c) => (
          <Link
            key={c.id}
            to="/c/$id"
            params={{ id: c.id }}
            className={cn(
              "group flex items-center rounded-xl px-2.5 py-1.5 text-sm text-zinc-600 transition-all hover:bg-zinc-900/6 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/10 dark:hover:text-white",
              collapsed ? "justify-center" : "gap-2",
              activeId === c.id &&
                "bg-zinc-900/10 text-zinc-950 shadow-lg shadow-black/10 ring-1 ring-zinc-200 dark:bg-white/14 dark:text-white dark:shadow-black/20 dark:ring-white/10",
            )}
            title={collapsed ? c.title : undefined}
          >
            {!collapsed && <span className="truncate flex-1">{c.title}</span>}
            {!collapsed && (
              <button
                onClick={(e) => renameConv(c, e)}
                className="rounded-lg p-1 text-zinc-400 opacity-0 transition hover:bg-zinc-900/8 hover:text-zinc-950 group-hover:opacity-100 dark:text-zinc-500 dark:hover:bg-white/10 dark:hover:text-white"
                aria-label="Renommer"
              >
                <Pencil className="h-3 w-3" />
              </button>
            )}
            {!collapsed && (
              <button
                onClick={(e) => openDeleteDialog(c, e)}
                className="rounded-lg p-1 text-zinc-400 opacity-0 transition hover:bg-red-500/10 hover:text-red-600 group-hover:opacity-100 dark:text-zinc-500 dark:hover:bg-red-500/15 dark:hover:text-red-300"
                aria-label="Supprimer"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </Link>
        ))}
      </div>

      <div className="relative z-10 space-y-1 border-t border-zinc-200/80 bg-white/55 p-2 backdrop-blur-xl dark:border-white/10 dark:bg-black/15">
        {auth.authRequired && auth.user && !collapsed && (
          <div className="flex min-w-0 items-center gap-2 rounded-2xl px-2 py-2">
            <Avatar className="h-7 w-7 ring-1 ring-zinc-200 dark:ring-white/10">
              <AvatarImage src={auth.user.avatar_url ?? ""} alt={displayName} />
              <AvatarFallback className="bg-zinc-900/8 text-[10px] text-zinc-900 dark:bg-white/10 dark:text-white">
                {(auth.user.first_name?.[0] ?? auth.user.email[0] ?? "U").toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
              {displayName}
            </div>
          </div>
        )}
        <div
          className={cn(
            "rounded-2xl px-2 py-1.5 text-xs text-zinc-500 dark:text-zinc-500",
            collapsed ? "flex justify-center" : "flex items-center gap-2",
          )}
          title={
            collapsed
              ? `${serverCount} serveur${serverCount > 1 ? "s" : ""} MCP actif${serverCount > 1 ? "s" : ""}`
              : undefined
          }
        >
          <Server className="h-3.5 w-3.5" />
          {!collapsed && `${serverCount} ${t("sidebar.activeMcpServers")}`}
        </div>
        {pulseTotals && (
          <a
            href="/settings#pulse"
            className={cn(
              "rounded-2xl px-2 py-1.5 text-xs text-zinc-500 transition-colors hover:bg-zinc-900/6 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white",
              collapsed ? "flex justify-center" : "flex items-center gap-2",
            )}
            title={
              collapsed
                ? `${t("sidebar.pulseHealth")} · ${pulseTotals.connected} ${t("sidebar.ok")} · ${pulseTotals.slow} ${t("sidebar.slow")} · ${pulseTotals.failed} ${t("sidebar.failed")}`
                : undefined
            }
          >
            <Activity className="h-3.5 w-3.5" />
            {!collapsed && (
              <span className="truncate">
                {pulseTotals.connected} {t("sidebar.ok")} · {pulseTotals.slow} {t("sidebar.slow")} ·{" "}
                <span className={pulseTotals.failed > 0 ? "text-red-500" : undefined}>
                  {pulseTotals.failed} {t("sidebar.failed")}
                </span>
              </span>
            )}
          </a>
        )}
        <Link
          to="/settings"
          className={cn(
            "rounded-2xl px-2 py-1.5 text-sm text-zinc-600 transition-colors hover:bg-zinc-900/6 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white",
            collapsed ? "flex justify-center" : "flex items-center gap-2",
          )}
          title={collapsed ? t("sidebar.settings") : undefined}
        >
          <Settings className="h-4 w-4" />
          {!collapsed && t("sidebar.settings")}
        </Link>
        {auth.authRequired && auth.user && (
          <button
            onClick={() => setLogoutConfirmOpen(true)}
            className={cn(
              "w-full rounded-2xl px-2 py-1.5 text-sm text-zinc-500 transition-colors hover:bg-zinc-900/6 hover:text-zinc-950 dark:hover:bg-white/10 dark:hover:text-white",
              collapsed ? "flex justify-center" : "flex items-center gap-2 text-left",
            )}
            title={collapsed ? t("sidebar.logout") : undefined}
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-zinc-900/7 text-zinc-600 dark:bg-white/10 dark:text-zinc-300">
              <LogOut className="h-3.5 w-3.5" />
            </span>
            {!collapsed && t("sidebar.logout")}
          </button>
        )}
        {collapsed && onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="flex w-full justify-center rounded-2xl px-2 py-1.5 text-sm text-zinc-500 transition-colors hover:bg-zinc-900/6 hover:text-zinc-950 dark:hover:bg-white/10 dark:hover:text-white"
            title="Agrandir la barre latérale"
            aria-label="Agrandir la barre latérale"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        )}
      </div>

      <AlertDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => !open && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer cette conversation ?</AlertDialogTitle>
            <AlertDialogDescription>
              Cette action est definitive. La conversation
              {pendingDelete ? ` "${pendingDelete.title}"` : ""} sera supprimee.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={confirmDelete}
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={logoutConfirmOpen} onOpenChange={setLogoutConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Se déconnecter ?</AlertDialogTitle>
            <AlertDialogDescription>
              Veux-tu vraiment te déconnecter de cette session ?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void logout()}>
              {t("sidebar.logout")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={Boolean(pendingRename)}
        onOpenChange={(open) => !open && setPendingRename(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Renommer la conversation</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void confirmRename();
            }}
            autoFocus
            maxLength={120}
            placeholder="Nouveau nom"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingRename(null)}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void confirmRename()} disabled={!renameValue.trim()}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
