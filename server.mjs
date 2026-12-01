// Token-saver MCP server — helps Claude use FEWER tokens, so a Pro limit lasts longer.
// Built for Emma's Fiverr gig.
//
// Honest promise, in plain words: this server does NOT give unlimited tokens
// and it cannot change Claude's limits. Anthropic counts tokens on their side.
// What it DOES do, locally, with no AI call of its own:
//   - shrink a long text to its most important sentences before Claude sees it
//   - find only the lines about a keyword, instead of sending the whole document
//   - trim text to a token budget
//   - estimate tokens before you send something, so there are no surprises
// All work is deterministic, local, and free — no API key, no extra model call.
//
// No dependencies — Node.js standard library only. Node >= 18.
//   Local (Claude Desktop):  node server.mjs
//   Remote (hosted demo):    node server.mjs --http --port 3000
//   Vercel serverless:       api/index.js (same logic, in lib/core.mjs)
//   Smoke test:               node test.mjs

import { createServer } from "node:http";
import { SERVER_INFO, TOOLS, handleRequest, statusJson } from "./lib/core.mjs";

function runStdio() {
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      let req;
      try { req = JSON.parse(line); } catch { continue; }
      const res = handleRequest(req);
      if (res) process.stdout.write(JSON.stringify(res) + "\n");
    }
  });
}

function runHttp(port) {
  const server = createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Mcp-Session-Id");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    if (req.method === "GET" && req.url === "/") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(statusJson(), null, 2));
    }
    if (req.method === "POST" && req.url === "/mcp") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        let parsed;
        try { parsed = JSON.parse(body); } catch {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
        }
        const response = handleRequest(parsed);
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(response ?? { jsonrpc: "2.0", id: parsed.id ?? null, result: {} }));
      });
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Use POST /mcp for MCP requests, GET / for status." }));
  });
  server.listen(port, () => {
    console.error(`${SERVER_INFO.name} v${SERVER_INFO.version} listening on http://localhost:${port} (POST /mcp)`);
  });
}

const args = process.argv.slice(2);
if (args.includes("--http")) {
  const portIdx = args.indexOf("--port");
  runHttp(portIdx >= 0 ? Number(args[portIdx + 1]) || 3000 : 3000);
} else {
  runStdio();
}
export { TOOLS };
