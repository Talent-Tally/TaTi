import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ChatSidebar } from "@/components/ChatSidebar";
import { Button } from "@/components/ui/button";
import { MessageSquarePlus, Server, Settings } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useAuth } from "@/hooks/use-auth";
import { AuthLoginCard } from "@/components/AuthLoginCard";
import { useSidebarVisibility } from "@/hooks/use-sidebar-visibility";
import { toast } from "sonner";
import { useI18n } from "@/components/LanguageProvider";

export const Route = createFileRoute("/")({
  component: Index,
  head: () => ({
    meta: [
      { title: "Chat" },
      {
        name: "description",
        content: "Interface de chat self-hosted connectée à des serveurs MCP.",
      },
    ],
  }),
});

function Index() {
  const navigate = useNavigate();
  const auth = useAuth();
  const sidebar = useSidebarVisibility();
  const { t } = useI18n();
  const canShowSidebar = !(auth.authRequired && !auth.loading && !auth.authenticated);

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

  return (
    <div className="flex h-screen bg-background">
      {auth.loading ? (
        <main className="flex-1 flex items-center justify-center">
          <div className="text-sm text-muted-foreground">{t("common.loadingSession")}</div>
        </main>
      ) : (
        <>
          {canShowSidebar && (
            <ChatSidebar collapsed={!sidebar.visible} onToggleCollapse={sidebar.toggle} />
          )}
          <main className="flex-1 relative overflow-hidden">
            {auth.authRequired && !auth.loading && !auth.authenticated ? (
              <div className="h-full">
                <AuthLoginCard onSuccess={() => void auth.refresh()} />
              </div>
            ) : (
              <>
                <HomeBackground3d />
                <div className="relative z-10 h-full flex items-center justify-center p-6">
                  <div className="max-w-3xl rounded-[2.25rem] border border-border/60 bg-card/48 p-6 text-center shadow-[0_30px_100px_rgba(15,23,42,0.1),inset_0_1px_0_rgba(255,255,255,0.58)] backdrop-blur-2xl dark:border-white/10 dark:bg-zinc-950/48 dark:shadow-[0_34px_110px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.07)] md:p-9">
                    <div className="space-y-4">
                      <div className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-background/45 backdrop-blur-xl px-3 py-1 text-xs text-muted-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] dark:border-white/10 dark:bg-white/5">
                        <span className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
                        {t("home.badge")}
                      </div>
                      <h1 className="text-4xl md:text-6xl font-bold tracking-tight">
                        {t("home.titlePrefix")}{" "}
                        <span
                          className="bg-clip-text text-transparent"
                          style={{ backgroundImage: "var(--gradient-primary)" }}
                        >
                          {t("home.titleHighlight")}
                        </span>
                      </h1>
                      <p className="text-muted-foreground text-base md:text-lg max-w-2xl mx-auto leading-relaxed">
                        {t("home.subtitle")}
                      </p>
                    </div>

                    <div className="flex flex-col gap-3 justify-center sm:flex-row">
                      <Button
                        onClick={newChat}
                        size="lg"
                        className="rounded-2xl shadow-[0_16px_40px_hsl(var(--primary)/0.24)] transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-elegant)]"
                      >
                        <MessageSquarePlus className="h-4 w-4 mr-2" />
                        {t("home.startChat")}
                      </Button>
                      <Button
                        asChild
                        variant="outline"
                        size="lg"
                        className="rounded-2xl border-border/60 bg-background/40 backdrop-blur-xl hover:bg-background/60 dark:border-white/10 dark:bg-white/5"
                      >
                        <Link to="/settings">
                          <Settings className="h-4 w-4 mr-2" />
                          {t("home.configure")}
                        </Link>
                      </Button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-left mt-10">
                      <FeatureCard
                        icon={<Server className="h-4 w-4" />}
                        title={t("home.featureMcpTitle")}
                        text={t("home.featureMcpText")}
                      />
                      <FeatureCard
                        icon={<MessageSquarePlus className="h-4 w-4" />}
                        title={t("home.featureLlmTitle")}
                        text={t("home.featureLlmText")}
                      />
                      <FeatureCard
                        icon={<Settings className="h-4 w-4" />}
                        title={t("home.featureSelfHostedTitle")}
                        text={t("home.featureSelfHostedText")}
                      />
                    </div>
                  </div>
                </div>
              </>
            )}
          </main>
        </>
      )}
    </div>
  );
}

function HomeBackground3d() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_14%,hsl(var(--primary)/0.24),transparent_30%),radial-gradient(circle_at_82%_22%,rgba(34,211,238,0.2),transparent_29%),radial-gradient(circle_at_50%_82%,rgba(168,85,247,0.18),transparent_36%)] dark:bg-[radial-gradient(circle_at_18%_14%,hsl(var(--primary)/0.28),transparent_30%),radial-gradient(circle_at_82%_22%,rgba(34,211,238,0.2),transparent_29%),radial-gradient(circle_at_50%_82%,rgba(168,85,247,0.24),transparent_36%)]" />
      <div className="absolute left-[10%] top-[22%] h-80 w-80 rounded-full bg-primary/18 blur-3xl dark:bg-primary/16" />
      <div className="absolute right-[12%] top-[26%] h-96 w-96 rounded-full bg-cyan-400/18 blur-3xl dark:bg-cyan-400/14" />
      <div className="absolute bottom-[8%] left-[42%] h-72 w-72 rounded-full bg-violet-500/18 blur-3xl dark:bg-violet-500/14" />
      <div className="absolute left-1/2 top-1/2 h-[38rem] w-[38rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-foreground/10 opacity-50 [transform:translate(-50%,-50%)_rotateX(62deg)] dark:border-white/10" />
      <div className="absolute left-1/2 top-1/2 h-[26rem] w-[26rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-primary/20 opacity-70 [transform:translate(-50%,-50%)_rotateX(62deg)]" />
      <div className="absolute inset-x-0 bottom-0 h-2/3 origin-bottom opacity-[0.08] [background-image:linear-gradient(to_right,hsl(var(--foreground))_1px,transparent_1px),linear-gradient(to_bottom,hsl(var(--foreground))_1px,transparent_1px)] [background-size:58px_58px] [mask-image:linear-gradient(to_top,black,transparent_76%)] [transform:perspective(780px)_rotateX(63deg)_translateY(10%)] dark:opacity-[0.13]" />
    </div>
  );
}

function FeatureCard({
  icon,
  title,
  text,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card/55 p-4 shadow-[0_18px_55px_rgba(15,23,42,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] backdrop-blur-xl transition hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/70 dark:border-white/10 dark:bg-zinc-950/45 dark:shadow-[0_18px_55px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.06)]">
      <div className="flex items-center gap-2 mb-1.5 text-foreground">
        <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-primary/20 bg-primary/12 text-primary shadow-inner">
          {icon}
        </span>
        <h3 className="text-sm font-semibold">{title}</h3>
      </div>
      <p className="text-xs text-muted-foreground leading-relaxed">{text}</p>
    </div>
  );
}
