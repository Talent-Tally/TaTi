import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Database } from "lucide-react";
import { cn } from "@/lib/utils";
import { connectorAccentColor } from "@/lib/conversation-graph";
import { useI18n } from "@/components/LanguageProvider";

const BRAND_ICON_BY_SLUG: Record<string, string> = {
  atlassian: new URL("../../../docs/public/icons/brands/atlassian.svg", import.meta.url).href,
  dagster: new URL("../../../docs/public/icons/brands/dagster.svg", import.meta.url).href,
  dbt: new URL("../../../docs/public/icons/brands/dbt.svg", import.meta.url).href,
  github: new URL("../../../docs/public/icons/brands/github.svg", import.meta.url).href,
  hubspot: new URL("../../../docs/public/icons/brands/hubspot.svg", import.meta.url).href,
  linear: new URL("../../../docs/public/icons/brands/linear.svg", import.meta.url).href,
  metabase: new URL("../../../docs/public/icons/brands/metabase.svg", import.meta.url).href,
  monday: new URL("../../../docs/public/icons/brands/monday.svg", import.meta.url).href,
  mulesoft: new URL("../../../docs/public/icons/brands/mulesoft.svg", import.meta.url).href,
  n8n: new URL("../../../docs/public/icons/brands/n8n.svg", import.meta.url).href,
  openmetadata: new URL("../../../docs/public/icons/brands/openmetadata.svg", import.meta.url).href,
  postgresql: new URL("../../../docs/public/icons/brands/postgresql.svg", import.meta.url).href,
  salesforce: new URL("../../../docs/public/icons/brands/salesforce.svg", import.meta.url).href,
  servicenow: new URL("../../../docs/public/icons/brands/servicenow.svg", import.meta.url).href,
  tableau: new URL("../../../docs/public/icons/brands/tableau.svg", import.meta.url).href,
  zendesk: new URL("../../../docs/public/icons/brands/zendesk.svg", import.meta.url).href,
};

export type ConnectorNodeData = {
  serverName: string;
  callCount: number;
  isHub: boolean;
  lastUsedAt?: string;
  latencySamples: number[];
  hasError: boolean;
  pulseStatus?: PulseStatus;
  pulseHistory?: Array<{ status: PulseStatus; latencyMs: number | null }>;
  ownerName?: string;
  showConnectorLogo?: boolean;
  showConnectorName?: boolean;
  showOwner?: boolean;
  highlighted?: boolean;
  dimmed?: boolean;
};

type ConnectorStatus = "active" | "off" | "slow" | "inactive";
type PulseStatus = "connected" | "idle" | "slow" | "failed";

function connectorSlug(serverName: string) {
  const key = serverName.toLowerCase();
  if (key.includes("postgres")) return "postgresql";
  if (key.includes("dagster")) return "dagster";
  if (key.includes("dbt")) return "dbt";
  if (key.includes("github")) return "github";
  if (key.includes("n8n")) return "n8n";
  if (key.includes("openmetadata")) return "openmetadata";
  if (key.includes("salesforce")) return "salesforce";
  if (key.includes("servicenow")) return "servicenow";
  if (key.includes("zendesk")) return "zendesk";
  if (key.includes("mulesoft")) return "mulesoft";
  if (key.includes("tableau")) return "tableau";
  if (key.includes("metabase")) return "metabase";
  if (key.includes("hubspot")) return "hubspot";
  if (key.includes("linear")) return "linear";
  if (key.includes("monday")) return "monday";
  if (key.includes("jira") || key.includes("atlassian")) return "atlassian";
  return null;
}

function connectorKind(serverName: string) {
  const key = serverName.toLowerCase();
  if (key.includes("postgres") || key.includes("mysql")) return "Database";
  if (key.includes("dagster") || key.includes("dbt") || key.includes("n8n")) return "Orchestration";
  return "MCP";
}

