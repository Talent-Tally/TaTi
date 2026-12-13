// Minimal Streamable-HTTP MCP client (server-side)
// Implements: initialize, tools/list, tools/call

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpServerInfo {
  serverId: string;
  serverName: string;
  url: string;
  headers: Record<string, string>;
}

let nextId = 1;

/** Un système lent ne doit pas bloquer les autres, mais on lui laisse le temps de répondre. */
export const MCP_CONNECT_TIMEOUT_MS = 60_000;
export const MCP_TOOL_TIMEOUT_MS = 15 * 60_000;

export type McpCallOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

function callSignal(options?: McpCallOptions): { signal: AbortSignal; parent?: AbortSignal } {
  const timeoutMs = options?.timeoutMs ?? MCP_TOOL_TIMEOUT_MS;
  const timeout = AbortSignal.timeout(timeoutMs);
  const parent = options?.signal;
  if (!parent) return { signal: timeout };
  if (parent.aborted) return { signal: parent, parent };
  return { signal: AbortSignal.any([parent, timeout]), parent };
}

async function rpc<T = unknown>(
  url: string,
  headers: Record<string, string>,
  method: string,
  params?: unknown,
  sessionId?: string,
  options?: McpCallOptions,
): Promise<{ result: T; sessionId?: string }> {
  const reqHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    ...headers,
  };
  if (sessionId) reqHeaders["Mcp-Session-Id"] = sessionId;

  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: nextId++,
    method,
    params,
  });

  const { signal, parent } = callSignal(options);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: reqHeaders,
      body,
      signal,
    });
  } catch (error) {
    if (parent?.aborted) throw error;
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new Error(
        `Délai dépassé pendant ${method}. Ce système n'a pas répondu à temps ; les autres continuent.`,
      );
    }
    throw error;
  }

  const newSessionId = res.headers.get("mcp-session-id") ?? sessionId;

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`MCP ${method} failed: ${res.status} ${text.slice(0, 300)}`);
  }

  const contentType = res.headers.get("content-type") ?? "";
  let payload: unknown;
  if (contentType.includes("text/event-stream")) {
    // Read SSE, find the first data: line with our response
    const text = await res.text();
    const dataLines = text
      .split("\n")
      .filter((l) => l.startsWith("data: "))
      .map((l) => l.slice(6).trim())
      .filter(Boolean);
    for (const d of dataLines) {
      try {
        const parsed = JSON.parse(d) as Record<string, unknown>;
        if (parsed.jsonrpc === "2.0" && "id" in parsed) {
          payload = parsed;
          break;
        }
      } catch {
        /* skip */
      }
    }
    if (!payload) throw new Error(`MCP ${method}: no JSON-RPC response in SSE stream`);
  } else {
    payload = await res.json();
  }

  const rpcPayload = payload as { error?: { message?: string }; result?: unknown };
  if (rpcPayload.error) {
    throw new Error(
      `MCP ${method} error: ${rpcPayload.error.message ?? JSON.stringify(rpcPayload.error)}`,
    );
  }
  return { result: rpcPayload.result as T, sessionId: newSessionId ?? undefined };
}

export interface McpSession {
  url: string;
  headers: Record<string, string>;
  sessionId?: string;
}

/** Corrige espaces / Bearer manquant (souvent cause de 401 sur MCP distants type Brevo). */
export function normalizeMcpHeaders(
  headers: Record<string, string> | null | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(headers ?? {})) {
    if (rawVal == null) continue;
    const key = rawKey.trim();
    let val = String(rawVal).trim();
    if (key.toLowerCase() === "authorization" && val) {
      if (!/^bearer\s+/i.test(val)) val = `Bearer ${val}`;
      val = val.replace(/^Bearer\s+Bearer\s+/i, "Bearer ");
    }
    out[key] = val;
  }
  return out;
}

export async function mcpInitialize(
  server: {
    url: string;
    headers: Record<string, string>;
  },
  options?: McpCallOptions,
): Promise<McpSession> {
  const headers = normalizeMcpHeaders(server.headers);
  const connectOptions: McpCallOptions = {
    ...options,
    timeoutMs: options?.timeoutMs ?? MCP_CONNECT_TIMEOUT_MS,
  };
  const { sessionId } = await rpc(
    server.url,
    headers,
    "initialize",
    {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "lovable-mcp-chat", version: "1.0.0" },
    },
    undefined,
    connectOptions,
  );
  // Some servers want a "notifications/initialized" notification
  try {
    const { signal } = callSignal(connectOptions);
    await fetch(server.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      signal,
    });
  } catch {
    /* best effort */
  }
  return { url: server.url, headers, sessionId };
}

export async function mcpListTools(
  session: McpSession,
  options?: McpCallOptions,
): Promise<McpTool[]> {
  const { result } = await rpc<{ tools: McpTool[] }>(
    session.url,
    session.headers,
    "tools/list",
    {},
    session.sessionId,
    { ...options, timeoutMs: options?.timeoutMs ?? MCP_CONNECT_TIMEOUT_MS },
  );
  return result.tools ?? [];
}

export async function mcpCallTool(
  session: McpSession,
  name: string,
  args: Record<string, unknown>,
  options?: McpCallOptions,
): Promise<unknown> {
  const { result } = await rpc<unknown>(
    session.url,
    session.headers,
    "tools/call",
    { name, arguments: args },
    session.sessionId,
    options,
  );
  return result;
}
