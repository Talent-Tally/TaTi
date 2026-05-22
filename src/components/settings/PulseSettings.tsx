import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  BrainCircuit,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useI18n } from "@/components/LanguageProvider";

type PulseStatus = "connected" | "idle" | "slow" | "failed";

type PulsePoint = {
  connector_type: "mcp" | "llm";
  connector_id: string;
  name: string;
  status: PulseStatus;
  ok: boolean;
  latency_ms: number | null;
  error_message: string | null;
  checked_at: string;
};

type PulseConnector = PulsePoint & {
  history: PulsePoint[];
  diagnostic: string;
  suggestions: string[];
};

type PulseResponse = {
  ok: boolean;
  checkedAt: string;
  connectors: PulseConnector[];
  totals: Record<PulseStatus, number>;
  error?: string;
};

function statusLabel(status: PulseStatus) {
  const labels: Record<PulseStatus, string> = {
    connected: "Connecté",
    idle: "Idle",
    slow: "Lent",
    failed: "Échec",
  };
  return labels[status];
}

function statusClass(status: PulseStatus) {
  const classes: Record<PulseStatus, string> = {
    connected: "bg-emerald-500/12 text-emerald-700 border-emerald-500/25 dark:text-emerald-300",
    idle: "bg-zinc-500/10 text-zinc-600 border-zinc-500/20 dark:text-zinc-300",
    slow: "bg-amber-500/12 text-amber-700 border-amber-500/25 dark:text-amber-300",
    failed: "bg-red-500/12 text-red-700 border-red-500/25 dark:text-red-300",
  };
  return classes[status];
}

function statusGraphColor(status: PulseStatus) {
  const colors: Record<PulseStatus, string> = {
    connected: "#10b981",
    failed: "#ef4444",
    slow: "#f59e0b",
    idle: "#71717a",
  };
  return colors[status];
}

function Sparkline({ points }: { points: PulsePoint[] }) {
  if (points.length === 0) {
    return <div className="h-14 rounded-xl bg-background/30" />;
  }

  const latencies = points.map((p) => p.latency_ms ?? 0);
  const max = Math.max(...latencies, 1);
  const coords = latencies.map((value, index) => {
    const x = points.length <= 1 ? 0 : (index / (points.length - 1)) * 100;
    const y = 31 - (value / max) * 25;
    return `${x},${y}`;
  });
  const latestStatus = points.at(-1)?.status ?? "idle";
  const segmentWidth = points.length <= 1 ? 100 : 100 / points.length;

  return (
    <svg viewBox="0 0 100 42" className="h-14 w-full overflow-visible">
      <line
        x1="0"
        x2="100"
        y1="32.5"
        y2="32.5"
        className="stroke-foreground/10"
        strokeWidth="0.5"
      />
      <polyline
        points={coords.join(" ")}
        fill="none"
        stroke={statusGraphColor(latestStatus)}
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        opacity="0.95"
      />
      {points.map((point, index) => (
        <rect
          key={`${point.checked_at}-${index}`}
          x={index * segmentWidth}
          y="37"
          width={Math.max(segmentWidth - 0.7, 1)}
          height="3"
          rx="1.5"
          fill={statusGraphColor(point.status)}
          opacity="0.78"
        />
      ))}
    </svg>
  );
}

function StatusIcon({ status }: { status: PulseStatus }) {
  if (status === "failed") return <AlertTriangle className="h-4 w-4 text-red-500" />;
  if (status === "slow") return <Zap className="h-4 w-4 text-amber-500" />;
  if (status === "idle") return <Activity className="h-4 w-4 text-zinc-500" />;
  return <CheckCircle2 className="h-4 w-4 text-emerald-500" />;
}

