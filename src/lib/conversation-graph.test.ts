import { describe, expect, it } from "vitest";
import {
  buildEdgesFromItems,
  buildGraphFromEdges,
  buildGraphFromEvents,
  buildGraphFromItems,
  buildTurnsFromItems,
  connectorAccentColor,
  graphEdgesFromEvents,
  mergeGraphEdges,
  normalizeServerName,
  type GraphSourceItem,
} from "./conversation-graph";

const sampleItems: GraphSourceItem[] = [
  { type: "message", id: "u1", role: "user", content: "Analyse les ventes" },
  {
    type: "tool",
    id: "t1",
    toolCall: { id: "tc1", name: "query", serverName: "PostgreSQL", status: "done" },
  },
  {
    type: "tool",
    id: "t2",
    toolCall: { id: "tc2", name: "search", serverName: "OpenMetadata", status: "done" },
  },
  {
    type: "tool",
    id: "t3",
    toolCall: { id: "tc3", name: "run", serverName: "Dagster", status: "done" },
  },
  { type: "message", id: "u2", role: "user", content: "Crée un ticket" },
  {
    type: "tool",
    id: "t4",
    toolCall: { id: "tc4", name: "create_issue", serverName: "Jira", status: "done" },
  },
];

describe("conversation-graph", () => {
  it("builds turns from user messages", () => {
    const turns = buildTurnsFromItems(sampleItems);
    expect(turns).toHaveLength(2);
    expect(turns[0].toolCount).toBe(3);
    expect(turns[0].servers).toContain("PostgreSQL");
    expect(turns[1].toolCount).toBe(1);
  });

  it("builds sequential connector edges within a turn", () => {
    const edges = buildEdgesFromItems(sampleItems);
    expect(edges).toHaveLength(7);
    expect(edges[0].from).toBe("PostgreSQL");
    expect(edges[0].to).toBe("PostgreSQL");
    expect(edges[1].from).toBe("PostgreSQL");
    expect(edges[1].to).toBe("OpenMetadata");
    expect(edges[2].to).toBe("Dagster");
    expect(edges[3]).toMatchObject({
      from: "PostgreSQL",
      to: "Jira",
      kind: "context",
      turnIndex: 1,
    });
  });

  it("filters macro graph by turn", () => {
    const macro = buildGraphFromItems(sampleItems);
    expect(macro.nodes.length).toBeGreaterThan(0);

    const micro = buildGraphFromItems(sampleItems, { turnIndex: 0 });
    expect(micro.edges.every((e) => e.turnIndex === 0)).toBe(true);
    expect(micro.nodes.map((n) => n.serverName)).not.toContain("Jira");
  });

  it("merges duplicate edges in macro view", () => {
    const dup = [
      ...buildEdgesFromItems(sampleItems),
      {
        id: "x",
        from: "PostgreSQL",
        to: "OpenMetadata",
        toolName: "search",
        toolId: "tc2b",
        turnIndex: 0,
        weight: 1,
        hasError: false,
      },
    ];
    const merged = mergeGraphEdges(dup);
    const pgOm = merged.find((e) => e.from === "PostgreSQL" && e.to === "OpenMetadata");
    expect(pgOm?.weight).toBe(2);
  });

  it("keeps a single macro dependency between two systems", () => {
    const merged = mergeGraphEdges([
      {
        id: "a",
        from: "Dagster",
        to: "PostgreSQL",
        toolName: "contexte",
        toolId: "a",
        turnIndex: 1,
        weight: 1,
        hasError: false,
        kind: "context",
      },
      {
        id: "b",
        from: "PostgreSQL",
        to: "Dagster",
        toolName: "contexte",
        toolId: "b",
        turnIndex: 3,
        weight: 1,
        hasError: false,
        kind: "context",
      },
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      from: "PostgreSQL",
      to: "Dagster",
      weight: 2,
      kind: "context",
    });
  });

  it("materializes context dependency between prior and current connectors", () => {
    const items: GraphSourceItem[] = [
      { type: "message", id: "u1", role: "user", content: "Liste les tables bronze" },
      {
        type: "tool",
        id: "t1",
        toolCall: { id: "tc1", name: "query", serverName: "PostgreSQL", status: "done" },
      },
      { type: "message", id: "u2", role: "user", content: "Lesquelles sont dans Dagster ?" },
      {
        type: "tool",
        id: "t2",
        toolCall: { id: "tc2", name: "repositories", serverName: "Dagster", status: "done" },
      },
    ];

    const micro = buildGraphFromItems(items, { turnIndex: 1 });
    expect(micro.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: "PostgreSQL",
          to: "Dagster",
          kind: "context",
        }),
      ]),
    );
    expect(micro.nodes.map((n) => n.serverName)).toEqual(
      expect.arrayContaining(["PostgreSQL", "Dagster"]),
    );
  });

  it("keeps connector nodes for single-server turns through internal usage edges", () => {
    const items: GraphSourceItem[] = [
      { type: "message", id: "u1", role: "user", content: "Liste les runs Dagster" },
      {
        type: "tool",
        id: "t1",
        toolCall: { id: "tc1", name: "recent_runs", serverName: "Dagster", status: "done" },
      },
    ];

    const graph = buildGraphFromItems(items, { turnIndex: 0 });
    expect(graph.nodes.map((n) => n.serverName)).toContain("Dagster");
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from: "Dagster", to: "Dagster", kind: "tool" }),
      ]),
    );
  });

  it("does not create an unknown connector when the server cannot be resolved", () => {
    const items: GraphSourceItem[] = [
      { type: "message", id: "u1", role: "user", content: "Génère un PDF" },
      {
        type: "tool",
        id: "t1",
        toolCall: { id: "tc1", name: "create_pdf", serverName: "—", status: "done" },
      },
      {
        type: "tool",
        id: "t2",
        toolCall: { id: "tc2", name: "mystery_tool", serverName: "—", status: "done" },
      },
    ];

    const graph = buildGraphFromItems(items, { turnIndex: 0 });
    expect(graph.nodes.map((n) => n.serverName)).toContain("PDF Generator");
    expect(graph.nodes.map((n) => n.serverName)).not.toContain("unknown");
  });

  it("normalizes placeholder server names", () => {
    expect(normalizeServerName("")).toBe("unknown");
    expect(normalizeServerName("—")).toBe("unknown");
    expect(normalizeServerName("  GitHub  ")).toBe("GitHub");
  });

  it("uses default preview when user message is empty", () => {
    const turns = buildTurnsFromItems([
      { type: "message", id: "u1", role: "user", content: "   " },
    ]);
    expect(turns[0].preview).toBe("Question 1");
  });

  it("ignores tool calls before the first user turn", () => {
    const edges = buildEdgesFromItems([
      {
        type: "tool",
        id: "t0",
        toolCall: { id: "tc0", name: "orphan", serverName: "PostgreSQL", status: "done" },
      },
      { type: "message", id: "u1", role: "user", content: "Hello" },
    ]);
    expect(edges).toEqual([]);
  });

  it("infers connector names from tool names when server is missing", () => {
    const items: GraphSourceItem[] = [
      { type: "message", id: "u1", role: "user", content: "Sync" },
      {
        type: "tool",
        id: "t1",
        toolCall: { id: "tc1", name: "notion_search", serverName: "—", status: "done" },
      },
      {
        type: "tool",
        id: "t2",
        toolCall: { id: "tc2", name: "github_list_repos", serverName: "—", status: "error" },
      },
      {
        type: "tool",
        id: "t3",
        toolCall: { id: "tc3", name: "gitlab_projects", serverName: "—", status: "done" },
      },
      {
        type: "tool",
        id: "t4",
        toolCall: { id: "tc4", name: "slack_post", serverName: "—", status: "done" },
      },
      {
        type: "tool",
        id: "t5",
        toolCall: { id: "tc5", name: "discord_send", serverName: "—", status: "done" },
      },
      {
        type: "tool",
        id: "t6",
        toolCall: { id: "tc6", name: "filesystem_read", serverName: "—", status: "done" },
      },
      {
        type: "tool",
        id: "t7",
        toolCall: { id: "tc7", name: "n8n_list_workflows", serverName: "—", status: "done" },
      },
      {
        type: "tool",
        id: "t8",
        toolCall: { id: "tc8", name: "metadata_search", serverName: "—", status: "done" },
      },
    ];
    const graph = buildGraphFromItems(items, { turnIndex: 0 });
    const names = graph.nodes.map((n) => n.serverName);
    expect(names).toEqual(
      expect.arrayContaining([
        "Notion",
        "GitHub",
        "GitLab",
        "Slack",
        "Discord",
        "Filesystem",
        "n8n",
        "OpenMetadata",
      ]),
    );
    expect(graph.nodes.find((n) => n.serverName === "GitHub")?.hasError).toBe(true);
  });

  it("merges self edges within the same turn", () => {
    const merged = mergeGraphEdges([
      {
        id: "a",
        from: "Dagster",
        to: "Dagster",
        toolName: "a",
        toolId: "a",
        turnIndex: 0,
        weight: 1,
        hasError: false,
      },
      {
        id: "b",
        from: "Dagster",
        to: "Dagster",
        toolName: "b",
        toolId: "b",
        turnIndex: 0,
        weight: 1,
        hasError: true,
      },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].weight).toBe(2);
    expect(merged[0].hasError).toBe(true);
  });

  it("keeps the newest metadata when merging duplicate edges", () => {
    const merged = mergeGraphEdges([
      {
        id: "new",
        from: "A",
        to: "B",
        toolName: "new-tool",
        toolId: "new",
        turnIndex: 2,
        weight: 1,
        hasError: false,
        lastUsedAt: "2026-05-02T00:00:00.000Z",
        durationMs: 42,
      },
      {
        id: "old",
        from: "A",
        to: "B",
        toolName: "old-tool",
        toolId: "old",
        turnIndex: 0,
        weight: 1,
        hasError: false,
        lastUsedAt: "2026-05-01T00:00:00.000Z",
      },
    ]);
    expect(merged[0]).toMatchObject({
      toolName: "new-tool",
      toolId: "new",
      turnIndex: 2,
      durationMs: 42,
    });
  });

  it("builds node stats with latency samples and hub detection", () => {
    const graph = buildGraphFromEdges([
      {
        id: "1",
        from: "Hub",
        to: "A",
        toolName: "t",
        toolId: "1",
        turnIndex: 0,
        weight: 1,
        hasError: true,
        durationMs: 50,
        lastUsedAt: "2026-05-02T00:00:00.000Z",
      },
      {
        id: "2",
        from: "Hub",
        to: "B",
        toolName: "t",
        toolId: "2",
        turnIndex: 0,
        weight: 1,
        hasError: false,
        durationMs: 30,
        lastUsedAt: "2026-05-01T00:00:00.000Z",
      },
      {
        id: "3",
        from: "Hub",
        to: "C",
        toolName: "t",
        toolId: "3",
        turnIndex: 0,
        weight: 1,
        hasError: false,
      },
      {
        id: "4",
        from: "A",
        to: "Hub",
        toolName: "t",
        toolId: "4",
        turnIndex: 0,
        weight: 1,
        hasError: false,
      },
    ]);
    const hub = graph.nodes.find((n) => n.serverName === "Hub");
    expect(hub?.isHub).toBe(true);
    expect(hub?.hasError).toBe(true);
    expect(hub?.latencySamples).toEqual(expect.arrayContaining([50, 30]));
    expect(hub?.latencySamples.length).toBeGreaterThanOrEqual(2);
  });

  it("builds edges from live graph events", () => {
    const edges = graphEdgesFromEvents([
      {
        turnIndex: 0,
        from: null,
        to: "unknown",
        toolId: "tc1",
        toolName: "github_list_repos",
      },
      {
        turnIndex: 0,
        from: "unknown",
        to: "PostgreSQL",
        toolId: "tc2",
        toolName: "postgres_query",
        error: true,
        durationMs: 120,
      },
      {
        turnIndex: 1,
        from: "PostgreSQL",
        to: "Dagster",
        toolId: "tc3",
        toolName: "dagster_run",
      },
      {
        turnIndex: 1,
        from: null,
        to: "unknown",
        toolId: "tc4",
        toolName: "mystery_action",
      },
    ]);
    expect(edges).toHaveLength(3);
    expect(edges[0]).toMatchObject({ from: "GitHub", to: "GitHub" });
    expect(edges[1]).toMatchObject({
      from: "PostgreSQL",
      to: "PostgreSQL",
      hasError: true,
      durationMs: 120,
    });
    expect(edges[2]).toMatchObject({ from: "PostgreSQL", to: "Dagster" });
  });

  it("builds a graph from live events", () => {
    const graph = buildGraphFromEvents(
      [
        {
          turnIndex: 0,
          from: "PostgreSQL",
          to: "GitHub",
          toolId: "tc1",
          toolName: "create_issue",
        },
        {
          turnIndex: 0,
          from: "GitHub",
          to: "Notion",
          toolId: "tc2",
          toolName: "notion_page",
        },
      ],
      { turnIndex: 0 },
    );
    expect(graph.edges).toHaveLength(2);
    expect(graph.nodes.map((n) => n.serverName)).toEqual(
      expect.arrayContaining(["PostgreSQL", "GitHub", "Notion"]),
    );
  });

  it.each([
    ["PostgreSQL", "#336791"],
    ["my-postgresql-db", "#336791"],
    ["Salesforce CRM", "#00A1E0"],
    ["ServiceNow", "#62D84E"],
    ["Zendesk", "#03363D"],
    ["Atlassian Jira", "#0052CC"],
    ["Dagster Cloud", "#6C5CE7"],
    ["OpenMetadata", "#FF6B35"],
    ["GitHub", "#24292F"],
    ["Tableau Server", "#1F77B4"],
    ["Metabase", "#509EE3"],
    ["HubSpot", "#FF7A59"],
    ["MuleSoft", "#00A0DF"],
    ["Linear app", "#5E6AD2"],
    ["monday board", "#FF3D57"],
    ["n8n builder", "#EA4B71"],
    ["Custom connector", "#64748b"],
  ] as const)("maps connector accent for %s", (name, color) => {
    expect(connectorAccentColor(name)).toBe(color);
  });
});
