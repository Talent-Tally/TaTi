import { createFileRoute } from "@tanstack/react-router";
import { pool } from "@/lib/db.server";
import { getUserFromRequest, isAuthRequired } from "@/lib/auth.server";
import { mcpInitialize, mcpListTools } from "@/lib/mcp-client";

type ConnectorType = "mcp" | "llm";
type PulseStatus = "connected" | "idle" | "slow" | "failed";

type ConnectorRow = {
  id: string;
  type: ConnectorType;
  name: string;
  enabled: boolean;
  url?: string | null;
  headers?: Record<string, string> | null;
  kind?: string;
  api_key?: string | null;
  base_url?: string | null;
};

type HealthPoint = {
  connector_type: ConnectorType;
  connector_id: string;
  name: string;
  status: PulseStatus;
  ok: boolean;
  latency_ms: number | null;
  error_message: string | null;
  metadata: Record<string, unknown>;
  checked_at: string;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function ensureHealthTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.connector_health_checks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      connector_type text NOT NULL CHECK (connector_type IN ('mcp', 'llm')),
      connector_id uuid NOT NULL,
      name text NOT NULL,
      status text NOT NULL CHECK (status IN ('connected', 'idle', 'slow', 'failed')),
      ok boolean NOT NULL DEFAULT false,
      latency_ms integer,
      error_message text,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      checked_at timestamptz NOT NULL DEFAULT now(),
      user_id uuid
    );
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_connector_health_checks_lookup
    ON public.connector_health_checks(connector_type, connector_id, checked_at DESC);
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_connector_health_checks_user
    ON public.connector_health_checks(user_id, checked_at DESC);
  `);
}

function normalizeStatus(ok: boolean, latencyMs: number | null, enabled: boolean): PulseStatus {
  if (!enabled) return "idle";
  if (!ok) return "failed";
  if (latencyMs != null && latencyMs > 1500) return "slow";
  return "connected";
}

function defaultUrlForKind(kind: string) {
  const map: Record<string, string> = {
    openai: "https://api.openai.com/v1",
    mistral: "https://api.mistral.ai/v1",
    gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
    grok: "https://api.x.ai/v1",
    deepseek: "https://api.deepseek.com/v1",
    cohere: "https://api.cohere.ai/compatibility/v1",
    huggingface: "https://router.huggingface.co/v1",
    nvidia: "https://integrate.api.nvidia.com/v1",
    perplexity: "https://api.perplexity.ai",
  };
  return map[kind] ?? "https://api.openai.com/v1";
}

async function withLatency<T>(fn: () => Promise<T>) {
  const started = performance.now();
  try {
    const value = await fn();
    return { ok: true, value, latencyMs: Math.round(performance.now() - started), error: null };
  } catch (e) {
    return {
      ok: false,
      value: null,
      latencyMs: Math.round(performance.now() - started),
      error: e instanceof Error ? e.message : "Check failed",
    };
  }
}

async function checkMcp(connector: ConnectorRow) {
  if (!connector.enabled) {
    return { ok: false, latencyMs: null, error: "Connecteur désactivé", metadata: {} };
  }
  const checked = await withLatency(async () => {
    const session = await mcpInitialize({
      url: connector.url ?? "",
      headers: connector.headers ?? {},
    });
    return await mcpListTools(session);
  });
  return {
    ok: checked.ok,
    latencyMs: checked.latencyMs,
    error: checked.error,
    metadata: { toolCount: Array.isArray(checked.value) ? checked.value.length : 0 },
  };
}

async function checkLlm(connector: ConnectorRow) {
  if (!connector.enabled) {
    return { ok: false, latencyMs: null, error: "Provider désactivé", metadata: {} };
  }
  const kind = String(connector.kind ?? "").toLowerCase();
  const checked = await withLatency(async () => {
    if (kind === "ollama") {
      if (!connector.base_url) throw new Error("base_url manquant");
      const res = await fetch(`${connector.base_url.replace(/\/$/, "")}/api/tags`, {
        headers: { Accept: "application/json", "ngrok-skip-browser-warning": "true" },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`Ollama ${res.status}`);
      return await res.json();
    }
    if (kind === "anthropic") {
      if (!connector.api_key) throw new Error("api_key manquant");
      const res = await fetch("https://api.anthropic.com/v1/models", {
        headers: {
          "x-api-key": connector.api_key,
          "anthropic-version": "2023-06-01",
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text()).slice(0, 160)}`);
      return await res.json();
    }
    if (!connector.api_key) throw new Error("api_key manquant");
    const res = await fetch(
      `${(connector.base_url || defaultUrlForKind(kind)).replace(/\/$/, "")}/models`,
      {
        headers: { Authorization: `Bearer ${connector.api_key}` },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) throw new Error(`${kind} ${res.status}: ${(await res.text()).slice(0, 160)}`);
    return await res.json();
  });
  const modelCount =
    checked.value && typeof checked.value === "object" && "data" in checked.value
      ? ((checked.value as { data?: unknown[] }).data ?? []).length
      : 0;
  return {
    ok: checked.ok,
    latencyMs: checked.latencyMs,
    error: checked.error,
    metadata: { kind, modelCount },
  };
}

