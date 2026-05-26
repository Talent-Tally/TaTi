/** Données minimales pour reconstruire le graphe depuis le fil de chat. */
export type GraphSourceItem = {
  type: "message" | "tool";
  id: string;
  role?: "user" | "assistant";
  content?: string;
  toolCall?: {
    id: string;
    name: string;
    serverName: string;
    status: "running" | "done" | "error";
    createdAt?: string;
    durationMs?: number;
  };
};

export type ConversationTurn = {
  id: string;
  index: number;
  preview: string;
  toolCount: number;
  servers: string[];
};

export type ConnectorGraphEdge = {
  id: string;
  from: string;
  to: string;
  toolName: string;
  toolId: string;
  turnIndex: number;
  weight: number;
  hasError: boolean;
  kind?: "tool" | "context" | "indirect";
  lastUsedAt?: string;
  durationMs?: number;
};

export type ConnectorGraphNode = {
  id: string;
  serverName: string;
  callCount: number;
  inDegree: number;
  outDegree: number;
  isHub: boolean;
  lastUsedAt?: string;
  latencySamples: number[];
  hasError: boolean;
};

export type ConnectorGraph = {
  nodes: ConnectorGraphNode[];
  edges: ConnectorGraphEdge[];
};

/** Événement lineage émis par l’API chat (SSE). */
export type GraphEdgeEvent = {
  turnIndex: number;
  from: string | null;
  to: string;
  toolId: string;
  toolName: string;
  error?: boolean;
  durationMs?: number;
};

const HUB_MIN_CONNECTIONS = 3;

export function normalizeServerName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === "—" || trimmed === "unknown") return "unknown";
  return trimmed;
}

function inferServerNameFromToolName(toolName: string): string | null {
  const key = toolName.toLowerCase();
  if (key.includes("postgres") || key.includes("postgresql") || key.includes("sql")) {
    return "PostgreSQL";
  }
  if (key.includes("pdf")) return "PDF Generator";
  if (key.includes("notion")) return "Notion";
  if (key.includes("github")) return "GitHub";
  if (key.includes("gitlab")) return "GitLab";
  if (key.includes("dagster")) return "Dagster";
  if (key.includes("openmetadata") || key.includes("metadata")) return "OpenMetadata";
  if (key.includes("slack")) return "Slack";
  if (key.includes("discord")) return "Discord";
  if (key.includes("filesystem") || key.includes("file")) return "Filesystem";
  if (key.includes("n8n")) return "n8n";
  return null;
}

function connectorNameForTool(toolCall: NonNullable<GraphSourceItem["toolCall"]>): string | null {
  const server = normalizeServerName(toolCall.serverName);
  if (server !== "unknown") return server;
  return inferServerNameFromToolName(toolCall.name);
}

export function buildTurnsFromItems(items: GraphSourceItem[]): ConversationTurn[] {
  const turns: ConversationTurn[] = [];
  let current: ConversationTurn | null = null;

  for (const item of items) {
    if (item.type === "message" && item.role === "user") {
      const preview = (item.content ?? "").trim().slice(0, 72);
      current = {
        id: item.id,
        index: turns.length,
        preview: preview || `Question ${turns.length + 1}`,
        toolCount: 0,
        servers: [],
      };
      turns.push(current);
      continue;
    }

    if (item.type === "tool" && item.toolCall && current) {
      const server = connectorNameForTool(item.toolCall);
      current.toolCount += 1;
      if (server && !current.servers.includes(server)) current.servers.push(server);
    }
  }

  return turns;
}

function edgeKey(from: string, to: string, turnIndex: number, toolId: string): string {
  return `${turnIndex}:${from}->${to}:${toolId}`;
}