function StatusBadge({ status }: { status: PulseStatus }) {
  if (status === "connected") {
    return (
      <span
        title="Connecteur certifié actif"
        className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-400/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_0_18px_rgba(16,185,129,0.16)] dark:border-emerald-300/25 dark:bg-emerald-300/10 dark:text-emerald-200"
      >
        <BadgeCheck className="h-3.5 w-3.5 fill-emerald-500/15" />
        Certifié
      </span>
    );
  }

  if (status === "failed") {
    return (
      <span
        title="Incident détecté"
        className="inline-flex items-center gap-1 rounded-full border border-red-400/35 bg-red-500/12 px-2 py-0.5 text-[11px] font-medium text-red-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.15),0_0_18px_rgba(239,68,68,0.16)] dark:border-red-300/25 dark:bg-red-400/10 dark:text-red-200"
      >
        <AlertTriangle className="h-3.5 w-3.5 fill-red-500/12" />
        Failed
      </span>
    );
  }

  if (status === "slow") {
    return (
      <span
        title="Latence élevée détectée"
        className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-400/12 px-2 py-0.5 text-[11px] font-medium text-amber-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_0_18px_rgba(245,158,11,0.15)] dark:border-amber-300/25 dark:bg-amber-300/10 dark:text-amber-200"
      >
        <Zap className="h-3.5 w-3.5 fill-amber-500/12" />
        Lent
      </span>
    );
  }

  if (status === "idle") {
    return (
      <span
        title="Connecteur en veille ou désactivé"
        className="inline-flex items-center gap-1 rounded-full border border-zinc-400/30 bg-zinc-500/10 px-2 py-0.5 text-[11px] font-medium text-zinc-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_0_18px_rgba(113,113,122,0.12)] dark:border-zinc-300/20 dark:bg-zinc-300/10 dark:text-zinc-200"
      >
        <Activity className="h-3.5 w-3.5" />
        Idle
      </span>
    );
  }

  return (
    <Badge variant="outline" className={cn("border", statusClass(status))}>
      {statusLabel(status)}
    </Badge>
  );
}

const PULSE_REFRESH_MS = 30_000;
const PULSE_SCAN_MS = 180_000;
type PulseSectionKey = "llm" | "mcp";

export function PulseSettings() {
  const { t } = useI18n();
  const [data, setData] = useState<PulseResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [activeSection, setActiveSection] = useState<PulseSectionKey>("llm");
  const scanInFlight = useRef(false);

  const load = async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    try {
      const res = await fetch("/api/pulse");
      const json = (await res.json()) as PulseResponse;
      setData(json);
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  };

  const scan = async () => {
    if (scanInFlight.current) return;
    scanInFlight.current = true;
    setChecking(true);
    try {
      const res = await fetch("/api/pulse", { method: "POST" });
      const json = (await res.json()) as PulseResponse;
      setData(json);
    } finally {
      scanInFlight.current = false;
      setChecking(false);
    }
  };

  useEffect(() => {
    void load();
    const refreshTimer = window.setInterval(() => {
      void load({ silent: true });
    }, PULSE_REFRESH_MS);
    const scanTimer = window.setInterval(() => {
      void scan();
    }, PULSE_SCAN_MS);
    return () => {
      window.clearInterval(refreshTimer);
      window.clearInterval(scanTimer);
    };
  }, []);

  const sorted = useMemo(() => {
    const connectors = data?.connectors ?? [];
    return [...connectors].sort((a, b) => {
      const rank: Record<PulseStatus, number> = { failed: 0, slow: 1, idle: 2, connected: 3 };
      return rank[a.status] - rank[b.status] || a.name.localeCompare(b.name);
    });
  }, [data?.connectors]);
  const aiProviders = sorted.filter((connector) => connector.connector_type === "llm");
  const mcpConnectors = sorted.filter((connector) => connector.connector_type === "mcp");
  const activeConfig =
    activeSection === "llm"
      ? {
          title: t("pulse.aiProviders"),
          description: t("pulse.aiProvidersDesc"),
          count: aiProviders.length,
          emptyText: t("pulse.aiProvidersEmpty"),
          connectors: aiProviders,
        }
      : {
          title: t("pulse.mcpConnectors"),
          description: t("pulse.mcpConnectorsDesc"),
          count: mcpConnectors.length,
          emptyText: t("pulse.mcpConnectorsEmpty"),
          connectors: mcpConnectors,
        };

  if (loading)
    return <div className="text-sm text-muted-foreground">{t("common.loadingSession")}</div>;

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <BrainCircuit className="h-5 w-5 text-primary" />
              <h2 className="text-lg font-semibold">{t("pulse.title")}</h2>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{t("pulse.subtitle")}</p>
            <p className="mt-1 text-xs text-muted-foreground/80">{t("pulse.autoRefresh")}</p>
          </div>
          <Button onClick={scan} disabled={checking}>
            {checking ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            {t("pulse.scanNow")}
          </Button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">
          {(["connected", "slow", "failed", "idle"] as PulseStatus[]).map((status) => (
            <div key={status} className="rounded-2xl border border-border/60 bg-background/40 p-3">
              <div className="text-xs text-muted-foreground">{statusLabel(status)}</div>
              <div className="mt-1 text-2xl font-semibold">{data?.totals?.[status] ?? 0}</div>
            </div>
          ))}
        </div>
      </Card>

      {sorted.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="text-sm text-muted-foreground">{t("pulse.noMetrics")}</p>
          <Button className="mt-4" onClick={scan} disabled={checking}>
            {t("pulse.scanConnectors")}
          </Button>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-2 rounded-3xl border border-border/60 bg-card/45 p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.5)] backdrop-blur-xl dark:border-white/10 dark:bg-zinc-950/45 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setActiveSection("llm")}
              className={cn(
                "rounded-2xl px-4 py-3 text-left transition hover:bg-background/50",
                activeSection === "llm"
                  ? "border border-primary/35 bg-primary/12 text-foreground shadow-[0_14px_38px_hsl(var(--primary)/0.14),inset_0_1px_0_rgba(255,255,255,0.45)]"
                  : "text-muted-foreground",
              )}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold">{t("pulse.aiProviders")}</span>
                <span className="rounded-full border border-border/60 bg-background/45 px-2 py-0.5 text-xs dark:border-white/10 dark:bg-white/5">
                  {aiProviders.length}
                </span>
              </div>
              <p className="mt-1 text-xs opacity-75">{t("pulse.aiTabHint")}</p>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("mcp")}
              className={cn(
                "rounded-2xl px-4 py-3 text-left transition hover:bg-background/50",
                activeSection === "mcp"
                  ? "border border-primary/35 bg-primary/12 text-foreground shadow-[0_14px_38px_hsl(var(--primary)/0.14),inset_0_1px_0_rgba(255,255,255,0.45)]"
                  : "text-muted-foreground",
              )}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold">{t("pulse.mcpConnectors")}</span>
                <span className="rounded-full border border-border/60 bg-background/45 px-2 py-0.5 text-xs dark:border-white/10 dark:bg-white/5">
                  {mcpConnectors.length}
                </span>
              </div>
              <p className="mt-1 text-xs opacity-75">{t("pulse.mcpTabHint")}</p>
            </button>
          </div>
          <PulseSection
            title={activeConfig.title}
            description={activeConfig.description}
            count={activeConfig.count}
            emptyText={activeConfig.emptyText}
            connectors={activeConfig.connectors}
          />
        </div>
      )}
    </div>
  );
}

