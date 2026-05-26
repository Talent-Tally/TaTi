import { useCallback, useEffect, useMemo, useState } from "react";
import Dagre from "@dagrejs/dagre";
import { toPng } from "html-to-image";
import {
  ReactFlow,
  Background,
  BaseEdge,
  MarkerType,
  Panel,
  useReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type EdgeProps,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Download,
  GitBranch,
  LayoutGrid,
  LocateFixed,
  MessageSquare,
  Settings,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  buildGraphFromEdges,
  buildGraphFromItems,
  buildTurnsFromItems,
  graphEdgesFromEvents,
  type ConnectorGraphEdge,
  type GraphEdgeEvent,
  type GraphSourceItem,
} from "@/lib/conversation-graph";
import { ConnectorFlowNode, type ConnectorNodeData } from "@/components/graph/ConnectorFlowNode";
import { useI18n } from "@/components/LanguageProvider";

const nodeTypes = { connector: ConnectorFlowNode };

function ConnectorFlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  style,
  markerEnd,
  data,
}: EdgeProps) {
  const edgeData = (data ?? {}) as {
    parallelIndex?: number;
    parallelCount?: number;
    self?: boolean;
  };
  const parallelCount = edgeData.parallelCount ?? 1;
  const parallelIndex = edgeData.parallelIndex ?? 0;
  const offset = (parallelIndex - (parallelCount - 1) / 2) * 18;

  const path = edgeData.self
    ? (() => {
        const vertical = offset === 0 ? -92 : offset * 3.2;
        return `M ${sourceX},${sourceY} C ${sourceX + 130},${sourceY + vertical} ${targetX + 130},${targetY + vertical} ${targetX},${targetY}`;
      })()
    : (() => {
        const direction = targetX >= sourceX ? 1 : -1;
        const control = Math.max(90, Math.abs(targetX - sourceX) * 0.45);
        return `M ${sourceX},${sourceY} C ${sourceX + direction * control},${sourceY + offset} ${targetX - direction * control},${targetY + offset} ${targetX},${targetY}`;
      })();

  return <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />;
}

const edgeTypes = { connectorFlow: ConnectorFlowEdge };

type GraphViewMode = "macro" | "micro";

type PipeAppearance = {
  showConnectorLogo: boolean;
  showConnectorName: boolean;
  showOwner: boolean;
};

type PulseStatus = "connected" | "idle" | "slow" | "failed";

type PulseHistoryPoint = {
  status: PulseStatus;
  latency_ms: number | null;
  checked_at: string;
};

type PulseConnector = {
  name: string;
  connector_type: "mcp" | "llm";
  status: PulseStatus;
  latency_ms: number | null;
  checked_at: string;
  history: PulseHistoryPoint[];
};

type PulseResponse = {
  ok: boolean;
  connectors?: PulseConnector[];
};

type ConversationGraphPanelProps = {
  items: GraphSourceItem[];
  liveGraphEvents?: GraphEdgeEvent[];
  selectedTurnId?: string | null;
  onSelectTurn?: (turnId: string | null) => void;
  highlightedServer?: string | null;
  onHighlightServer?: (server: string | null) => void;
  ownerName?: string;
};

function layoutWithDagre(
  nodes: Node<ConnectorNodeData>[],
  edges: Edge[],
): Node<ConnectorNodeData>[] {
  const g = new Dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: "LR", nodesep: 28, ranksep: 64, marginx: 16, marginy: 16 });

  for (const node of nodes) {
    g.setNode(node.id, { width: 320, height: 128 });
  }
  for (const edge of edges) {
    g.setEdge(edge.source, edge.target);
  }
  Dagre.layout(g);

  return nodes.map((node) => {
    const pos = g.node(node.id);
    return {
      ...node,
      position: { x: pos.x - 160, y: pos.y - 64 },
    };
  });
}

