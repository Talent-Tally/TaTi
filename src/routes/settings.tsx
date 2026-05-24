import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ChatSidebar } from "@/components/ChatSidebar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LlmProvidersSettings } from "@/components/settings/LlmProvidersSettings";
import { McpServersSettings } from "@/components/settings/McpServersSettings";
import { GettingStarted } from "@/components/settings/GettingStarted";
import { useAuth } from "@/hooks/use-auth";
import { AuthLoginCard } from "@/components/AuthLoginCard";
import { UserManagementSettings } from "@/components/settings/UserManagementSettings";
import { AccountSettings } from "@/components/settings/AccountSettings";
import { PulseSettings } from "@/components/settings/PulseSettings";
import { useSidebarVisibility } from "@/hooks/use-sidebar-visibility";
import { useI18n } from "@/components/LanguageProvider";

function SettingsBackground() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_12%,hsl(var(--primary)/0.2),transparent_32%),radial-gradient(circle_at_82%_24%,rgba(34,211,238,0.18),transparent_30%),radial-gradient(circle_at_45%_72%,rgba(168,85,247,0.14),transparent_38%)] dark:bg-[radial-gradient(circle_at_18%_12%,hsl(var(--primary)/0.22),transparent_32%),radial-gradient(circle_at_82%_24%,rgba(34,211,238,0.18),transparent_30%),radial-gradient(circle_at_45%_72%,rgba(168,85,247,0.18),transparent_38%)]" />
      <div className="absolute left-[52%] top-16 h-72 w-72 rounded-full bg-primary/18 blur-3xl dark:bg-primary/16" />
      <div className="absolute right-[8%] top-[34%] h-72 w-72 rounded-full bg-cyan-400/18 blur-3xl dark:bg-cyan-400/14" />
      <div className="absolute -left-20 bottom-10 h-80 w-80 rounded-full bg-violet-500/18 blur-3xl dark:bg-violet-500/14" />
      <div className="absolute inset-x-0 bottom-0 h-2/3 origin-bottom opacity-[0.08] [background-image:linear-gradient(to_right,hsl(var(--foreground))_1px,transparent_1px),linear-gradient(to_bottom,hsl(var(--foreground))_1px,transparent_1px)] [background-size:58px_58px] [mask-image:linear-gradient(to_top,black,transparent_76%)] [transform:perspective(780px)_rotateX(63deg)_translateY(10%)] dark:opacity-[0.13]" />
    </div>
  );
}

function SettingsScopedStyles() {
  return (
    <style>{`
      .settings-scope [class*="bg-card"] {
        border-color: rgb(15 23 42 / 0.12);
        background: rgb(255 255 255 / 0.68);
        box-shadow: 0 18px 55px rgb(15 23 42 / 0.07), inset 0 1px 0 rgb(255 255 255 / 0.7);
        backdrop-filter: blur(18px);
      }
      .dark .settings-scope [class*="bg-card"] {
        background: rgb(10 10 12 / 0.72);
        border-color: rgb(255 255 255 / 0.1);
        box-shadow: 0 18px 55px rgb(0 0 0 / 0.34), inset 0 1px 0 rgb(255 255 255 / 0.06);
      }
      .settings-scope input,
      .settings-scope textarea,
      .settings-scope [role="combobox"] {
        border-radius: 1rem;
        border-color: rgb(15 23 42 / 0.18);
        background: rgb(255 255 255 / 0.58);
        box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.65);
      }
      .dark .settings-scope input,
      .dark .settings-scope textarea,
      .dark .settings-scope [role="combobox"] {
        border-color: rgb(255 255 255 / 0.1);
        background: rgb(0 0 0 / 0.22);
      }
      .settings-scope pre {
        border: 1px solid hsl(var(--border) / 0.55);
        border-radius: 1rem;
        background: rgb(12 12 14 / 0.9);
        color: rgb(244 244 245);
        box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.06);
      }
      .settings-scope code:not(pre code) {
        border-radius: 0.5rem;
      }
    `}</style>
  );
}

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
  head: () => ({
    meta: [{ title: "Paramètres — TaTi" }],
  }),
});