/** Construit les arêtes séquentielles et les liens de contexte entre tours. */
export function buildEdgesFromItems(items: GraphSourceItem[]): ConnectorGraphEdge[] {
  const edges: ConnectorGraphEdge[] = [];
  let turnIndex = -1;
  let lastServer: string | null = null;
  let previousTurnServers: string[] = [];
  let currentTurnServers: string[] = [];
  let hasLinkedContextForTurn = false;

  const closeCurrentTurn = () => {
    if (currentTurnServers.length > 0) {
      previousTurnServers = currentTurnServers;
    }
    currentTurnServers = [];
    hasLinkedContextForTurn = false;
  };

  for (const item of items) {
    if (item.type === "message" && item.role === "user") {
      closeCurrentTurn();
      turnIndex += 1;
      lastServer = null;
      continue;
    }
    if (item.type !== "tool" || !item.toolCall || turnIndex < 0) continue;

    const to = connectorNameForTool(item.toolCall);
    if (!to) continue;
    if (!currentTurnServers.includes(to)) currentTurnServers.push(to);

    if (!hasLinkedContextForTurn && previousTurnServers.length > 0) {
      for (const previousServer of previousTurnServers) {
        if (previousServer === to) continue;
        edges.push({
          id: edgeKey(previousServer, to, turnIndex, `context-${item.toolCall.id}`),
          from: previousServer,
          to,
          toolName: "contexte",
          toolId: `context-${item.toolCall.id}`,
          turnIndex,
          weight: 1,
          hasError: false,
          kind: "context",
          lastUsedAt: item.toolCall.createdAt,
          durationMs: item.toolCall.durationMs,
        });
      }
      hasLinkedContextForTurn = true;
    }

    const from = lastServer ?? to;
    edges.push({
      id: edgeKey(from, to, turnIndex, item.toolCall.id),
      from,
      to,
      toolName: item.toolCall.name,
      toolId: item.toolCall.id,
      turnIndex,
      weight: 1,
      hasError: item.toolCall.status === "error",
      kind: "tool",
      lastUsedAt: item.toolCall.createdAt,
      durationMs: item.toolCall.durationMs,
    });
    lastServer = to;
  }

  return edges;
}

