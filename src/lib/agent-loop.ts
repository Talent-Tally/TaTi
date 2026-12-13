import type { LlmMessage } from "@/lib/llm/types";

/** Préfixe des relances internes. Elles ne sont pas affichées ni enregistrées comme messages utilisateur. */
export const CONTINUE_PREFIX = "TATI_CONTINUE:";

export const NO_SEARCH_NUDGE =
  `${CONTINUE_PREFIX} Tu n'as pas encore interrogé les systèmes connectés. ` +
  "Appelle maintenant les outils pertinents, plusieurs à la fois si la question touche plusieurs systèmes, " +
  "puis réponds uniquement à partir de leurs résultats. Ne conclus pas avant cette recherche.";

export const EMPTY_NUDGE =
  `${CONTINUE_PREFIX} La réponse est vide. ` +
  "Si les résultats déjà obtenus ne suffisent pas, continue d'interroger les systèmes connectés. " +
  "Ensuite rédige la réponse finale à partir de ces résultats, sans t'arrêter avant.";

export const STUCK_NUDGE =
  `${CONTINUE_PREFIX} Ces appels ont déjà été exécutés avec les mêmes arguments. ` +
  "Lis les résultats déjà obtenus. S'il manque une information, appelle d'autres outils ou change les arguments. " +
  "Sinon, rédige maintenant la réponse finale.";

export const SYNTH_NUDGE =
  `${CONTINUE_PREFIX} Rédige maintenant la réponse finale à partir des résultats d'outils déjà présents dans la conversation. ` +
  "N'invente aucune donnée absente de ces résultats. Si un système a échoué, dis-le, et réponds avec ce qui a été trouvé.";

const MAX_PROVIDER_RETRIES = 4;
const MAX_EMPTY_NUDGES = 6;
const MAX_NO_SEARCH_NUDGES = 2;
const MAX_STUCK_NUDGES = 3;

export type AgentStep =
  | { action: "abort" }
  | { action: "retry_provider" }
  | { action: "run_tools" }
  | { action: "nudge"; kind: "empty" | "no_search" | "stuck"; message: string }
  | { action: "answer" }
  | { action: "fallback" };

export type AgentStepInput = {
  aborted: boolean;
  streamErrored: boolean;
  providerErrorStreak: number;
  /** Quand vrai, le modèle doit conclure avec les résultats déjà collectés. */
  forceAnswer: boolean;
  toolCallCount: number;
  freshToolCallCount: number;
  assistantText: string;
  hasSearched: boolean;
  toolsAvailable: boolean;
  emptyStreak: number;
  noSearchStreak: number;
  stuckStreak: number;
};

/**
 * Décide la suite d'un tour de recherche.
 * Le nombre d'itérations n'est pas une entrée : une recherche qui progresse
 * (nouveaux outils) continue jusqu'à une réponse ou un arrêt utilisateur.
 */
export function decideAgentStep(input: AgentStepInput): AgentStep {
  if (input.aborted) return { action: "abort" };

  if (input.streamErrored) {
    if (input.providerErrorStreak < MAX_PROVIDER_RETRIES) return { action: "retry_provider" };
    return { action: "fallback" };
  }

  // Un nouvel appel d'outil relance la recherche, même en phase de synthèse.
  if (input.toolCallCount > 0 && input.freshToolCallCount > 0) return { action: "run_tools" };

  if (input.forceAnswer) {
    if (input.assistantText.trim()) return { action: "answer" };
    return { action: "fallback" };
  }

  if (input.toolCallCount > 0) {
    if (input.stuckStreak < MAX_STUCK_NUDGES) {
      return { action: "nudge", kind: "stuck", message: STUCK_NUDGE };
    }
    return { action: "fallback" };
  }

  const text = input.assistantText.trim();
  if (!text) {
    if (input.emptyStreak < MAX_EMPTY_NUDGES) {
      return { action: "nudge", kind: "empty", message: EMPTY_NUDGE };
    }
    return { action: "fallback" };
  }

  if (input.toolsAvailable && !input.hasSearched && input.noSearchStreak < MAX_NO_SEARCH_NUDGES) {
    return { action: "nudge", kind: "no_search", message: NO_SEARCH_NUDGE };
  }

  return { action: "answer" };
}

function messageText(message: LlmMessage): string {
  if (message.role === "tool") return message.content;
  if (typeof message.content === "string") return message.content;
  if (message.role === "assistant") return message.content;
  return message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

export function isInternalNudge(message: LlmMessage): boolean {
  return message.role === "user" && messageText(message).startsWith(CONTINUE_PREFIX);
}

/**
 * Garde tout le tour en cours (question + tous les résultats d'outils),
 * et seulement un extrait de l'historique précédent.
 * Couper le tour en cours faisait oublier des systèmes déjà interrogés.
 */
export function selectMessagesForModel(messages: LlmMessage[], olderLimit: number): LlmMessage[] {
  const system = messages.filter((message) => message.role === "system");
  const rest = messages.filter((message) => message.role !== "system");

  let activeStart = 0;
  for (let i = rest.length - 1; i >= 0; i--) {
    const message = rest[i];
    if (message.role === "user" && !isInternalNudge(message)) {
      activeStart = i;
      break;
    }
  }

  let olderStart = Math.max(0, activeStart - Math.max(0, olderLimit));
  while (olderStart > 0 && rest[olderStart]?.role !== "user") olderStart -= 1;

  return [...system, ...rest.slice(olderStart, activeStart), ...rest.slice(activeStart)];
}

export function answerFromCollectedResults(toolContents: string[]): string {
  const chunks = toolContents.map((content) => content.trim()).filter(Boolean);
  if (chunks.length === 0) {
    return "La recherche n'a pas obtenu de résultat des systèmes connectés. Tu peux relancer la question, ou l'arrêter si tu veux changer de demande.";
  }
  const rendered = chunks
    .map((content, index) => {
      const body =
        content.length > 6000
          ? `${content.slice(0, 4500)}\n\n…\n\n${content.slice(-1200)}`
          : content;
      return `### Résultat ${index + 1}\n\n${body}`;
    })
    .join("\n\n");
  return `Voici les résultats recueillis auprès des systèmes connectés :\n\n${rendered}`;
}