function SettingsPage() {
  const auth = useAuth();
  const isMemberOnly = Boolean(auth.authRequired && auth.user && auth.user.role !== "admin");
  const sidebar = useSidebarVisibility();
  const canShowSidebar = !(auth.authRequired && !auth.loading && !auth.authenticated);
  const { t } = useI18n();
  const canManageSettings = !auth.authRequired || auth.user?.role === "admin";
  const defaultTab = canManageSettings ? "providers" : "account";
  const [activeTab, setActiveTab] = useState(defaultTab);

  useEffect(() => {
    const syncTabFromHash = () => {
      if (window.location.hash === "#pulse" && canManageSettings) {
        setActiveTab("pulse");
      } else if (!activeTab) {
        setActiveTab(defaultTab);
      }
    };

    syncTabFromHash();
    window.addEventListener("hashchange", syncTabFromHash);
    return () => window.removeEventListener("hashchange", syncTabFromHash);
  }, [activeTab, canManageSettings, defaultTab]);

  const changeTab = (value: string) => {
    setActiveTab(value);
    if (value === "pulse") {
      window.history.replaceState(null, "", "#pulse");
    } else if (window.location.hash === "#pulse") {
      window.history.replaceState(null, "", window.location.pathname);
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
          <main className="settings-scope relative flex-1 overflow-hidden">
            <SettingsBackground />
            <SettingsScopedStyles />
            <div className="relative z-10 h-full overflow-y-auto">
              {auth.authRequired && !auth.loading && !auth.authenticated ? (
                <div className="h-full">
                  <AuthLoginCard onSuccess={() => void auth.refresh()} />
                </div>
              ) : (
                <div className="mx-auto max-w-5xl p-6 lg:p-8">
                  <div className="mb-6 rounded-[2rem] border border-border/60 bg-card/70 p-5 shadow-2xl shadow-black/10 backdrop-blur-xl dark:border-white/10 dark:bg-zinc-950/70">
                    <p className="mb-2 text-xs font-medium uppercase tracking-[0.22em] text-muted-foreground">
                      {t("settings.kicker")}
                    </p>
                    <h1 className="mb-1 text-3xl font-semibold tracking-tight">
                      {t("settings.title")}
                    </h1>
                    {isMemberOnly ? (
                      <p className="text-sm text-muted-foreground">
                        {t("settings.memberSubtitle")}
                      </p>
                    ) : (
                      <p className="text-sm text-muted-foreground">{t("settings.adminSubtitle")}</p>
                    )}
                  </div>
                  {isMemberOnly ? (
                    <AccountSettings
                      currentProfile={auth.user!}
                      onProfileUpdated={() => {
                        void auth.refresh();
                      }}
                    />
                  ) : (
                    <Tabs value={activeTab} onValueChange={changeTab}>
                      <TabsList className="h-auto flex-wrap justify-start gap-1 rounded-2xl border border-border/60 bg-card/70 p-1.5 shadow-lg shadow-black/5 backdrop-blur-xl dark:border-white/10 dark:bg-zinc-950/70">
                        {(!auth.authRequired || auth.user?.role === "admin") && (
                          <TabsTrigger
                            value="providers"
                            className="rounded-xl data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                          >
                            {t("settings.providers")}
                          </TabsTrigger>
                        )}
                        {(!auth.authRequired || auth.user?.role === "admin") && (
                          <TabsTrigger
                            value="mcp"
                            className="rounded-xl data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                          >
                            {t("settings.mcpServers")}
                          </TabsTrigger>
                        )}
                        {auth.authRequired && auth.user && (
                          <TabsTrigger
                            value="account"
                            className="rounded-xl data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                          >
                            {t("settings.account")}
                          </TabsTrigger>
                        )}
                        {auth.authRequired && auth.user?.role === "admin" && (
                          <TabsTrigger
                            value="users"
                            className="rounded-xl data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                          >
                            {t("settings.users")}
                          </TabsTrigger>
                        )}
                        {(!auth.authRequired || auth.user?.role === "admin") && (
                          <TabsTrigger
                            value="pulse"
                            className="rounded-xl data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                          >
                            Pulse
                          </TabsTrigger>
                        )}
                        <TabsTrigger
                          value="guide"
                          className="rounded-xl data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                        >
                          {t("settings.quickStart")}
                        </TabsTrigger>
                      </TabsList>
                      {(!auth.authRequired || auth.user?.role === "admin") && (
                        <TabsContent value="providers" className="mt-4">
                          <LlmProvidersSettings />
                        </TabsContent>
                      )}
                      {(!auth.authRequired || auth.user?.role === "admin") && (
                        <TabsContent value="mcp" className="mt-4">
                          <McpServersSettings />
                        </TabsContent>
                      )}
                      {auth.authRequired && auth.user && (
                        <TabsContent value="account" className="mt-4">
                          <AccountSettings
                            currentProfile={auth.user}
                            onProfileUpdated={() => {
                              void auth.refresh();
                            }}
                          />
                        </TabsContent>
                      )}
                      {auth.authRequired && auth.user?.role === "admin" && (
                        <TabsContent value="users" className="mt-4">
                          <UserManagementSettings />
                        </TabsContent>
                      )}
                      {(!auth.authRequired || auth.user?.role === "admin") && (
                        <TabsContent value="pulse" className="mt-4">
                          <PulseSettings />
                        </TabsContent>
                      )}
                      <TabsContent value="guide" className="mt-4">
                        <GettingStarted />
                      </TabsContent>
                    </Tabs>
                  )}
                </div>
              )}
            </div>
          </main>
        </>
      )}
    </div>
  );
}
