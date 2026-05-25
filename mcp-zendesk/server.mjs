import http from "node:http";
import { spawn } from "node:child_process";

const PORT = Number(process.env.PORT || process.env.MCP_ZENDESK_PORT || 8025);
const HOST = process.env.HOST || "0.0.0.0";
const REQUEST_TIMEOUT_MS = Number(process.env.ZENDESK_MCP_TIMEOUT_MS || 60_000);

let child = null;
let buffer = "";
const pending = new Map();

function startZendeskServer() {
  if (child && !child.killed) return child;

  child = spawn("zendesk", [], {
    env: {
      ...process.env,
      ZENDESK_SUBDOMAIN: process.env.ZENDESK_SUBDOMAIN || "",
      ZENDESK_EMAIL: process.env.ZENDESK_EMAIL || "",
      ZENDESK_API_KEY: process.env.ZENDESK_API_KEY || "",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let index = buffer.indexOf("\n");
    while (index !== -1) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line) handleStdoutLine(line);
      index = buffer.indexOf("\n");
    }
  });

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    process.stderr.write(`[zendesk-mcp] ${chunk}`);
  });

  child.on("exit", (code, signal) => {
    child = null;
    for (const entry of pending.values()) {
      clearTimeout(entry.timeout);
      entry.reject(new Error(`Zendesk MCP process exited (${code ?? signal ?? "unknown"})`));
    }
    pending.clear();
  });

  return child;
}

function handleStdoutLine(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    process.stderr.write(`[zendesk-mcp] ${line}\n`);
    return;
  }

  if (!Object.prototype.hasOwnProperty.call(message, "id")) return;
  const entry = pending.get(message.id);
  if (!entry) return;
  clearTimeout(entry.timeout);
  pending.delete(message.id);
  entry.resolve(message);
}

function sendRpc(payload) {
  const proc = startZendeskServer();

  if (!Object.prototype.hasOwnProperty.call(payload, "id")) {
    proc.stdin.write(`${JSON.stringify(payload)}\n`);
    return Promise.resolve({ jsonrpc: "2.0", result: {} });
  }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(payload.id);
      reject(new Error(`Zendesk MCP timeout on ${payload.method ?? "unknown method"}`));
    }, REQUEST_TIMEOUT_MS);

    pending.set(payload.id, { resolve, reject, timeout });
    proc.stdin.write(`${JSON.stringify(payload)}\n`, (error) => {
      if (!error) return;
      clearTimeout(timeout);
      pending.delete(payload.id);
      reject(error);
    });
  });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function writeJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Mcp-Session-Id",
  });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    writeJson(res, 204, {});
    return;
  }

  if (req.method === "GET" && req.url === "/health") {
    writeJson(res, 200, {
      status: "ok",
      configured: Boolean(
        process.env.ZENDESK_SUBDOMAIN && process.env.ZENDESK_EMAIL && process.env.ZENDESK_API_KEY,
      ),
      subdomain: process.env.ZENDESK_SUBDOMAIN || "",
      process: child && !child.killed ? "running" : "lazy",
    });
    return;
  }

  if (req.method !== "POST" || req.url !== "/mcp") {
    writeJson(res, 404, { error: "Not found" });
    return;
  }

  try {
    const payload = await readJson(req);
    if (payload.method === "notifications/initialized") {
      await sendRpc({ jsonrpc: "2.0", method: "notifications/initialized" });
      writeJson(res, 200, { jsonrpc: "2.0", result: {} });
      return;
    }
    const response = await sendRpc(payload);
    writeJson(res, 200, response);
  } catch (error) {
    writeJson(res, 200, {
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32603,
        message: error instanceof Error ? error.message : "Zendesk MCP bridge error",
      },
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Zendesk MCP HTTP bridge listening on http://${HOST}:${PORT}/mcp`);
});
