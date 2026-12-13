import { describe, expect, it } from "vitest";
import {
  answerFromCollectedResults,
  decideAgentStep,
  selectMessagesForModel,
  type AgentStepInput,
} from "@/lib/agent-loop";
import type { LlmMessage } from "@/lib/llm/types";

function step(overrides: Partial<AgentStepInput> = {}): AgentStepInput {
  return {
    aborted: false,
    streamErrored: false,
    providerErrorStreak: 0,
    forceAnswer: false,
    toolCallCount: 0,
    freshToolCallCount: 0,
    assistantText: "",
    hasSearched: false,
    toolsAvailable: true,
    emptyStreak: 0,
    noSearchStreak: 0,
    stuckStreak: 0,
    ...overrides,
  };
}

describe("decideAgentStep", () => {
  it("exécute de nouveaux outils sans plafond d'itérations", () => {
    expect(decideAgentStep(step({ toolCallCount: 12, freshToolCallCount: 12 })).action).toBe(
      "run_tools",
    );
    expect(
      decideAgentStep(
        step({
          toolCallCount: 4,
          freshToolCallCount: 4,
          hasSearched: true,
          emptyStreak: 5,
          stuckStreak: 2,
        }),
      ).action,
    ).toBe("run_tools");
  });

  it("s'arrête seulement si l'utilisateur a annulé", () => {
    expect(
      decideAgentStep(step({ aborted: true, toolCallCount: 3, freshToolCallCount: 3 })).action,
    ).toBe("abort");
  });

  it("relance la recherche quand le modèle répond sans avoir interrogé les systèmes", () => {
    const decision = decideAgentStep(step({ assistantText: "Voici une réponse inventée." }));
    expect(decision.action).toBe("nudge");
    if (decision.action === "nudge") expect(decision.kind).toBe("no_search");
  });

  it("accepte une réponse texte quand aucun outil n'est connecté", () => {
    expect(
      decideAgentStep(
        step({ assistantText: "Bonjour.", toolsAvailable: false, hasSearched: false }),
      ).action,
    ).toBe("answer");
  });

  it("relance la recherche si la synthèse demande encore un nouvel outil", () => {
    expect(
      decideAgentStep(
        step({ forceAnswer: true, toolCallCount: 2, freshToolCallCount: 2, hasSearched: true }),
      ).action,
    ).toBe("run_tools");
  });

  it("accepte la réponse après une vraie recherche", () => {
    expect(
      decideAgentStep(step({ assistantText: "Trois tickets ouverts.", hasSearched: true })).action,
    ).toBe("answer");
  });

  it("relance si le modèle répète les mêmes appels, puis conclut", () => {
    expect(
      decideAgentStep(step({ toolCallCount: 2, freshToolCallCount: 0, stuckStreak: 0 })).action,
    ).toBe("nudge");
    expect(
      decideAgentStep(step({ toolCallCount: 2, freshToolCallCount: 0, stuckStreak: 3 })).action,
    ).toBe("fallback");
  });

  it("réessaie le provider puis demande une conclusion locale", () => {
    expect(decideAgentStep(step({ streamErrored: true, providerErrorStreak: 1 })).action).toBe(
      "retry_provider",
    );
    expect(decideAgentStep(step({ streamErrored: true, providerErrorStreak: 4 })).action).toBe(
      "fallback",
    );
  });

  it("ne s'arrête pas sur une réponse vide tant que les relances ne sont pas épuisées", () => {
    expect(decideAgentStep(step({ assistantText: "   ", emptyStreak: 5 })).action).toBe("nudge");
    expect(decideAgentStep(step({ assistantText: "", emptyStreak: 6 })).action).toBe("fallback");
  });
});

describe("selectMessagesForModel", () => {
  it("conserve tous les résultats du tour en cours, même au-delà de l'historique tronqué", () => {
    const older: LlmMessage[] = [{ role: "user", content: "ancienne question" }];
    const current: LlmMessage[] = [
      { role: "user", content: "cherche dans tous les systèmes" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "1", name: "list", arguments: {} }],
      },
      { role: "tool", content: "résultat slack", toolCallId: "1" },
      { role: "tool", content: "résultat jira", toolCallId: "2" },
    ];
    const padding: LlmMessage[] = Array.from({ length: 40 }, (_, index) => ({
      role: "user" as const,
      content: `bruit ${index}`,
    }));
    const selected = selectMessagesForModel([...padding, ...older, ...current], 0);
    const contents = selected.map((message) =>
      message.role === "tool" ? message.content : message.role === "user" ? message.content : "",
    );
    expect(contents).toContain("cherche dans tous les systèmes");
    expect(contents).toContain("résultat slack");
    expect(contents).toContain("résultat jira");
    expect(contents.filter((content) => String(content).startsWith("bruit"))).toHaveLength(0);
  });
});

describe("answerFromCollectedResults", () => {
  it("renvoie les résultats collectés plutôt qu'un message vide", () => {
    const text = answerFromCollectedResults(["tickets: 4", ""]);
    expect(text).toContain("tickets: 4");
    expect(text).not.toContain("profilage court");
  });
});
