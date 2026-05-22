import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { AlertTriangle, Loader2, LockKeyhole, ShieldCheck } from "lucide-react";
import tatiLogo from "@/assets/tati-logo.png";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useI18n } from "@/components/LanguageProvider";

const DATA_SLIDES = [
  {
    title: "Qualité des données",
    subtitle: "Supervise tes pipelines, anomalies et indicateurs en temps réel.",
    image:
      "https://images.pexels.com/photos/669610/pexels-photo-669610.jpeg?auto=compress&cs=tinysrgb&w=1600",
  },
  {
    title: "Pilotage analytique",
    subtitle: "Transforme la donnée brute en décisions opérationnelles.",
    image:
      "https://images.pexels.com/photos/590020/pexels-photo-590020.jpeg?auto=compress&cs=tinysrgb&w=1600",
  },
  {
    title: "Ops et observabilité",
    subtitle: "Centralise logs, incidents et actions depuis une seule interface.",
    image:
      "https://images.pexels.com/photos/3861969/pexels-photo-3861969.jpeg?auto=compress&cs=tinysrgb&w=1600",
  },
];

export function AuthLoginCard({ onSuccess }: { onSuccess: () => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slide, setSlide] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      setSlide((prev) => (prev + 1) % DATA_SLIDES.length);
    }, 3500);
    return () => clearInterval(id);
  }, []);

  const login = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error ?? t("auth.loginImpossible"));
        return;
      }
      onSuccess();
      // Recharge immédiat pour reconstruire tout l'état applicatif (historique, sidebar, settings)
      window.location.assign("/");
    } catch (e) {
      setError(e instanceof Error ? e.message : t("auth.loginImpossible"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-background">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_12%,hsl(var(--primary)/0.18),transparent_32%),radial-gradient(circle_at_82%_22%,rgba(34,211,238,0.16),transparent_30%),radial-gradient(circle_at_48%_78%,rgba(168,85,247,0.14),transparent_38%)] dark:bg-[radial-gradient(circle_at_18%_12%,hsl(var(--primary)/0.24),transparent_32%),radial-gradient(circle_at_82%_22%,rgba(34,211,238,0.18),transparent_30%),radial-gradient(circle_at_48%_78%,rgba(168,85,247,0.2),transparent_38%)]" />
        <div className="absolute left-[8%] top-[18%] h-72 w-72 rounded-full bg-primary/18 blur-3xl dark:bg-primary/14" />
        <div className="absolute right-[10%] top-[28%] h-80 w-80 rounded-full bg-cyan-400/16 blur-3xl dark:bg-cyan-400/12" />
        <div className="absolute inset-x-0 bottom-0 h-2/3 origin-bottom opacity-[0.08] [background-image:linear-gradient(to_right,hsl(var(--foreground))_1px,transparent_1px),linear-gradient(to_bottom,hsl(var(--foreground))_1px,transparent_1px)] [background-size:58px_58px] [mask-image:linear-gradient(to_top,black,transparent_76%)] [transform:perspective(780px)_rotateX(63deg)_translateY(10%)] dark:opacity-[0.13]" />
      </div>

      <div className="relative z-10 grid h-full grid-cols-1 p-4 lg:grid-cols-[430px_1fr] lg:p-6">
        <div className="absolute right-4 top-4 z-20 lg:right-6 lg:top-6">
          <LanguageSwitcher />
        </div>
        <div className="flex h-full items-center justify-center">
          <div className="w-full max-w-[380px] rounded-[2rem] border border-border/65 bg-card/72 p-6 shadow-[0_28px_90px_rgba(15,23,42,0.12),inset_0_1px_0_rgba(255,255,255,0.65)] backdrop-blur-2xl dark:border-white/10 dark:bg-zinc-950/72 dark:shadow-[0_32px_100px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.07)]">
            <div className="flex flex-col items-center text-center">
              <div className="relative">
                <div className="absolute inset-0 rounded-full bg-primary/20 blur-2xl" />
                <div className="relative flex h-28 w-28 items-center justify-center rounded-[2rem] border border-border/60 bg-white/85 shadow-xl shadow-black/5 dark:border-white/10 dark:bg-white/92">
                  <img src={tatiLogo} alt="TaTi" className="h-22 w-22 object-contain" />
                </div>
              </div>
              <div className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                <ShieldCheck className="h-3.5 w-3.5" />
                {t("auth.secureSpace")}
              </div>
              <h2 className="mt-4 text-2xl font-semibold tracking-tight">{t("auth.title")}</h2>
              <p className="mt-2 max-w-[300px] text-sm leading-relaxed text-muted-foreground">
                {t("auth.subtitle")}
              </p>
            </div>

            <div className="mt-8 space-y-4">
              <div className="space-y-2">
                <Label htmlFor="login-email" className="text-xs font-medium text-muted-foreground">
                  {t("auth.email")}
                </Label>
                <Input
                  id="login-email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@exemple.com"
                  autoComplete="username"
                  className="h-11 rounded-2xl border-border/60 bg-background/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] focus-visible:ring-primary/25 dark:border-white/10 dark:bg-black/25"
                />
              </div>
              <div className="space-y-2">
                <Label
                  htmlFor="login-password"
                  className="text-xs font-medium text-muted-foreground"
                >
                  {t("auth.password")}
                </Label>
                <Input
                  id="login-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  className="h-11 rounded-2xl border-border/60 bg-background/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] focus-visible:ring-primary/25 dark:border-white/10 dark:bg-black/25"
                />
              </div>
              {error && (
                <div className="flex items-start gap-2 rounded-2xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
              <Button
                onClick={login}
                disabled={loading || !email || !password}
                className="h-11 w-full rounded-2xl shadow-[0_14px_35px_hsl(var(--primary)/0.22)] transition hover:-translate-y-0.5"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <LockKeyhole className="h-4 w-4" />
                    {t("auth.signIn")}
                  </>
                )}
              </Button>
            </div>

            <div className="mt-6 rounded-2xl border border-border/55 bg-background/35 p-3 text-xs text-muted-foreground dark:border-white/10 dark:bg-white/5">
              {t("auth.requiredNotice")}
            </div>
          </div>
        </div>

        <div className="hidden min-h-0 p-4 lg:block">
          <div className="relative h-full overflow-hidden rounded-[2.25rem] border border-border/60 bg-card/45 shadow-[0_30px_100px_rgba(15,23,42,0.12)] backdrop-blur-xl dark:border-white/10 dark:bg-zinc-950/45 dark:shadow-[0_34px_110px_rgba(0,0,0,0.42)]">
            {DATA_SLIDES.map((s, i) => (
              <div
                key={s.title}
                className="absolute inset-0 transition-opacity duration-700"
                style={{
                  opacity: i === slide ? 1 : 0,
                  backgroundImage: `linear-gradient(120deg, rgba(10,10,18,0.72), rgba(10,10,18,0.28)), url("${s.image}")`,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                }}
              />
            ))}
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_72%_18%,rgba(168,85,247,0.34),transparent_30%),radial-gradient(circle_at_20%_70%,rgba(34,211,238,0.26),transparent_34%)]" />
            <div className="absolute inset-x-0 top-0 p-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/18 bg-white/10 px-3 py-1 text-xs font-medium text-white/90 backdrop-blur-xl">
                Delivery copilot · MCP native
              </div>
            </div>
            <div className="absolute inset-0 flex flex-col justify-end p-8">
              <div className="max-w-2xl rounded-[2rem] border border-white/15 bg-black/28 p-6 text-white shadow-2xl backdrop-blur-xl">
                <h3 className="text-3xl font-semibold tracking-tight">
                  {DATA_SLIDES[slide].title}
                </h3>
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/82">
                  {DATA_SLIDES[slide].subtitle}
                </p>
                <div className="mt-6 grid grid-cols-3 gap-2 text-xs text-white/78">
                  <span className="rounded-2xl border border-white/12 bg-white/10 px-3 py-2">
                    MCP
                  </span>
                  <span className="rounded-2xl border border-white/12 bg-white/10 px-3 py-2">
                    Pulse
                  </span>
                  <span className="rounded-2xl border border-white/12 bg-white/10 px-3 py-2">
                    Multi-LLM
                  </span>
                </div>
                <div className="mt-6 flex items-center gap-2">
                  {DATA_SLIDES.map((_, i) => (
                    <button
                      key={i}
                      onClick={() => setSlide(i)}
                      className={`h-2.5 rounded-full transition-all ${i === slide ? "w-7 bg-primary" : "w-2.5 bg-white/45 hover:bg-white/70"}`}
                      aria-label={`Aller au slide ${i + 1}`}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
