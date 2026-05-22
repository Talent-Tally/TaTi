import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Loader2, Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/ThemeProvider";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useI18n } from "@/components/LanguageProvider";

export function AccountSettings({
  currentProfile,
  onProfileUpdated,
}: {
  currentProfile: {
    email: string;
    first_name?: string;
    last_name?: string;
    avatar_url?: string | null;
  };
  onProfileUpdated: (next: {
    email: string;
    first_name?: string;
    last_name?: string;
    avatar_url?: string | null;
  }) => void;
}) {
  const { theme, setTheme } = useTheme();
  const { t } = useI18n();
  const [email, setEmail] = useState(currentProfile.email);
  const [firstName, setFirstName] = useState(currentProfile.first_name ?? "");
  const [lastName, setLastName] = useState(currentProfile.last_name ?? "");
  const [avatarUrl, setAvatarUrl] = useState(currentProfile.avatar_url ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          firstName,
          lastName,
          avatarUrl: avatarUrl || null,
          currentPassword: currentPassword || undefined,
          newPassword: newPassword || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) throw new Error(data?.error ?? "Mise à jour impossible");
      toast.success(t("account.profileUpdated"));
      onProfileUpdated({
        email: data.user?.email ?? email.trim(),
        first_name: data.user?.first_name ?? firstName,
        last_name: data.user?.last_name ?? lastName,
        avatar_url: data.user?.avatar_url ?? (avatarUrl || null),
      });
      setCurrentPassword("");
      setNewPassword("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Mise à jour impossible");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-4 space-y-3">
      <h3 className="text-sm font-semibold">{t("account.title")}</h3>
      <div className="space-y-1.5">
        <Label htmlFor="account-email">Email</Label>
        <Input id="account-email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="account-first-name">{t("account.firstName")}</Label>
          <Input
            id="account-first-name"
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="account-last-name">{t("account.lastName")}</Label>
          <Input
            id="account-last-name"
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="account-avatar-url">{t("account.avatarUrl")}</Label>
        <Input
          id="account-avatar-url"
          value={avatarUrl}
          onChange={(e) => setAvatarUrl(e.target.value)}
          placeholder="https://..."
        />
      </div>
      <div className="space-y-1.5">
        <Label>{t("account.appearance")}</Label>
        <div className="flex items-center justify-between rounded-2xl border border-border/60 bg-background/40 px-3 py-2.5 shadow-inner shadow-black/5 dark:border-white/10 dark:bg-black/20">
          <div className="flex items-center gap-2 text-sm">
            {theme === "dark" ? (
              <>
                <Moon className="h-4 w-4" />
                {t("account.dark")}
              </>
            ) : (
              <>
                <Sun className="h-4 w-4" />
                {t("account.light")}
              </>
            )}
          </div>
          <Switch
            checked={theme === "dark"}
            onCheckedChange={(checked) => setTheme(checked ? "dark" : "light")}
            aria-label="Basculer entre thème clair et sombre"
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label>{t("common.language")}</Label>
        <div className="flex items-center justify-between rounded-2xl border border-border/60 bg-background/40 px-3 py-2.5 shadow-inner shadow-black/5 dark:border-white/10 dark:bg-black/20">
          <span className="text-sm text-muted-foreground">{t("common.language")}</span>
          <LanguageSwitcher />
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="account-current-password">{t("account.currentPassword")}</Label>
          <Input
            id="account-current-password"
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder={t("account.currentPasswordPlaceholder")}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="account-new-password">{t("account.newPassword")}</Label>
          <Input
            id="account-new-password"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder={t("account.newPasswordPlaceholder")}
          />
        </div>
      </div>
      <Button onClick={save} disabled={saving || !email.trim()}>
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : t("common.save")}
      </Button>
    </Card>
  );
}
