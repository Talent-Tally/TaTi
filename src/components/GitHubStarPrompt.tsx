import { useEffect, useRef, useState } from "react";
import { Github, Star, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/components/LanguageProvider";

const REPO_OWNER = "Talent-Tally";
const REPO_NAME = "TaTi";
const REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;
const GITHUB_API_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}`;
const STORAGE_KEY = "tati-github-star-prompt-dismissed-at";
const PROMPT_INTERVAL_MS = 60 * 60 * 1000;
const INITIAL_DELAY_MS = 2500;

function formatStars(count: number | null) {
  if (count == null) return "";
  return new Intl.NumberFormat("fr-FR").format(count);
}

export function GitHubStarPrompt() {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  const [stars, setStars] = useState<number | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const loadStars = async () => {
      try {
        const res = await fetch(GITHUB_API_URL, {
          headers: { Accept: "application/vnd.github+json" },
        });
        if (!res.ok) return;
        const data = (await res.json()) as { stargazers_count?: number };
        if (typeof data.stargazers_count === "number") setStars(data.stargazers_count);
      } catch {
        /* Le prompt reste utile même si le compteur GitHub est indisponible. */
      }
    };

    const schedule = () => {
      const lastDismissedAt = Number(localStorage.getItem(STORAGE_KEY) ?? 0);
      const elapsed = Date.now() - lastDismissedAt;
      const delay =
        lastDismissedAt > 0 ? Math.max(PROMPT_INTERVAL_MS - elapsed, 0) : INITIAL_DELAY_MS;
      timerRef.current = window.setTimeout(() => setVisible(true), delay);
    };

    void loadStars();
    schedule();

    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const dismiss = () => {
    localStorage.setItem(STORAGE_KEY, String(Date.now()));
    setVisible(false);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setVisible(true), PROMPT_INTERVAL_MS);
  };

  const openRepo = () => {
    dismiss();
    window.open(REPO_URL, "_blank", "noopener,noreferrer");
  };

  if (!visible) return null;

  return (
    <div className="fixed bottom-5 right-5 z-50 w-[min(21rem,calc(100vw-2rem))] rounded-3xl border border-amber-300/70 bg-card/90 p-4 text-card-foreground shadow-[0_24px_80px_rgba(15,23,42,0.2),inset_0_1px_0_rgba(255,255,255,0.68)] backdrop-blur-2xl dark:border-amber-300/25 dark:bg-zinc-950/88 dark:shadow-[0_28px_90px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.08)]">
      <button
        type="button"
        onClick={dismiss}
        className="absolute right-3 top-3 rounded-full p-1.5 text-muted-foreground transition hover:bg-background/60 hover:text-foreground"
        aria-label="Fermer"
      >
        <X className="h-4 w-4" />
      </button>

      <div className="pr-7">
        <div className="flex items-center gap-2 text-base font-semibold text-amber-600 dark:text-amber-300">
          <span className="flex h-8 w-8 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-500">
            <Star className="h-4 w-4 fill-current" />
          </span>
          {t("github.title")}
        </div>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{t("github.body")}</p>
      </div>

      <div className="mt-4 flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={openRepo}
          className="rounded-2xl border-border/70 bg-background/55 shadow-sm backdrop-blur-xl hover:bg-background/75 dark:border-white/10 dark:bg-white/5"
        >
          <Github className="h-4 w-4" />
          Star
        </Button>
        {stars != null && (
          <div className="rounded-2xl border border-border/70 bg-background/55 px-4 py-2 text-sm font-medium shadow-sm dark:border-white/10 dark:bg-white/5">
            {formatStars(stars)}
          </div>
        )}
      </div>
    </div>
  );
}