function usageDateTime(value: string | undefined, locale: string, unavailable: string) {
  if (!value) return unavailable;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return unavailable;
  return date.toLocaleString(locale, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function sparkline(samples: number[]) {
  const values =
    samples.length > 0
      ? samples
      : [92, 35, 34, 36, 62, 33, 39, 30, 31, 34, 32, 35, 40, 37, 36, 34, 39, 31, 44, 35];
  const max = Math.max(...values, 1);
  const min = Math.min(...values);
  const spread = Math.max(max - min, 1);
  return values
    .map((value, index) => {
      const x = (index / Math.max(values.length - 1, 1)) * 100;
      const y = 31 - ((value - min) / spread) * 25;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function statusColor(status: ConnectorStatus) {
  const colors: Record<ConnectorStatus, string> = {
    active: "#10b981",
    off: "#ef4444",
    slow: "#f59e0b",
    inactive: "#71717a",
  };
  return colors[status];
}

function pulseToConnectorStatus(status?: PulseStatus): ConnectorStatus | null {
  if (!status) return null;
  if (status === "connected") return "active";
  if (status === "failed") return "off";
  if (status === "slow") return "slow";
  return "inactive";
}

function statusDotColor(value: number, max: number, status?: ConnectorStatus) {
  if (status) return statusColor(status);
  const ratio = max > 0 ? value / max : 0;
  if (ratio >= 0.82) return "#ef4444";
  if (ratio >= 0.62) return "#f59e0b";
  return "#10b981";
}

function connectorStatus(
  callCount: number,
  hasError: boolean,
  avgLatency: number | null,
  pulseStatus?: PulseStatus,
): ConnectorStatus {
  const statusFromPulse = pulseToConnectorStatus(pulseStatus);
  if (statusFromPulse) return statusFromPulse;
  if (hasError) return "off";
  if (callCount === 0) return "inactive";
  if (avgLatency != null && avgLatency >= 2000) return "slow";
  return "active";
}

function connectorStatusMeta(status: ConnectorStatus, labels: Record<ConnectorStatus, string>) {
  const meta: Record<ConnectorStatus, { label: string; color: string; className: string }> = {
    active: {
      label: labels.active,
      color: "#10b981",
      className: "text-emerald-700 dark:text-emerald-200",
    },
    off: {
      label: labels.off,
      color: "#ef4444",
      className: "text-red-700 dark:text-red-200",
    },
    slow: {
      label: labels.slow,
      color: "#f59e0b",
      className: "text-amber-700 dark:text-amber-200",
    },
    inactive: {
      label: labels.inactive,
      color: "#71717a",
      className: "text-zinc-600 dark:text-zinc-300",
    },
  };
  return meta[status];
}

function ConnectorFlowNodeComponent({ data }: NodeProps) {
  const { language, t } = useI18n();
  const d = data as ConnectorNodeData;
  const accent = connectorAccentColor(d.serverName);
  const slug = connectorSlug(d.serverName);
  const iconSrc = slug ? BRAND_ICON_BY_SLUG[slug] : null;
  const showConnectorLogo = d.showConnectorLogo ?? true;
  const showConnectorName = d.showConnectorName ?? true;
  const showOwner = d.showOwner ?? true;
  const avgLatency =
    d.latencySamples.length > 0
      ? Math.round(
          d.latencySamples.reduce((sum, value) => sum + value, 0) / d.latencySamples.length,
        )
      : null;
  const status = connectorStatus(d.callCount, d.hasError, avgLatency, d.pulseStatus);
  const statusMeta = connectorStatusMeta(status, {
    active: t("chat.pipeStatusActive"),
    off: t("chat.pipeStatusOff"),
    slow: t("chat.pipeStatusSlow"),
    inactive: t("chat.pipeStatusInactive"),
  });
  const locale = language === "en" ? "en-US" : "fr-FR";
  const chartValues =
    d.latencySamples.length > 0
      ? d.latencySamples
      : [92, 35, 34, 36, 62, 33, 39, 30, 31, 34, 32, 35, 40, 37, 36, 34, 39, 31, 44, 35];

  return (
    <div
      className={cn(
        "w-[320px] overflow-hidden rounded-xl border border-border/60 bg-card/95 text-foreground shadow-[0_18px_44px_rgba(2,6,23,0.28),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl transition-opacity dark:border-white/10 dark:bg-zinc-950/92",
        d.dimmed && "opacity-35",
        d.highlighted && "ring-2 ring-primary ring-offset-2 ring-offset-background",
      )}
      style={{ borderColor: accent }}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2.5 !w-2.5 !border !border-background !bg-foreground/70"
      />
      <div className="border-b border-border/60 px-3 py-2 dark:border-white/10">
        <div className="flex items-center gap-2">
          <Database className="h-3.5 w-3.5 text-muted-foreground" />
          <p className="min-w-0 flex-1 truncate text-sm font-semibold">{d.serverName}</p>
        </div>
        {showOwner && d.ownerName ? (
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{t("chat.pipeOwner")}</span>
            <span className="truncate text-foreground/85">{d.ownerName}</span>
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-[95px_1fr] gap-3 px-3 py-2">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
              {t("chat.pipeState")}
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 text-xs font-semibold",
                statusMeta.className,
              )}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: statusMeta.color }}
              />
              {statusMeta.label}
            </span>
          </div>
          <div className="flex items-center justify-between border-t border-border/60 pt-1.5 text-xs dark:border-white/10">
            <span className="text-muted-foreground">{t("chat.pipeChecks")}</span>
            <span className="font-medium text-foreground">{d.callCount}</span>
          </div>
        </div>
        <div className="rounded-xl bg-background/45 px-2 py-1.5 dark:bg-white/5">
          <svg viewBox="0 0 100 42" className="h-12 w-full overflow-visible">
            <line
              x1="0"
              x2="100"
              y1="32.5"
              y2="32.5"
              className="stroke-foreground/10"
              strokeWidth="0.5"
            />
            <polyline
              points={sparkline(d.latencySamples)}
              fill="none"
              stroke={statusMeta.color}
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              opacity="0.95"
            />
            {chartValues.map((value, index, values) => {
              const x = values.length <= 1 ? 0 : (index / (values.length - 1)) * 100;
              const max = Math.max(...values, 1);
              const pointStatus = pulseToConnectorStatus(d.pulseHistory?.[index]?.status);
              return (
                <circle
                  key={`${value}-${index}`}
                  cx={x}
                  cy="38"
                  r="1.2"
                  fill={statusDotColor(value, max, pointStatus ?? status)}
                  opacity="0.9"
                />
              );
            })}
          </svg>
        </div>
      </div>

      <div className="px-3 pb-2">
        <div className="flex items-center gap-2">
          {(showConnectorLogo || showConnectorName) && (
            <span className="flex min-w-0 items-center gap-1.5 rounded-lg bg-background/70 px-2 py-1 text-xs font-semibold dark:bg-white/10">
              {showConnectorLogo ? (
                iconSrc ? (
                  <img
                    src={iconSrc}
                    alt=""
                    className="h-4 w-4 shrink-0 rounded-sm object-contain"
                  />
                ) : (
                  <span>{d.serverName.slice(0, 2).toUpperCase()}</span>
                )
              ) : null}
              {showConnectorName ? <span className="truncate">{d.serverName}</span> : null}
            </span>
          )}
          <span className="shrink-0 rounded-lg bg-background/70 px-2 py-1 text-xs font-semibold dark:bg-white/10">
            {connectorKind(d.serverName)}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-emerald-400/30 bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-700 dark:text-emerald-200">
        <span>{t("chat.pipeLastUsed")}</span>
        <span className="shrink-0 text-emerald-800 dark:text-emerald-100">
          {usageDateTime(d.lastUsedAt, locale, t("chat.pipeUnavailable"))}
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!h-2.5 !w-2.5 !border !border-background !bg-foreground/70"
      />
    </div>
  );
}

export const ConnectorFlowNode = memo(ConnectorFlowNodeComponent);