function toFlowElements(
  graph: ReturnType<typeof buildGraphFromEdges>,
  options: {
    highlightTurn?: number;
    highlightServer?: string | null;
    dimUnrelated?: boolean;
    appearance: PipeAppearance;
    ownerName?: string;
    pulseByName: Map<string, PulseConnector>;
  },
): { nodes: Node<ConnectorNodeData>[]; edges: Edge[] } {
  const flowNodes: Node<ConnectorNodeData>[] = graph.nodes.map((n) => {
    const pulse = pulseForNode(n.serverName, options.pulseByName);
    const pulseHistory = pulse?.history ?? [];
    return {
      id: n.id,
      type: "connector",
      position: { x: 0, y: 0 },
      data: {
        serverName: n.serverName,
        callCount: n.callCount,
        isHub: n.isHub,
        lastUsedAt: n.lastUsedAt,
        latencySamples:
          pulseHistory.length > 0
            ? pulseHistory.map((point) => point.latency_ms ?? 0)
            : n.latencySamples,
        hasError: n.hasError,
        pulseStatus: pulse?.status,
        pulseHistory: pulseHistory.map((point) => ({
          status: point.status,
          latencyMs: point.latency_ms,
        })),
        ownerName: options.ownerName,
        showConnectorLogo: options.appearance.showConnectorLogo,
        showConnectorName: options.appearance.showConnectorName,
        showOwner: options.appearance.showOwner,
        highlighted: options.highlightServer === n.serverName,
        dimmed:
          Boolean(options.dimUnrelated && options.highlightServer) &&
          options.highlightServer !== n.serverName,
      },
      draggable: true,
    };
  });

  const visibleGraphEdges = graph.edges.filter((e) => e.from !== e.to);
  const maxWeight = Math.max(1, ...visibleGraphEdges.map((e) => e.weight));
  const parallelGroups = new Map<string, ConnectorGraphEdge[]>();
  for (const edge of visibleGraphEdges) {
    const key = `${edge.from}->${edge.to}`;
    parallelGroups.set(key, [...(parallelGroups.get(key) ?? []), edge]);
  }

  const flowEdges: Edge[] = visibleGraphEdges.map((e: ConnectorGraphEdge) => {
    const active = options.highlightTurn == null || e.turnIndex === options.highlightTurn;
    const isContextEdge = e.kind === "context";
    const isIndirectEdge = e.kind === "indirect";
    const parallelKey = `${e.from}->${e.to}`;
    const parallelGroup = parallelGroups.get(parallelKey) ?? [e];
    const edgeColor = e.hasError
      ? "var(--destructive)"
      : active
        ? "var(--foreground)"
        : "var(--muted-foreground)";

    return {
      id: e.id,
      source: e.from,
      target: e.to,
      type: "connectorFlow",
      animated: active && !e.hasError && !isContextEdge && !isIndirectEdge,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: edgeColor,
        width: 16,
        height: 16,
      },
      style: {
        strokeWidth: isContextEdge || isIndirectEdge ? 2.2 : 1.8 + (e.weight / maxWeight) * 1.1,
        stroke: edgeColor,
        strokeDasharray: isIndirectEdge ? "6 5" : undefined,
        opacity: active ? 1 : 0.45,
      },
      data: {
        parallelIndex: parallelGroup.findIndex((edge) => edge.id === e.id),
        parallelCount: parallelGroup.length,
        self: e.from === e.to,
      },
    };
  });

  return {
    nodes: layoutWithDagre(flowNodes, flowEdges),
    edges: flowEdges,
  };
}

function normalizeConnectorName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function pulseForNode(
  serverName: string,
  pulseByName: Map<string, PulseConnector>,
): PulseConnector | null {
  const normalized = normalizeConnectorName(serverName);
  return (
    pulseByName.get(normalized) ??
    [...pulseByName.entries()].find(
      ([key]) => key.includes(normalized) || normalized.includes(key),
    )?.[1] ??
    null
  );
}

