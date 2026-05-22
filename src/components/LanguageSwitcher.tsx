import { cn } from "@/lib/utils";
import { useI18n, type Language } from "@/components/LanguageProvider";

export function LanguageSwitcher({ className }: { className?: string }) {
  const { language, setLanguage, t } = useI18n();
  const options: Array<{ value: Language; label: string }> = [
    { value: "fr", label: t("common.french") },
    { value: "en", label: t("common.english") },
  ];

  return (
    <div
      className={cn(
        "inline-grid grid-cols-2 rounded-2xl border border-border/60 bg-background/45 p-1 text-xs shadow-inner shadow-black/5 dark:border-white/10 dark:bg-black/20",
        className,
      )}
      aria-label={t("common.language")}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => setLanguage(option.value)}
          className={cn(
            "rounded-xl px-3 py-1.5 font-medium transition",
            language === option.value
              ? "bg-primary text-primary-foreground shadow-sm"
              : "text-muted-foreground hover:bg-background/70 hover:text-foreground dark:hover:bg-white/10",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
