import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { mcpInitialize, mcpListTools, mcpCallTool } from "@/lib/mcp-client";
import { encodeToolName, decodeToolName, shortServerId } from "@/lib/tool-naming";
import { getAdapter } from "@/lib/llm/factory";
import type {
  LlmContentPart,
  LlmMessage,
  LlmProviderConfig,
  LlmTool,
  LlmToolCall,
} from "@/lib/llm/types";
import { getUserFromRequest, isAuthRequired } from "@/lib/auth.server";
import { pool } from "@/lib/db.server";
import { formatMcpScopeSystemHint, resolveMcpScope } from "@/lib/mcp-scope";
import { answerFromCollectedResults, decideAgentStep, SYNTH_NUDGE } from "@/lib/agent-loop";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

interface ChatRequestBody {
  conversationId: string;
  attachments?: ChatAttachment[];
}

type ChatAttachment = {
  type: "pdf" | "screenshot" | "image" | "spreadsheet";
  name: string;
  mediaType: string;
  data: string;
};

type ChatDbMessage = {
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  tool_calls?: unknown;
  tool_call_id?: string | null;
  tool_name?: string | null;
  server_name?: string | null;
};

type SseEvent =
  | { type: "token"; content: string }
  | { type: "tool_call_start"; id: string; name: string; serverName?: string; arguments: unknown }
  | { type: "tool_call_result"; id: string; result: unknown; error?: string }
  | {
      type: "graph_edge";
      turnIndex: number;
      from: string | null;
      to: string;
      toolId: string;
      toolName: string;
      error?: boolean;
      durationMs?: number;
    }
  | { type: "message_saved"; id: string; role: "assistant" | "tool" }
  | { type: "error"; message: string }
  | { type: "status"; message: string }
  | { type: "done" };

function lastConnectorInCurrentTurn(messages: ChatDbMessage[]): string | null {
  const currentTurnIndex = Math.max(0, messages.filter((m) => m.role === "user").length - 1);
  let turn = -1;
  let last: string | null = null;
  for (const m of messages) {
    if (m.role === "user") {
      turn += 1;
      continue;
    }
    if (m.role === "tool" && turn === currentTurnIndex && m.server_name) {
      last = m.server_name;
    }
  }
  return last;
}

/** Tri des outils MCP pour Anthropic : garder les actions n8n (API) avant la doc des nœuds. */
function anthropicMcpToolSortKey(encodedName: string): [number, string] {
  const dec = decodeToolName(encodedName);
  const base = dec?.toolName ?? encodedName;
  if (base.startsWith("n8n_")) {
    if (
      /^n8n_(create|get|list|delete|update|test|validate|generate|deploy|autofix|executions|health_check|workflow_versions|manage_|audit)_/.test(
        base,
      )
    ) {
      return [0, base];
    }
    return [1, base];
  }
  return [2, base];
}

/**
 * Réduit un JSON Schema pour limiter les tokens tout en gardant des propriétés exploitables
 * par Claude (évite le bug où tous les `parameters` étaient vides).
 */
function slimToolParameters(params: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    return { type: "object", properties: {} };
  }
  try {
    const raw = JSON.stringify(params);
    if (raw.length <= 8000) return params;
  } catch {
    return { type: "object", properties: {} };
  }
  return slimSchemaNode(params, 0, 7) as Record<string, unknown>;
}

function slimSchemaNode(node: unknown, depth: number, maxDepth: number): unknown {
  if (depth > maxDepth) return { type: "object" };
  if (node === null || typeof node !== "object") return node;
  if (Array.isArray(node)) {
    return node.slice(0, 40).map((x) => slimSchemaNode(x, depth + 1, maxDepth));
  }
  const o = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const skipKeys = new Set(["examples", "example", "$schema", "$defs", "definitions", "default"]);
  for (const key of Object.keys(o).sort()) {
    if (skipKeys.has(key)) continue;
    if (key === "description" && typeof o[key] === "string") {
      const d = o[key] as string;
      out[key] = d.length > 400 ? `${d.slice(0, 400)}…` : d;
      continue;
    }
    const v = o[key];
    if (key === "properties" && v && typeof v === "object" && !Array.isArray(v)) {
      const props = v as Record<string, unknown>;
      const propKeys = Object.keys(props);
      const required = Array.isArray(o.required)
        ? (o.required as unknown[]).filter((x): x is string => typeof x === "string")
        : [];
      const ordered = [
        ...required.filter((k) => k in props),
        ...propKeys.filter((k) => !required.includes(k)),
      ];
      const cap = 48;
      const keep = ordered.length <= cap ? ordered : ordered.slice(0, cap);
      const newProps: Record<string, unknown> = {};
      for (const k of keep) {
        if (props[k] !== undefined) newProps[k] = slimSchemaNode(props[k], depth + 1, maxDepth);
      }
      out.properties = newProps;
      if (required.length) {
        out.required = required.filter((k) => k in newProps);
      }
      continue;
    }
    out[key] = slimSchemaNode(v, depth + 1, maxDepth);
  }
  return out;
}