function PulseSection({
  title,
  description,
  count,
  emptyText,
  connectors,
}: {
  title: string;
  description: string;
  count: number;
  emptyText: string;
  connectors: PulseConnector[];
}) {
  const { t } = useI18n();
  return (
    <section className="space-y-3">
      <div className="flex flex-col gap-2 rounded-3xl border border-border/60 bg-card/45 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.5)] backdrop-blur-xl dark:border-white/10 dark:bg-zinc-950/45 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] md:flex-row md:items-center md:justify-between">
        <div>
          <h3 className="text-base font-semibold">{title}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        </div>
        <span className="inline-flex w-fit items-center rounded-full border border-border/60 bg-background/45 px-3 py-1 text-xs font-medium text-muted-foreground dark:border-white/10 dark:bg-white/5">
          {count} {count > 1 ? t("pulse.items") : t("pulse.item")}
        </span>
      </div>

      {connectors.length === 0 ? (
        <Card className="p-5 text-sm text-muted-foreground">{emptyText}</Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {connectors.map((connector) => (
            <PulseConnectorCard
              key={`${connector.connector_type}-${connector.connector_id}`}
              connector={connector}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function PulseConnectorCard({ connector }: { connector: PulseConnector }) {
  const { t } = useI18n();
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <StatusIcon status={connector.status} />
            <h3 className="truncate text-sm font-semibold">{connector.name}</h3>
            <StatusBadge status={connector.status} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {connector.connector_type === "mcp" ? t("pulse.mcpConnectors") : t("pulse.aiProviders")}{" "}
            · {t("pulse.lastCheck")} {new Date(connector.checked_at).toLocaleTimeString()}
          </p>
        </div>
        <div className="text-right">
          <div className="text-xl font-semibold">
            {connector.latency_ms != null ? `${connector.latency_ms} ms` : "n/a"}
          </div>
          <div className="text-xs text-muted-foreground">{t("pulse.latency")}</div>
        </div>
      </div>

      <div className="mt-3 rounded-2xl bg-background/45 p-3">
        <Sparkline points={connector.history} />
      </div>

      <div className="mt-3 rounded-2xl border border-border/60 bg-background/35 p-3">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("pulse.assistedDiagnostic")}
        </div>
        <p className="mt-1 text-sm">{connector.diagnostic}</p>
        {connector.error_message && (
          <p className="mt-2 rounded-xl bg-red-500/10 p-2 text-xs text-red-700 dark:text-red-300">
            {connector.error_message}
          </p>
        )}
      </div>

      <div className="mt-3 rounded-2xl border border-border/60 bg-background/35 p-3">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("pulse.predictiveSuggestions")}
        </div>
        <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
          {connector.suggestions.map((suggestion) => (
            <li key={suggestion}>- {suggestion}</li>
          ))}
        </ul>
      </div>
    </Card>
  );
}
