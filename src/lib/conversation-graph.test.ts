import { describe, expect, it } from "vitest";
import {
  buildEdgesFromItems,
  buildGraphFromItems,
  buildTurnsFromItems,
  mergeGraphEdges,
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
});