function downloadDataUrl(dataUrl: string, filename: string) {
  const link = document.createElement("a");
  link.download = filename;
  link.href = dataUrl;
  link.click();
}

function GraphCanvasControls({
  onAutoLayout,
  onOpenSettings,
}: {
  onAutoLayout: () => void;
  onOpenSettings: () => void;
}) {
  const { t } = useI18n();
  const { fitView, getZoom, zoomIn, zoomOut, zoomTo } = useReactFlow();
  const [zoomPercent, setZoomPercent] = useState(100);

  const syncZoom = useCallback(() => {
    setZoomPercent(Math.round(getZoom() * 100));
  }, [getZoom]);

  const exportPng = useCallback(async () => {
    const el = document.querySelector(".conversation-graph-export") as HTMLElement | null;
    if (!el) return;
    const bg =
      getComputedStyle(document.documentElement).getPropertyValue("--background").trim() ||
      "#ffffff";
    const dataUrl = await toPng(el, {
      backgroundColor: bg,
      cacheBust: true,
      filter: (node) =>
        !(node instanceof HTMLElement && node.classList.contains("conversation-graph-no-export")),
    });
    downloadDataUrl(dataUrl, `tati-mcp-lineage-${Date.now()}.png`);
  }, []);

  const controlBtn =
    "grid h-9 w-9 place-items-center text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  const controlShell =
    "overflow-hidden rounded-xl border border-border bg-card text-foreground shadow-md";

  return (
    <Panel
      position="bottom-left"
      className="conversation-graph-no-export flex flex-col items-center gap-2"
    >
      <div className={cn("flex flex-col items-center", controlShell)}>
        <button
          type="button"
          className={controlBtn}
          title={t("chat.graphZoomIn")}
          onClick={async () => {
            await zoomIn({ duration: 120 });
            syncZoom();
          }}
        >
          <ZoomIn className="h-4 w-4" />
        </button>
        <div className="h-px w-full bg-border" />
        <div className="flex h-28 w-9 items-center justify-center py-2">
          <input
            aria-label={t("chat.graphZoomIn")}
            type="range"
            min={25}
            max={150}
            value={zoomPercent}
            onChange={(event) => {
              const next = Number(event.target.value);
              setZoomPercent(next);
              void zoomTo(next / 100, { duration: 80 });
            }}
            className="h-24 w-1 cursor-pointer accent-primary [writing-mode:vertical-rl]"
          />
        </div>
        <div className="h-px w-full bg-border" />
        <button
          type="button"
          className={controlBtn}
          title={t("chat.graphZoomOut")}
          onClick={async () => {
            await zoomOut({ duration: 120 });
            syncZoom();
          }}
        >
          <ZoomOut className="h-4 w-4" />
        </button>
      </div>

      <button
        type="button"
        className={cn(controlBtn, controlShell)}
        title={t("chat.graphRecenter")}
        onClick={() => {
          void fitView({ padding: 0.22, duration: 160 });
          window.setTimeout(syncZoom, 180);
        }}
      >
        <LocateFixed className="h-4 w-4" />
      </button>

      <button
        type="button"
        className={cn(controlBtn, controlShell)}
        title={t("chat.graphLayout")}
        onClick={onAutoLayout}
      >
        <SlidersHorizontal className="h-4 w-4" />
      </button>

      <button
        type="button"
        className={cn(controlBtn, controlShell)}
        title={t("chat.graphDownloadPng")}
        onClick={() => void exportPng()}
      >
        <Download className="h-4 w-4" />
      </button>

      <button
        type="button"
        className={cn(controlBtn, controlShell)}
        title={t("chat.graphOptions")}
        onClick={onOpenSettings}
      >
        <Settings className="h-4 w-4" />
      </button>
    </Panel>
  );
}