/** Allège les schémas, sans retirer d'outils : le nombre de systèmes ne doit pas bloquer la recherche. */
function presentTools(tools: LlmTool[]): LlmTool[] {
  return tools
    .slice()
    .sort((a, b) => {
      const [ta, na] = anthropicMcpToolSortKey(a.name);
      const [tb, nb] = anthropicMcpToolSortKey(b.name);
      if (ta !== tb) return ta - tb;
      return na.localeCompare(nb);
    })
    .map((t) => ({
      name: t.name,
      description: (t.description ?? "").slice(0, 420),
      parameters: slimToolParameters(t.parameters),
    }));
}

function sseLine(event: SseEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

const DISPLAY_ATTACHMENTS_MARKER = "tati-display-attachments";
const DISPLAY_ATTACHMENTS_REGEX = new RegExp(
  `\\n?\\n?<!-- ${DISPLAY_ATTACHMENTS_MARKER}:([^>]+) -->`,
);

function stripDisplayAttachmentMetadata(content: string): string {
  return content.replace(DISPLAY_ATTACHMENTS_REGEX, "").trim();
}

function lastUserText(messages: LlmMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "user") {
      if (typeof m.content === "string") return m.content;
      return m.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n");
    }
  }
  return "";
}

/** Détecte les questions où une réponse factuelle impose un outil MCP (schéma, SQL, comptages…). */
function userMessageSuggestsDataOrCatalogQuery(text: string): boolean {
  const t = text.trim();
  if (t.length < 4) return false;
  const lower = t.toLowerCase();
  if (/\b(information_schema|pg_catalog|pg_tables|pg_namespace)\b/i.test(lower)) return true;
  if (/\b(select|insert|update|delete|\bsql\b|requête|requete|query)\b/i.test(lower)) return true;
  if (
    /\b(tables?|tableaux|colonnes?|columns?|champs?|fields?|schéma|schema|catalog)\b/i.test(lower)
  )
    return true;
  if (/\b(bronze|silver|gold)\b/i.test(lower) && /\b(schéma|schema|table)\b/i.test(lower))
    return true;
  if (/\b(combien|how many|nombre|total|\bcount\b|statistiques|stats|moyenne|somme)\b/i.test(lower))
    return true;
  if (/\b(données|donnees|dataset|base de données|database|postgres)\b/i.test(lower)) return true;
  if (
    /\b(liste|liste-moi|list|énumère|enumere|montre|affiche|donne-moi|give me|show)\b/i.test(
      lower,
    ) &&
    /\b(tables?|colonnes?|columns?|schéma|schema|base)\b/i.test(lower)
  ) {
    return true;
  }
  return false;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

function toolCallSignature(tc: LlmToolCall): string {
  return `${tc.name}::${stableStringify(tc.arguments ?? {})}`;
}

function validChatAttachments(value: unknown): ChatAttachment[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x): x is ChatAttachment => {
      if (!x || typeof x !== "object") return false;
      const a = x as Record<string, unknown>;
      return (
        (a.type === "pdf" ||
          a.type === "screenshot" ||
          a.type === "image" ||
          a.type === "spreadsheet") &&
        typeof a.name === "string" &&
        typeof a.mediaType === "string" &&
        typeof a.data === "string" &&
        a.data.length > 0 &&
        a.data.length <= 15_000_000
      );
    })
    .slice(0, 4);
}