export function mergeGraphEdges(edges: ConnectorGraphEdge[]): ConnectorGraphEdge[] {
  const map = new Map<string, ConnectorGraphEdge>();
  for (const e of edges) {
    const key =
      e.from === e.to
        ? `self|${e.turnIndex}|${e.from}`
        : `dependency|${[e.from, e.to].sort().join("<->")}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...e });
      continue;
    }
    existing.weight += e.weight;
    existing.hasError = existing.hasError || e.hasError;
    if (e.turnIndex >= existing.turnIndex) {
      existing.from = e.from;
      existing.to = e.to;
      existing.toolName = e.toolName;
      existing.toolId = e.toolId;
      existing.turnIndex = e.turnIndex;
      existing.kind = e.kind;
      existing.lastUsedAt = e.lastUsedAt ?? existing.lastUsedAt;
      existing.durationMs = e.durationMs ?? existing.durationMs;
    }
  }
  return [...map.values()];
}

export function buildGraphFromEdges(
  edges: ConnectorGraphEdge[],
  options?: { turnIndex?: number },
): ConnectorGraph {
  const filtered =
    options?.turnIndex != null
      ? edges.filter((e) => e.turnIndex === options.turnIndex)
      : edges;

  const aggregated = options?.turnIndex != null ? filtered : mergeGraphEdges(filtered);

  const nodeStats = new Map<
    string,
    {
      callCount: number;
      inDegree: number;
      outDegree: number;
      lastUsedAt?: string;
      latencySamples: number[];
      hasError: boolean;
    }
  >();

  const bump = (
    id: string,
    field: "callCount" | "inDegree" | "outDegree",
    edge?: ConnectorGraphEdge,
  ) => {
    const cur = nodeStats.get(id) ?? {
      callCount: 0,
      inDegree: 0,
      outDegree: 0,
      latencySamples: [],
      hasError: false,
    };
    cur[field] += 1;
    if (edge?.lastUsedAt && (!cur.lastUsedAt || edge.lastUsedAt > cur.lastUsedAt)) {
      cur.lastUsedAt = edge.lastUsedAt;
    }
    if (typeof edge?.durationMs === "number" && edge.durationMs >= 0) {
      cur.latencySamples.push(edge.durationMs);
    }
    if (edge?.hasError) {
      cur.hasError = true;
    }
    nodeStats.set(id, cur);
  };

  for (const e of aggregated) {
    bump(e.from, "callCount", e);
    bump(e.to, "callCount", e);
    bump(e.from, "outDegree", e);
    bump(e.to, "inDegree", e);
  }

  const nodes: ConnectorGraphNode[] = [...nodeStats.entries()].map(([id, stats]) => {
    const connections = stats.inDegree + stats.outDegree;
    return {
      id,
      serverName: id,
      callCount: stats.callCount,
      inDegree: stats.inDegree,
      outDegree: stats.outDegree,
      isHub: connections >= HUB_MIN_CONNECTIONS,
      lastUsedAt: stats.lastUsedAt,
      latencySamples: stats.latencySamples.slice(-12),
      hasError: stats.hasError,
    };
  });

  nodes.sort((a, b) => b.callCount - a.callCount);

  return { nodes, edges: aggregated };
}

export function buildGraphFromItems(
  items: GraphSourceItem[],
  options?: { turnIndex?: number },
): ConnectorGraph {
  return buildGraphFromEdges(buildEdgesFromItems(items), options);
}

export function graphEdgesFromEvents(events: GraphEdgeEvent[]): ConnectorGraphEdge[] {
  return events.flatMap((ev) => {
    const inferredTo = inferServerNameFromToolName(ev.toolName);
    const to = normalizeServerName(ev.to);
    const resolvedTo = to === "unknown" ? inferredTo : to;
    if (!resolvedTo) return [];
    const from = ev.from ? normalizeServerName(ev.from) : resolvedTo;
    const resolvedFrom = from === "unknown" ? resolvedTo : from;
    return {
      id: edgeKey(resolvedFrom, resolvedTo, ev.turnIndex, ev.toolId),
      from: resolvedFrom,
      to: resolvedTo,
      toolName: ev.toolName,
      toolId: ev.toolId,
      turnIndex: ev.turnIndex,
      weight: 1,
      hasError: Boolean(ev.error),
      kind: "tool",
      lastUsedAt: new Date().toISOString(),
      durationMs: ev.durationMs,
    };
  });
}

export function buildGraphFromEvents(
  events: GraphEdgeEvent[],
  options?: { turnIndex?: number },
): ConnectorGraph {
  return buildGraphFromEdges(graphEdgesFromEvents(events), options);
}

/** Couleur de marque approximative par connecteur (affichage graphe). */
export function connectorAccentColor(serverName: string): string {
  const key = serverName.toLowerCase();
  if (key.includes("postgres") || key.includes("postgresql")) return "#336791";
  if (key.includes("salesforce")) return "#00A1E0";
  if (key.includes("servicenow")) return "#62D84E";
  if (key.includes("zendesk")) return "#03363D";
  if (key.includes("jira") || key.includes("atlassian")) return "#0052CC";
  if (key.includes("dagster")) return "#6C5CE7";
  if (key.includes("openmetadata") || key.includes("metadata")) return "#FF6B35";
  if (key.includes("github")) return "#24292F";
  if (key.includes("tableau")) return "#1F77B4";
  if (key.includes("metabase")) return "#509EE3";
  if (key.includes("hubspot")) return "#FF7A59";
  if (key.includes("mulesoft")) return "#00A0DF";
  if (key.includes("linear")) return "#5E6AD2";
  if (key.includes("monday")) return "#FF3D57";
  if (key.includes("n8n")) return "#EA4B71";
  return "#64748b";
}
