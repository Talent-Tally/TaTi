/** Serveur MCP minimal pour la résolution de périmètre. */
export interface McpScopeServer {
  id: string;
  name: string;
}

type DbMessageLike = { role: string; content?: string | null };

/** Alias courants → nom de serveur (normalisé en minuscules). */
const ALIASES_BY_TOKEN: Record<string, string[]> = {
  brevo: ["brevo", "sendinblue"],
  "n8n builder": ["n8n", "n8n builder", "workflow n8n"],
  "n8n instance mcp": ["n8n instance", "instance n8n"],
  postgresql: ["postgresql", "postgres", "pg"],
  mysql: ["mysql"],
  datadog: ["datadog", "dd"],
  grafana: ["grafana"],
  prometheus: ["prometheus"],
  dagster: ["dagster"],
  elasticsearch: ["elasticsearch", "elastic"],
  github: ["github", "gh"],
  gitlab: ["gitlab"],
  atlassian: [
    "atlassian",
    "jira",
    "confluence",
    "issue",
    "ticket",
    "epic",
    "sprint",
    "backlog",
    "page",
  ],
  "monday.com": [
    "monday",
    "monday.com",
    "monday dev",
    "board",
    "boards",
    "item",
    "items",
    "work os",
    "workos",
    "monday crm",
    "monday doc",
    "monday docs",
  ],
  linear: [
    "linear",
    "linear issue",
    "linear issues",
    "linear project",
    "linear projects",
    "linear comment",
    "linear comments",
    "linear cycle",
    "linear cycles",
    "linear roadmap",
    "linear triage",
  ],
  metabase: [
    "metabase",
    "metabot",
    "metabase dashboard",
    "metabase dashboards",
    "metabase question",
    "metabase questions",
    "metabase metric",
    "metabase metrics",
    "bi",
    "business intelligence",
  ],
  tableau: [
    "tableau",
    "tableau cloud",
    "tableau server",
    "tableau pulse",
    "pulse metric",
    "pulse metrics",
    "vizql",
    "vizql data service",
    "vds",
    "tableau workbook",
    "tableau workbooks",
    "tableau datasource",
    "tableau datasources",
  ],
  zendesk: [
    "zendesk",
    "zendesk support",
    "zendesk ticket",
    "zendesk tickets",
    "ticket zendesk",
    "tickets zendesk",
    "support ticket",
    "support tickets",
    "help center",
    "zendesk help center",
    "zendesk guide",
    "macro zendesk",
    "zendesk macro",
  ],
  servicenow: [
    "servicenow",
    "service now",
    "now platform",
    "now assist",
    "servicenow incident",
    "servicenow incidents",
    "incident servicenow",
    "incidents servicenow",
    "cmdb",
    "itsm",
    "service catalog",
    "knowledge servicenow",
    "servicenow knowledge",
  ],
  jira: ["jira"],
  confluence: ["confluence"],
  slack: ["slack"],
  discord: ["discord"],
  moodle: ["moodle"],
  hubspot: ["hubspot", "hub spot", "crm hubspot", "marketing hubspot", "deals", "contacts"],
  mulesoft: ["mulesoft", "mule", "anypoint", "anypoint platform"],
  salesforce: [
    "salesforce",
    "sf",
    "sfdc",
    "crm",
    "sales cloud",
    "service cloud",
    "data 360",
    "tableau next",
  ],
  notion: ["notion"],
};

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeKey(name: string): string {
  return name.trim().toLowerCase();
}

function aliasesForServer(serverName: string): string[] {
  const key = normalizeKey(serverName);
  const fromMap = ALIASES_BY_TOKEN[key];
  if (fromMap) return [...new Set([key, ...fromMap])];
  const tokens = [key, ...key.split(/[\s_-]+/).filter((w) => w.length >= 3)];
  return [...new Set(tokens)];
}

function textMentionsToken(text: string, token: string): boolean {
  if (token.length < 2) return false;
  const re = new RegExp(`\\b${escapeRegExp(token)}\\b`, "i");
  return re.test(text);
}

/** Détecte si un texte utilisateur cible explicitement un serveur MCP. */
export function serverMentionedInText(server: McpScopeServer, text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  const lower = t.toLowerCase();
  const name = server.name.trim();
  if (name.length >= 2 && lower.includes(name.toLowerCase())) return true;

  for (const alias of aliasesForServer(server.name)) {
    if (textMentionsToken(t, alias)) return true;
  }

  // Mots distinctifs du nom (ex. « Builder » pour « n8n Builder » si « n8n » déjà testé)
  const parts = name.split(/[\s()]+/).filter((w) => w.length >= 4);
  for (const part of parts) {
    if (textMentionsToken(t, part)) return true;
  }

  return false;
}

function serversMentionedInText(servers: McpScopeServer[], text: string): McpScopeServer[] {
  return servers.filter((s) => serverMentionedInText(s, text));
}

/**
 * Restreint les serveurs MCP aux intégrations explicitement visées par l'utilisateur.
 * Retourne `null` = tous les serveurs activés (comportement actuel).
 */
export function resolveMcpScope(
  servers: McpScopeServer[],
  dbMessages: DbMessageLike[] | null | undefined,
): Set<string> | null {
  if (servers.length === 0) return null;

  const userTexts = (dbMessages ?? [])
    .filter((m) => m.role === "user")
    .map((m) => String(m.content ?? "").trim())
    .filter(Boolean);

  if (userTexts.length === 0) return null;

  const latest = userTexts[userTexts.length - 1]!;
  const fromLatest = serversMentionedInText(servers, latest);
  if (fromLatest.length > 0) {
    return new Set(fromLatest.map((s) => s.id));
  }

  // Suite de conversation : les 3 derniers messages utilisateur (ex. « via Brevo » puis « liste mes contacts »)
  const recent = userTexts.slice(-3);
  const mentioned = new Map<string, McpScopeServer>();
  for (const text of recent) {
    for (const s of serversMentionedInText(servers, text)) {
      mentioned.set(s.id, s);
    }
  }
  if (mentioned.size === 0) return null;
  return new Set(mentioned.keys());
}

export function formatMcpScopeSystemHint(serverNames: string[]): string {
  const list = serverNames.map((n) => `[${n}]`).join(", ");
  return (
    ` MCP SCOPE LOCK (critical): For this request, ONLY these MCP servers are in scope: ${list}. ` +
    `You may ONLY call tools whose description starts with one of these server tags. ` +
    `If a tool fails, the server is unreachable, or credentials are invalid, report that failure clearly — ` +
    `do NOT silently switch to another MCP server (n8n, PostgreSQL, etc.) unless the user explicitly names it in the same message. ` +
    `Do not ask « should I try n8n instead? » when the user asked about Brevo — stay in scope or explain what is blocked.`
  );
}