function PipeAppearanceDialog({
  open,
  onOpenChange,
  appearance,
  onAppearanceChange,
  ownerName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appearance: PipeAppearance;
  onAppearanceChange: (next: PipeAppearance) => void;
  ownerName?: string;
}) {
  const { language, t } = useI18n();
  const previewIcon = new URL("../../docs/public/icons/brands/postgresql.svg", import.meta.url)
    .href;
  const previewDate = new Date("2026-05-26T00:54:00").toLocaleString(
    language === "en" ? "en-US" : "fr-FR",
    { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" },
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 py-4 text-left">
          <DialogTitle>{t("chat.pipeAppearanceTitle")}</DialogTitle>
          <DialogDescription>{t("chat.pipeAppearanceDescription")}</DialogDescription>
        </DialogHeader>

        <div className="grid min-h-[280px] md:grid-cols-[240px_1fr]">
          <div className="space-y-4 border-r border-border bg-background px-5 py-4">
            <p className="text-sm font-medium">{t("chat.pipeDisplayOptions")}</p>
            <label className="flex items-center gap-3 text-sm">
              <Checkbox
                checked={appearance.showConnectorLogo}
                onCheckedChange={(checked) =>
                  onAppearanceChange({ ...appearance, showConnectorLogo: checked === true })
                }
              />
              {t("chat.pipeShowConnectorLogo")}
            </label>
            <label className="flex items-center gap-3 text-sm">
              <Checkbox
                checked={appearance.showConnectorName}
                onCheckedChange={(checked) =>
                  onAppearanceChange({ ...appearance, showConnectorName: checked === true })
                }
              />
              {t("chat.pipeShowConnectorName")}
            </label>
            <label className="flex items-center gap-3 text-sm">
              <Checkbox
                checked={appearance.showOwner}
                onCheckedChange={(checked) =>
                  onAppearanceChange({ ...appearance, showOwner: checked === true })
                }
              />
              {t("chat.pipeShowOwner")}
            </label>
          </div>

          <div className="flex items-center justify-center bg-slate-950 p-6">
            <div className="w-[320px] overflow-hidden rounded-xl border border-sky-500/80 bg-zinc-950 text-slate-100 shadow-xl">
              <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
                <span className="text-slate-400">▦</span>
                <span className="font-semibold">PostgreSQL</span>
              </div>
              {appearance.showOwner ? (
                <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-xs text-slate-400">
                  <span>{t("chat.pipeOwner")}</span>
                  <span className="truncate text-slate-200">
                    {ownerName ?? (language === "en" ? "TaTi user" : "Utilisateur TaTi")}
                  </span>
                </div>
              ) : null}
              <div className="grid grid-cols-[95px_1fr] gap-3 px-3 py-2">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] uppercase tracking-wide text-slate-400">
                      {t("chat.pipeState")}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-200">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      {t("chat.pipeStatusActive")}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-t border-white/10 pt-1.5 text-xs">
                    <span className="text-slate-400">{t("chat.pipeChecks")}</span>
                    <span className="font-medium">5</span>
                  </div>
                </div>
                <div className="rounded-xl bg-white/5 px-2 py-1.5">
                  <svg viewBox="0 0 100 42" className="h-12 w-full overflow-visible">
                    <polyline
                      points="0,8 8,31 16,30 24,29 32,20 40,31 48,27 56,29 64,28 72,24 80,30 88,26 100,29"
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="1.35"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {Array.from({ length: 18 }).map((_, index) => (
                      <circle
                        key={index}
                        cx={(index / 17) * 100}
                        cy="38"
                        r="1.2"
                        fill={index % 7 === 0 ? "#ef4444" : index % 5 === 0 ? "#f59e0b" : "#10b981"}
                      />
                    ))}
                  </svg>
                </div>
              </div>
              <div className="px-3 pb-2">
                <div className="flex items-center gap-2">
                  {(appearance.showConnectorLogo || appearance.showConnectorName) && (
                    <span className="flex min-w-0 items-center gap-1.5 rounded-lg bg-white/10 px-2 py-1 text-xs font-semibold">
                      {appearance.showConnectorLogo ? (
                        <img
                          src={previewIcon}
                          alt=""
                          className="h-4 w-4 rounded-sm object-contain"
                        />
                      ) : null}
                      {appearance.showConnectorName ? <span>PostgreSQL</span> : null}
                    </span>
                  )}
                  <span className="rounded-lg bg-white/10 px-2 py-1 text-xs font-semibold">
                    Database
                  </span>
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-emerald-400/30 bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-200">
                <span>{t("chat.pipeLastUsed")}</span>
                <span>{previewDate}</span>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="border-t border-border px-5 py-3">
          <Button
            variant="outline"
            onClick={() =>
              onAppearanceChange({
                showConnectorLogo: true,
                showConnectorName: true,
                showOwner: true,
              })
            }
          >
            {t("chat.pipeReset")}
          </Button>
          <Button onClick={() => onOpenChange(false)}>{t("common.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ConversationGraphPanel({
  items,
  liveGraphEvents = [],
  selectedTurnId = null,
  onSelectTurn,
  highlightedServer = null,
  onHighlightServer,
  ownerName,
}: ConversationGraphPanelProps) {
  const { t } = useI18n();
  const [viewMode, setViewMode] = useState<GraphViewMode>("macro");
  const [hoverTurnIndex, setHoverTurnIndex] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pipeAppearance, setPipeAppearance] = useState<PipeAppearance>({
    showConnectorLogo: true,
    showConnectorName: true,
    showOwner: true,
  });
  const [pulseConnectors, setPulseConnectors] = useState<PulseConnector[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/pulse");
        if (!response.ok) return;
        const data = (await response.json()) as PulseResponse;
        if (!cancelled && data.ok) {
          setPulseConnectors((data.connectors ?? []).filter((c) => c.connector_type === "mcp"));
        }
      } catch {
        /* Pulse is optional for the graph; keep chat lineage usable if unavailable. */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const pulseByName = useMemo(() => {
    const map = new Map<string, PulseConnector>();
    for (const connector of pulseConnectors) {
      map.set(normalizeConnectorName(connector.name), connector);
    }
    return map;
  }, [pulseConnectors]);

  const turns = useMemo(() => buildTurnsFromItems(items), [items]);

  const selectedTurnIndex = useMemo(() => {
    if (selectedTurnId == null) return null;
    const turn = turns.find((t) => t.id === selectedTurnId);
    return turn?.index ?? null;
  }, [turns, selectedTurnId]);

  const effectiveTurnIndex = viewMode === "micro" ? selectedTurnIndex : hoverTurnIndex;

  const baseEdges = useMemo(() => {
    const fromItems = buildGraphFromItems(items).edges;
    if (liveGraphEvents.length === 0) return fromItems;
    const fromEvents = graphEdgesFromEvents(liveGraphEvents);
    const byId = new Map(fromItems.map((e) => [e.id, e]));
    for (const eventEdge of fromEvents) {
      byId.set(eventEdge.id, { ...(byId.get(eventEdge.id) ?? eventEdge), ...eventEdge });
    }
    return [...byId.values()];
  }, [items, liveGraphEvents]);

  const graph = useMemo(() => {
    if (viewMode === "micro" && selectedTurnIndex != null) {
      return buildGraphFromEdges(baseEdges, { turnIndex: selectedTurnIndex });
    }
    return buildGraphFromEdges(baseEdges);
  }, [baseEdges, viewMode, selectedTurnIndex]);

  const { nodes: initialNodes, edges: initialEdges } = useMemo(
    () =>
      toFlowElements(graph, {
        highlightTurn: effectiveTurnIndex ?? undefined,
        highlightServer: highlightedServer,
        dimUnrelated: viewMode === "macro" && highlightedServer != null,
        appearance: pipeAppearance,
        ownerName,
        pulseByName,
      }),
    [
      graph,
      effectiveTurnIndex,
      highlightedServer,
      ownerName,
      pipeAppearance,
      pulseByName,
      viewMode,
    ],
  );

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  useEffect(() => {
    setNodes(initialNodes);
    setEdges(initialEdges);
  }, [initialNodes, initialEdges, setNodes, setEdges]);

  const onAutoLayout = useCallback(() => {
    setNodes((nds) => layoutWithDagre(nds as Node<ConnectorNodeData>[], edges));
  }, [edges, setNodes]);

  const empty = graph.nodes.length === 0;

  return (
    <div className="flex h-full min-h-[420px] flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Button
          type="button"
          size="sm"
          variant={viewMode === "macro" ? "default" : "outline"}
          onClick={() => {
            setViewMode("macro");
            onSelectTurn?.(null);
          }}
        >
          <LayoutGrid className="h-3.5 w-3.5 mr-1.5" />
          {t("chat.graphMacro")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={viewMode === "micro" ? "default" : "outline"}
          disabled={selectedTurnIndex == null}
          onClick={() => setViewMode("micro")}
        >
          <MessageSquare className="h-3.5 w-3.5 mr-1.5" />
          {t("chat.graphMicro")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onAutoLayout}>
          <GitBranch className="h-3.5 w-3.5 mr-1.5" />
          {t("chat.graphLayout")}
        </Button>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="w-52 shrink-0 overflow-y-auto border-r border-border p-2 space-y-1">
          <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground px-1 mb-2">
            {t("chat.graphQuestions")}
          </p>
          {turns.length === 0 && (
            <p className="text-xs text-muted-foreground px-1">{t("chat.graphEmpty")}</p>
          )}
          {turns.map((turn) => (
            <button
              key={turn.id}
              type="button"
              className={cn(
                "w-full rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                selectedTurnId === turn.id
                  ? "bg-primary/15 text-primary"
                  : "hover:bg-muted text-foreground",
              )}
              onClick={() => {
                onSelectTurn?.(turn.id);
                setViewMode("micro");
              }}
              onMouseEnter={() => viewMode === "macro" && setHoverTurnIndex(turn.index)}
              onMouseLeave={() => viewMode === "macro" && setHoverTurnIndex(null)}
            >
              <span className="font-medium">Q{turn.index + 1}</span>
              <span className="block truncate text-muted-foreground">{turn.preview}</span>
              <span className="text-[10px] text-muted-foreground">
                {turn.toolCount} MCP · {turn.servers.length} connecteur
                {turn.servers.length > 1 ? "s" : ""}
              </span>
            </button>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
          {empty ? (
            <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
              {t("chat.graphNoConnectors")}
            </div>
          ) : (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              className="conversation-graph-export"
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              minZoom={0.25}
              maxZoom={1.5}
              proOptions={{ hideAttribution: true }}
              onNodeClick={(_, node) => {
                const name = (node.data as ConnectorNodeData).serverName;
                onHighlightServer?.(highlightedServer === name ? null : name);
              }}
            >
              <Background gap={16} size={1} color="var(--border)" />
              <GraphCanvasControls
                onAutoLayout={onAutoLayout}
                onOpenSettings={() => setSettingsOpen(true)}
              />
              <Panel
                position="top-right"
                className="rounded-md bg-background/90 border px-2 py-1 text-[10px] text-muted-foreground shadow-sm"
              >
                {graph.nodes.length} {t("chat.graphNodes")} · {graph.edges.length}{" "}
                {t("chat.graphEdges")}
              </Panel>
            </ReactFlow>
          )}
          <PipeAppearanceDialog
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            appearance={pipeAppearance}
            onAppearanceChange={setPipeAppearance}
            ownerName={ownerName}
          />
        </div>
      </div>
    </div>
  );
}