function attachmentParts(attachments: ChatAttachment[]): LlmContentPart[] {
  return attachments.map((a) => {
    if (a.type === "pdf") {
      return { type: "document", mediaType: a.mediaType, data: a.data, name: a.name };
    }
    if (a.type === "spreadsheet") {
      return {
        type: "text",
        text:
          `Fichier Excel/tableur joint: ${a.name} (${a.mediaType}). ` +
          "Le fichier est disponible dans l'interface pour ouverture/téléchargement, mais son contenu binaire n'est pas analysé nativement par ce provider.",
      };
    }
    return { type: "image", mediaType: a.mediaType, data: a.data, name: a.name };
  });
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: corsHeaders }),
      POST: async ({ request }) => {
        const authRequired = isAuthRequired();
        const user = await getUserFromRequest(request);
        if (authRequired && !user) {
          return new Response(JSON.stringify({ error: "Authentication required" }), {
            status: 401,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        let body: ChatRequestBody;
        try {
          body = await request.json();
        } catch {
          return new Response(JSON.stringify({ error: "Invalid JSON" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const { conversationId } = body;
        const requestAttachments = validChatAttachments(body.attachments);
        if (!conversationId || typeof conversationId !== "string") {
          return new Response(JSON.stringify({ error: "conversationId required" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        // 1. Load conversation to get its provider/model
        let convQuery = supabaseAdmin
          .from("conversations")
          .select("id, provider_id, model")
          .eq("id", conversationId);
        if (user) convQuery = convQuery.eq("user_id", user.id);
        const { data: conv } = await convQuery.single();

        if (!conv) {
          return new Response(JSON.stringify({ error: "Conversation not found" }), {
            status: 404,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        // 2. Resolve provider: explicit on conversation OR default
        let providerId = conv.provider_id as string | null;
        if (!providerId) {
          const defQuery = supabaseAdmin
            .from("llm_providers")
            .select("id")
            .eq("is_default", true)
            .eq("enabled", true);
          const { data: def } = await defQuery.maybeSingle();
          providerId = def?.id ?? null;
        }

        if (!providerId) {
          return new Response(
            JSON.stringify({
              error:
                "Aucun provider IA configuré. Va dans Paramètres → Providers IA et ajoutes-en au moins un (Claude, OpenAI, Mistral ou Ollama).",
            }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }

        const providerQuery = supabaseAdmin.from("llm_providers").select("*").eq("id", providerId);
        const { data: provider } = await providerQuery.single();

        if (!provider || !provider.enabled) {
          return new Response(JSON.stringify({ error: "Provider IA introuvable ou désactivé" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const providerConfig: LlmProviderConfig = {
          id: provider.id,
          kind: provider.kind,
          name: provider.name,
          api_key: provider.api_key,
          base_url: provider.base_url,
          default_model: provider.default_model,
          temperature: provider.temperature,
          max_tool_iterations: provider.max_tool_iterations,
        };

        const model = conv.model || provider.default_model;

        // 3. Load enabled MCP servers
        const { data: servers } = await supabaseAdmin
          .from("mcp_servers")
          .select("*")
          .eq("enabled", true);

        type McpServerRow = {
          id: string;
          name: string;
          url: string;
          headers: Record<string, string> | null;
        };
        let filteredServers: McpServerRow[] = (servers ?? []) as McpServerRow[];
        if (authRequired && user && user.role !== "admin") {
          const accessRows = await pool.query<{ mcp_server_id: string; allowed: boolean }>(
            `SELECT mcp_server_id, allowed
             FROM public.user_mcp_access
             WHERE user_id = $1`,
            [user.id] as never,
          );
          if (accessRows.rows.length > 0) {
            const allowedSet = new Set(
              accessRows.rows.filter((r) => r.allowed).map((r) => r.mcp_server_id),
            );
            filteredServers = filteredServers.filter((s) => allowedSet.has(s.id));
          }
        }

        // 4. Load conversation messages
        const { data: dbMessages } = await supabaseAdmin
          .from("messages")
          .select("*")
          .eq("conversation_id", conversationId)
          .order("created_at", { ascending: true });
        const promptDbMessages = ((dbMessages ?? []) as ChatDbMessage[]).map((message) => ({
          ...message,
          content: stripDisplayAttachmentMetadata(message.content),
        }));

        const abortSignal = request.signal;
        const mcpScopeIds = resolveMcpScope(filteredServers, promptDbMessages);
        const serversToConnect = mcpScopeIds
          ? filteredServers.filter((s) => mcpScopeIds.has(s.id))
          : filteredServers;
        const scopeServerNames =
          mcpScopeIds != null
            ? filteredServers.filter((s) => mcpScopeIds.has(s.id)).map((s) => s.name)
            : null;

        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const encoder = new TextEncoder();
            let streamClosed = false;
            const keepAlive = setInterval(() => {
              if (streamClosed || abortSignal.aborted) return;
              try {
                controller.enqueue(encoder.encode(`: ping\n\n`));
              } catch {
                streamClosed = true;
              }
            }, 12_000);
            const closeStream = () => {
              if (streamClosed) return;
              streamClosed = true;
              clearInterval(keepAlive);
              try {
                controller.close();
              } catch {
                /* déjà fermé */
              }
            };
            const send = (e: SseEvent) => {
              if (streamClosed) return;
              try {
                controller.enqueue(encoder.encode(sseLine(e)));
              } catch {
                streamClosed = true;
              }
            };

            try {
              // 5. Connect to MCP servers + gather tools (scoped if user named a server)
              const sessions = new Map<
                string,
                {
                  session: Awaited<ReturnType<typeof mcpInitialize>>;
                  serverName: string;
                  serverId: string;
                }
              >();
              const allTools: LlmTool[] = [];
              const originalToolNameByEncoded = new Map<string, string>();
              const sessionByToolName = new Map<
                string,
                {
                  session: Awaited<ReturnType<typeof mcpInitialize>>;
                  serverName: string;
                  serverId: string;
                }
              >();

              if (serversToConnect.length > 0) {
                send({
                  type: "status",
                  message: `Connexion à ${serversToConnect.length} système${serversToConnect.length > 1 ? "s" : ""}…`,
                });
              }
              const connections = await Promise.all(
                serversToConnect.map(async (srv) => {
                  try {
                    const headers = (srv.headers as Record<string, string>) || {};
                    const session = await mcpInitialize(
                      { url: srv.url, headers },
                      { signal: abortSignal },
                    );
                    const tools = await mcpListTools(session, { signal: abortSignal });
                    return { srv, session, tools, error: null as string | null };
                  } catch (e) {
                    if (abortSignal.aborted) throw e;
                    return {
                      srv,
                      session: null,
                      tools: [] as Awaited<ReturnType<typeof mcpListTools>>,
                      error: e instanceof Error ? e.message : "unknown",
                    };
                  }
                }),
              );
              if (abortSignal.aborted) {
                send({ type: "done" });
                closeStream();
                return;
              }
              for (const connection of connections) {
                if (connection.error || !connection.session) {
                  send({
                    type: "status",
                    message: `${connection.srv.name} est injoignable. La recherche continue sur les autres systèmes.`,
                  });
                  continue;
                }
                const sessionEntry = {
                  session: connection.session,
                  serverName: connection.srv.name,
                  serverId: connection.srv.id,
                };
                sessions.set(shortServerId(connection.srv.id), sessionEntry);
                for (const t of connection.tools) {
                  const encoded = encodeToolName(connection.srv.id, t.name);
                  const safeOriginal = t.name.replace(/[^a-zA-Z0-9_]/g, "_");
                  originalToolNameByEncoded.set(encoded, t.name);
                  sessionByToolName.set(encoded, sessionEntry);
                  sessionByToolName.set(t.name, sessionEntry);
                  sessionByToolName.set(safeOriginal, sessionEntry);
                  allTools.push({
                    name: encoded,
                    description: `[${connection.srv.name}] ${t.description ?? t.name}`,
                    parameters: (t.inputSchema as Record<string, unknown>) ?? {
                      type: "object",
                      properties: {},
                    },
                  });
                }
              }

              // 6. Build unified message array
              const messages: LlmMessage[] = [];
              let systemContent =
                "You are a helpful AI assistant with access to tools from multiple MCP servers. " +
                "When the user asks something that requires data, call the appropriate tools. " +
                "SEARCH UNTIL COMPLETE: If the question can span several connected systems, call the relevant tools in the same turn. " +
                "They run in parallel. The number of tools or systems is not a limit and must not stop the search. " +
                "After results arrive, read them. If the answer is still incomplete, a system failed, or a result is partial or empty, call more tools or try different arguments. " +
                "Do not stop after the first successful call. Finish only when you can answer from the gathered results. " +
                "The user may stop the search; you must not stop it early. " +
                "Do not repeat an identical tool call. Change the query or switch systems instead. " +
                "After receiving tool results, summarize them clearly for the user. " +
                "Always answer in the same language the user used. " +
                "BREVITY AND PRIVACY OF REASONING: Do not show long chain-of-thought, step-by-step internal reasoning, or raw tool/SQL dumps. " +
                "At most one short line of what you did (e.g. 'Requête sur le schéma bronze') is OK, then give results: tables, chart blocks, short insights. " +
                "If the user did not ask for an audit log, do not list every micro-step. " +
                "DATABASE FACTUALITY (critical): For schemas, table names, column names, row counts, or any catalog/metadata question, you MUST call the appropriate database/MCP tool first and copy ONLY what the tool returns. " +
                "NEVER invent, guess, or recall table lists from training data — lists like customers, orders, products, employees, shippers, territories, Northwind-style names are often hallucinations. " +
                "If the user asks for tables in schema bronze (or any schema), run a real query (e.g. via information_schema.tables / pg_catalog filtering table_schema) through the tool before answering. " +
                "If no tool has run yet for that question, do not answer with a bullet list of tables; call the tool. If the tool errors or returns empty, say so — do not substitute a plausible fake list. " +
                "Never invent numbers: every figure and label must come from tool results (or from the user's message). If a tool failed, say so briefly and fix once. " +
                "When you present numbers, trends, or query results, use GitHub-flavored markdown tables when a table helps readability. " +
                "VISUALIZATION (required when the user asks for a graph, chart, plot, or in French: graphe, graphique, visualisation, courbe, histogramme, diagramme): " +
                "The product UI can also draw a bar chart directly from tabular tool output, but you should still add a ```chart block so the answer is self-contained. " +
                "You MUST include in your reply a markdown fenced code block whose info string is exactly the word chart (i.e. opening line must be three backticks, then chart, then newline, then raw JSON only, then closing three backticks). " +
                "The UI renders that block as an interactive chart. A table alone is NOT sufficient when the user asked for a graph; always add the chart block with real values from tool results. " +
                "If there are many rows, chart the top 15–25 categories to keep the graph readable. " +
                "JSON schemas (no comments, no trailing commas): " +
                "bar/line: " +
                '{"type":"bar"|"line","title":"string optional","categories":["c1","c2"],"series":[{"name":"label","data":[1,2]}]}. ' +
                "pie: " +
                '{"type":"pie","title":"string optional","data":[{"name":"A","value":10}]}. ' +
                "MINIMAL WORKING bar example (copy this shape; replace strings and numbers with tool results): " +
                "```chart\\n" +
                '{"type":"bar","title":"Courses par client","categories":["Client A","Client B"],"series":[{"name":"Courses","data":[12,7]}]}\\n' +
                "``` " +
                'The keys MUST be exactly "categories" (array of strings) and "series" (array of objects with "name" and "data" array of numbers, same length as categories). ' +
                "Do not use only a table for graph requests. Do not invent data. Use charts when they clarify comparisons.";
              // Gemini (OpenAI-compatible endpoint) often answers catalog questions from training data without calling tools; OpenAI models tend to respect tool use more reliably on the same prompt.
              if (
                String(providerConfig.kind ?? "")
                  .toLowerCase()
                  .trim() === "gemini"
              ) {
                systemContent +=
                  " GEMINI_TOOL_FIRST (non-negotiable): On database catalog questions (schemas, tables, columns, counts), your response MUST start by invoking the MCP/database tool — never stream a bullet list of table names until after tool results exist in this turn. " +
                  "Outputting demo names (customers, orders, Northwind-style) without a successful tool call is a failure; stop and call the tool first.";
              }
              const hasN8nApiTools = allTools.some((t) => {
                const d = decodeToolName(t.name);
                return d?.toolName?.startsWith("n8n_") ?? false;
              });
              if (hasN8nApiTools) {
                systemContent +=
                  " N8N / WORKFLOW AUTOMATION: When the user asks to create, list, update, delete, test, or validate n8n workflows (or nodes inside them), you MUST call the appropriate n8n_* tools exposed in this session. " +
                  "Use each tool's input schema: pass real workflow JSON or IDs as required. Prefer n8n_list_workflows / n8n_get_workflow before edits when the user references an existing workflow. " +
                  "search_nodes and get_node are for documentation only — they do not create workflows. Never claim n8n API tools are missing if n8n_* tools are available.";
              }
              if (scopeServerNames && scopeServerNames.length > 0) {
                systemContent += formatMcpScopeSystemHint(scopeServerNames);
                if (allTools.length === 0) {
                  systemContent += ` MCP_SCOPE_UNAVAILABLE: The user scoped this request to ${scopeServerNames.join(", ")} but no tools from that server are connected (disabled, connection error, or missing credentials). Explain that clearly — do not use other MCP servers.`;
                }
              }
              if (allTools.length === 0 && !scopeServerNames?.length) {
                systemContent +=
                  " NO_TOOLS_CONNECTED: This session has zero MCP tools. You cannot run live database or schema queries. Do NOT invent table names, SQL results, row counts, or catalog contents. If the user asks for real data, say clearly that no MCP data tools are connected and they must enable an MCP server in the app settings.";
              }
              const connectedNames = [...sessions.values()].map((entry) => entry.serverName);
              if (connectedNames.length > 0) {
                systemContent +=
                  ` CONNECTED_SYSTEMS (${connectedNames.length}): ${connectedNames.join(", ")}. ` +
                  "Query every system that can hold the answer, in the same turn when possible. Do not stop after the first one.";
              }
              messages.push({
                role: "system",
                content: systemContent,
              });
              for (const m of promptDbMessages) {
                if (m.role === "tool") {
                  messages.push({
                    role: "tool",
                    content: m.content,
                    toolCallId: m.tool_call_id ?? "",
                    toolName: m.tool_name ?? undefined,
                  });
                } else if (m.role === "assistant") {
                  const tcs =
                    (m.tool_calls as Array<{
                      id: string;
                      function: { name: string; arguments: string };
                    }> | null) ?? [];
                  const toolCalls =
                    tcs.length > 0
                      ? tcs.map((tc) => ({
                          id: tc.id,
                          name: tc.function?.name ?? "",
                          arguments: (() => {
                            try {
                              return typeof tc.function?.arguments === "string"
                                ? JSON.parse(tc.function.arguments)
                                : (tc.function?.arguments ?? {});
                            } catch {
                              return {};
                            }
                          })(),
                        }))
                      : undefined;
                  messages.push({
                    role: "assistant",
                    content: m.content,
                    ...(toolCalls ? { toolCalls } : {}),
                  });
                } else if (m.role === "user") {
                  const userContent = m.content.trim();
                  if (userContent) {
                    messages.push({ role: "user", content: userContent });
                  } else if (
                    requestAttachments.length > 0 &&
                    m === promptDbMessages[promptDbMessages.length - 1]
                  ) {
                    messages.push({ role: "user", content: "Analyse les pièces jointes." });
                  }
                }
              }
              if (requestAttachments.length > 0) {
                let attachedToUserMessage = false;
                for (let i = messages.length - 1; i >= 0; i--) {
                  const msg = messages[i];
                  if (msg.role !== "user") continue;
                  const contentText =
                    typeof msg.content === "string" && msg.content.trim()
                      ? msg.content.trim()
                      : "Analyse les pièces jointes.";
                  messages[i] = {
                    role: "user",
                    content: [
                      {
                        type: "text",
                        text:
                          contentText +
                          "\n\nAnalyse les pièces jointes ci-dessous et réponds à la demande utilisateur en t'appuyant sur leur contenu.",
                      },
                      ...attachmentParts(requestAttachments),
                    ],
                  };
                  attachedToUserMessage = true;
                  break;
                }
                if (!attachedToUserMessage) {
                  messages.push({
                    role: "user",
                    content: [
                      {
                        type: "text",
                        text: "Analyse les pièces jointes ci-dessous et réponds à la demande utilisateur en t'appuyant sur leur contenu.",
                      },
                      ...attachmentParts(requestAttachments),
                    ],
                  });
                }
              }

              // 7. Agent loop. Pas de plafond d'itérations : on fouille tant que
              // de nouveaux outils sont demandés, sauf arrêt explicite de l'utilisateur.
              const adapter = getAdapter(providerConfig);
              const seenToolSignatures = new Set<string>();
              let emittedAnyAssistantText = false;
              let clientAborted = false;
              const currentTurnIndex = Math.max(
                0,
                promptDbMessages.filter((m) => m.role === "user").length - 1,
              );
              let lastConnectorInTurn = lastConnectorInCurrentTurn(promptDbMessages);
              let hasSearched = false;
              let tokensLive = false;
              let forceAnswer = false;
              let providerErrorStreak = 0;
              let lastProviderError = "";
              let emptyStreak = 0;
              let noSearchStreak = 0;
              let stuckStreak = 0;
              const offeredTools = presentTools(allTools);

              const flushText = (text: string) => {
                if (!text) return;
                emittedAnyAssistantText = true;
                send({ type: "token", content: text });
              };

              const persistAssistant = async (content: string, toolCalls: LlmToolCall[]) => {
                const dbToolCalls =
                  toolCalls.length > 0
                    ? toolCalls.map((tc) => ({
                        id: tc.id,
                        type: "function",
                        function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
                      }))
                    : null;
                const { data: assistantSaved } = await supabaseAdmin
                  .from("messages")
                  .insert({
                    conversation_id: conversationId,
                    user_id: user?.id ?? null,
                    role: "assistant",
                    content,
                    tool_calls: dbToolCalls,
                  })
                  .select()
                  .single();
                if (assistantSaved) {
                  send({ type: "message_saved", id: assistantSaved.id, role: "assistant" });
                }
              };

              const executeToolCalls = async (calls: LlmToolCall[]) => {
                const fromConnector = lastConnectorInTurn;
                const serverNames = [
                  ...new Set(
                    calls
                      .map((tc) => {
                        const decoded = decodeToolName(tc.name);
                        const sessionEntry = decoded
                          ? sessions.get(decoded.serverShortId)
                          : sessionByToolName.get(tc.name);
                        return sessionEntry?.serverName;
                      })
                      .filter((name): name is string => Boolean(name)),
                  ),
                ];
                send({
                  type: "status",
                  message:
                    serverNames.length > 0
                      ? `Recherche en parallèle sur ${serverNames.length} système${serverNames.length > 1 ? "s" : ""} : ${serverNames.join(", ")}`
                      : `Recherche en parallèle sur ${calls.length} outil${calls.length > 1 ? "s" : ""}…`,
                });

                const plan = calls.map((tc) => {
                  const sig = toolCallSignature(tc);
                  const duplicate = seenToolSignatures.has(sig);
                  if (!duplicate) seenToolSignatures.add(sig);
                  return { tc, duplicate };
                });
                const completed = new Set<string>();

                await Promise.all(
                  plan.map(async ({ tc, duplicate }) => {
                    if (abortSignal.aborted) return;
                    const decoded = decodeToolName(tc.name);
                    const sessionEntry = decoded
                      ? sessions.get(decoded.serverShortId)
                      : sessionByToolName.get(tc.name);
                    const toServerName = sessionEntry?.serverName ?? null;
                    const toolDisplayName = decoded?.toolName ?? tc.name;

                    send({
                      type: "tool_call_start",
                      id: tc.id,
                      name: toolDisplayName,
                      serverName: toServerName ?? undefined,
                      arguments: tc.arguments,
                    });

                    const toolStartedAt = Date.now();
                    let toolResultText = "";
                    let toolError: string | undefined;
                    if (duplicate) {
                      toolError =
                        "Appel déjà effectué avec les mêmes arguments. Les résultats précédents restent valables.";
                      toolResultText = JSON.stringify({ warning: toolError, tool: tc.name });
                    } else if (
                      mcpScopeIds &&
                      sessionEntry &&
                      !mcpScopeIds.has(sessionEntry.serverId)
                    ) {
                      toolError = `Hors périmètre : seul(s) ${scopeServerNames?.join(", ") ?? "le serveur demandé"} — pas d'autres MCP pour ce tour.`;
                      toolResultText = JSON.stringify({ error: toolError });
                    } else if (!sessionEntry || !decoded) {
                      toolError = `Tool "${tc.name}" not found on any connected MCP server`;
                      toolResultText = JSON.stringify({ error: toolError });
                    } else {
                      try {
                        const originalToolName =
                          originalToolNameByEncoded.get(tc.name) ?? decoded.toolName;
                        const result = await mcpCallTool(
                          sessionEntry.session,
                          originalToolName,
                          tc.arguments,
                          { signal: abortSignal },
                        );
                        if (abortSignal.aborted) return;
                        toolResultText =
                          typeof result === "string" ? result : JSON.stringify(result, null, 2);
                      } catch (e) {
                        if (abortSignal.aborted) return;
                        toolError = e instanceof Error ? e.message : "Tool execution failed";
                        toolResultText = JSON.stringify({ error: toolError });
                      }
                    }

                    if (abortSignal.aborted) return;

                    send({
                      type: "tool_call_result",
                      id: tc.id,
                      result: (() => {
                        try {
                          return JSON.parse(toolResultText);
                        } catch {
                          return toolResultText;
                        }
                      })(),
                      error: toolError,
                    });

                    send({
                      type: "graph_edge",
                      turnIndex: currentTurnIndex,
                      from: fromConnector,
                      to: toServerName ?? "unknown",
                      toolId: tc.id,
                      toolName: toolDisplayName,
                      error: Boolean(toolError),
                      durationMs: Date.now() - toolStartedAt,
                    });

                    const { data: toolSaved } = await supabaseAdmin
                      .from("messages")
                      .insert({
                        conversation_id: conversationId,
                        user_id: user?.id ?? null,
                        role: "tool",
                        content: toolResultText,
                        tool_call_id: tc.id,
                        tool_name: decoded?.toolName ?? tc.name,
                        server_name: sessionEntry?.serverName ?? null,
                      })
                      .select()
                      .single();
                    if (toolSaved) send({ type: "message_saved", id: toolSaved.id, role: "tool" });

                    messages.push({
                      role: "tool",
                      content: toolResultText,
                      toolCallId: tc.id,
                    });
                    completed.add(tc.id);
                  }),
                );

                if (abortSignal.aborted) {
                  for (const { tc } of plan) {
                    if (completed.has(tc.id)) continue;
                    const cancelled = JSON.stringify({
                      error: "Recherche arrêtée par l'utilisateur",
                    });
                    messages.push({
                      role: "tool",
                      content: cancelled,
                      toolCallId: tc.id,
                    });
                    await supabaseAdmin.from("messages").insert({
                      conversation_id: conversationId,
                      user_id: user?.id ?? null,
                      role: "tool",
                      content: cancelled,
                      tool_call_id: tc.id,
                      tool_name: decodeToolName(tc.name)?.toolName ?? tc.name,
                    });
                  }
                }

                if (serverNames.length === 1) {
                  lastConnectorInTurn = serverNames[0] ?? lastConnectorInTurn;
                }
              };

              const publishCollectedResults = async () => {
                const collected = messages
                  .filter((message) => message.role === "tool")
                  .map((message) => message.content);
                const fallbackText =
                  collected.length === 0 && lastProviderError
                    ? `La recherche n'a pas pu aboutir : ${lastProviderError}`
                    : answerFromCollectedResults(collected);
                flushText(fallbackText);
                await persistAssistant(fallbackText, []);
              };

              while (!abortSignal.aborted) {
                let assistantContent = "";
                const assistantToolCalls: LlmToolCall[] = [];
                let streamErrored = false;
                let streamedLive = false;
                const toolsForCall = forceAnswer ? [] : offeredTools;

                send({
                  type: "status",
                  message: forceAnswer
                    ? "Rédaction de la réponse à partir des résultats…"
                    : hasSearched
                      ? "Lecture des résultats, poursuite de la recherche…"
                      : "Choix des systèmes à interroger…",
                });

                const kindNorm = String(providerConfig.kind ?? "")
                  .toLowerCase()
                  .trim();
                const forceToolChoiceRequired =
                  !forceAnswer &&
                  kindNorm === "gemini" &&
                  !hasSearched &&
                  toolsForCall.length > 0 &&
                  userMessageSuggestsDataOrCatalogQuery(lastUserText(messages));

                let generator: ReturnType<typeof adapter.streamChat>;
                try {
                  generator = adapter.streamChat({
                    model,
                    messages,
                    tools: toolsForCall,
                    temperature: providerConfig.temperature,
                    toolChoice: forceToolChoiceRequired ? "required" : undefined,
                    signal: abortSignal,
                  });
                } catch (error) {
                  if (abortSignal.aborted) {
                    clientAborted = true;
                    break;
                  }
                  streamErrored = true;
                  lastProviderError = error instanceof Error ? error.message : "erreur provider";
                  generator = (async function* () {})();
                }

                try {
                  for await (const chunk of generator) {
                    if (abortSignal.aborted) break;
                    if (chunk.type === "text" && chunk.text) {
                      assistantContent += chunk.text;
                      if (tokensLive) {
                        streamedLive = true;
                        flushText(chunk.text);
                      }
                    } else if (chunk.type === "tool_call" && chunk.toolCall) {
                      assistantToolCalls.push(chunk.toolCall);
                    } else if (chunk.type === "error") {
                      streamErrored = true;
                      lastProviderError = chunk.error ?? "erreur provider";
                      break;
                    }
                  }
                } catch (error) {
                  if (abortSignal.aborted) {
                    clientAborted = true;
                    if (assistantContent.trim()) {
                      if (!streamedLive) flushText(assistantContent);
                      await persistAssistant(assistantContent, []);
                    }
                    break;
                  }
                  streamErrored = true;
                  lastProviderError = error instanceof Error ? error.message : "erreur provider";
                }

                if (clientAborted || abortSignal.aborted) break;

                if (streamErrored) providerErrorStreak += 1;

                const freshToolCallCount = assistantToolCalls.filter(
                  (tc) => !seenToolSignatures.has(toolCallSignature(tc)),
                ).length;

                const decision = decideAgentStep({
                  aborted: false,
                  streamErrored,
                  providerErrorStreak,
                  forceAnswer,
                  toolCallCount: assistantToolCalls.length,
                  freshToolCallCount,
                  assistantText: assistantContent,
                  hasSearched,
                  toolsAvailable: offeredTools.length > 0,
                  emptyStreak,
                  noSearchStreak,
                  stuckStreak,
                });

                if (decision.action === "retry_provider") {
                  send({
                    type: "status",
                    message:
                      "Le modèle a eu un incident. Nouvelle tentative, la recherche continue…",
                  });
                  continue;
                }

                if (!streamErrored) providerErrorStreak = 0;

                if (decision.action === "nudge") {
                  if (decision.kind === "empty") emptyStreak += 1;
                  if (decision.kind === "no_search") noSearchStreak += 1;
                  if (decision.kind === "stuck") stuckStreak += 1;
                  messages.push({ role: "user", content: decision.message });
                  continue;
                }

                if (decision.action === "run_tools") {
                  forceAnswer = false;
                  if (!streamedLive) flushText(assistantContent);
                  await persistAssistant(assistantContent, assistantToolCalls);
                  messages.push({
                    role: "assistant",
                    content: assistantContent,
                    toolCalls: assistantToolCalls,
                  });
                  emptyStreak = 0;
                  noSearchStreak = 0;
                  stuckStreak = 0;
                  hasSearched = true;
                  tokensLive = true;
                  await executeToolCalls(assistantToolCalls);
                  if (abortSignal.aborted) {
                    clientAborted = true;
                    break;
                  }
                  continue;
                }

                if (decision.action === "answer") {
                  if (!streamedLive) flushText(assistantContent);
                  await persistAssistant(assistantContent, []);
                  messages.push({ role: "assistant", content: assistantContent });
                  break;
                }

                const hasToolResults = messages.some((message) => message.role === "tool");
                if (!forceAnswer && hasToolResults) {
                  forceAnswer = true;
                  messages.push({ role: "user", content: SYNTH_NUDGE });
                  send({
                    type: "status",
                    message: "Synthèse des résultats déjà trouvés…",
                  });
                  continue;
                }

                await publishCollectedResults();
                break;
              }

              if (!emittedAnyAssistantText && !clientAborted) {
                await publishCollectedResults();
              }
              let convUpdate = supabaseAdmin
                .from("conversations")
                .update({ updated_at: new Date().toISOString() })
                .eq("id", conversationId);
              if (user) convUpdate = convUpdate.eq("user_id", user.id);
              await convUpdate;

              send({ type: "done" });
              closeStream();
            } catch (e) {
              send({ type: "error", message: e instanceof Error ? e.message : "Unknown error" });
              send({ type: "done" });
              closeStream();
            }
          },
        });

        return new Response(stream, {
          headers: {
            ...corsHeaders,
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          },
        });
      },
    },
  },
});