async function loadConnectors(userId: string | null, isAdmin: boolean): Promise<ConnectorRow[]> {
  const userFilter = userId && !isAdmin ? " AND (user_id = $1 OR user_id IS NULL)" : "";
  const params = userId && !isAdmin ? [userId] : [];
  const mcp = await pool.query<{
    id: string;
    name: string;
    url: string;
    headers: Record<string, string> | null;
    enabled: boolean;
  }>(
    `SELECT id, name, url, headers, enabled FROM public.mcp_servers WHERE true${userFilter} ORDER BY name ASC`,
    params as never,
  );
  const llm = await pool.query<{
    id: string;
    name: string;
    kind: string;
    api_key: string | null;
    base_url: string | null;
    enabled: boolean;
  }>(
    `SELECT id, name, kind, api_key, base_url, enabled FROM public.llm_providers WHERE true${userFilter} ORDER BY name ASC`,
    params as never,
  );
  return [
    ...mcp.rows.map((r) => ({ ...r, type: "mcp" as const })),
    ...llm.rows.map((r) => ({ ...r, type: "llm" as const })),
  ];
}

async function saveCheck(
  connector: ConnectorRow,
  result: {
    ok: boolean;
    latencyMs: number | null;
    error: string | null;
    metadata: Record<string, unknown>;
  },
  userId: string | null,
) {
  const status = normalizeStatus(result.ok, result.latencyMs, connector.enabled);
  await pool.query(
    `INSERT INTO public.connector_health_checks
     (connector_type, connector_id, name, status, ok, latency_ms, error_message, metadata, user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      connector.type,
      connector.id,
      connector.name,
      status,
      result.ok,
      result.latencyMs,
      result.error,
      result.metadata,
      userId,
    ] as never,
  );
}

function buildDiagnostic(latest: HealthPoint | null, history: HealthPoint[]) {
  if (!latest) return "Aucune mesure récente. Lance un scan Pulse pour établir un premier état.";
  const recentFailures = history.slice(0, 6).filter((p) => !p.ok).length;
  const avg =
    history.filter((p) => p.latency_ms != null).reduce((sum, p) => sum + Number(p.latency_ms), 0) /
    Math.max(1, history.filter((p) => p.latency_ms != null).length);
  if (latest.status === "failed") {
    return `Incident actif : ${latest.error_message ?? "échec de connexion"}. ${recentFailures >= 3 ? "Échec récurrent sur les derniers contrôles." : "Échec récent à surveiller."}`;
  }
  if (latest.status === "slow") {
    return `Connecteur lent : ${latest.latency_ms} ms au dernier check, moyenne récente ${Math.round(avg)} ms.`;
  }
  if (latest.status === "idle")
    return "Connecteur désactivé ou en attente, aucun trafic opérationnel.";
  return `Connecteur sain : dernier check réussi en ${latest.latency_ms ?? "n/a"} ms.`;
}

function buildSuggestions(latest: HealthPoint | null, history: HealthPoint[]) {
  const suggestions: string[] = [];
  if (!latest) return ["Lancer un scan Pulse pour initialiser l’historique."];
  const latencies = history.map((p) => p.latency_ms).filter((v): v is number => v != null);
  const avg = latencies.reduce((sum, v) => sum + v, 0) / Math.max(1, latencies.length);
  const failures = history.filter((p) => !p.ok).length;
  if (latest.status === "failed") {
    suggestions.push("Vérifier les credentials, l’URL publique et les variables d’environnement.");
    suggestions.push("Relancer le conteneur ou le tunnel si le connecteur est local.");
  }
  if (latest.status === "slow" || avg > 1200) {
    suggestions.push(
      "Surveiller la charge réseau et envisager un timeout plus haut ou un endpoint plus proche.",
    );
    suggestions.push(
      "Si le service tourne en Docker, vérifier CPU/RAM et réduire les MCP non utilisés.",
    );
  }
  if (failures >= 3)
    suggestions.push("Créer une alerte interne : ce connecteur échoue fréquemment.");
  if (suggestions.length === 0)
    suggestions.push("Aucune action urgente. Continuer la surveillance.");
  return suggestions;
}

async function buildSummary(userId: string | null) {
  const whereUser = userId ? "WHERE user_id = $1 OR user_id IS NULL" : "";
  const params = userId ? [userId] : [];
  const checks = await pool.query<HealthPoint>(
    `SELECT connector_type, connector_id::text, name, status, ok, latency_ms, error_message, metadata, checked_at::text
     FROM public.connector_health_checks
     ${whereUser}
     ORDER BY checked_at DESC
     LIMIT 600`,
    params as never,
  );
  const grouped = new Map<string, HealthPoint[]>();
  for (const row of checks.rows) {
    const key = `${row.connector_type}:${row.connector_id}`;
    grouped.set(key, [...(grouped.get(key) ?? []), row]);
  }
  const connectors = Array.from(grouped.values()).map((history) => {
    const latest = history[0] ?? null;
    return {
      ...latest,
      history: history.slice(0, 30).reverse(),
      diagnostic: buildDiagnostic(latest, history),
      suggestions: buildSuggestions(latest, history),
    };
  });
  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    connectors,
    totals: {
      connected: connectors.filter((c) => c.status === "connected").length,
      slow: connectors.filter((c) => c.status === "slow").length,
      failed: connectors.filter((c) => c.status === "failed").length,
      idle: connectors.filter((c) => c.status === "idle").length,
    },
  };
}

export const Route = createFileRoute("/api/pulse")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: corsHeaders }),
      GET: async ({ request }) => {
        await ensureHealthTable();
        const user = await getUserFromRequest(request);
        if (isAuthRequired() && !user)
          return json({ ok: false, error: "Authentication required" }, 401);
        return json(await buildSummary(user?.id ?? null));
      },
      POST: async ({ request }) => {
        await ensureHealthTable();
        const user = await getUserFromRequest(request);
        if (isAuthRequired() && !user)
          return json({ ok: false, error: "Authentication required" }, 401);
        const connectors = await loadConnectors(user?.id ?? null, user?.role === "admin");
        await Promise.all(
          connectors.map(async (connector) => {
            const result =
              connector.type === "mcp" ? await checkMcp(connector) : await checkLlm(connector);
            await saveCheck(connector, result, user?.id ?? null);
          }),
        );
        return json(await buildSummary(user?.id ?? null));
      },
    },
  },
});
