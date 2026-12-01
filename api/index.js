// Vercel serverless entry point for the token-saver MCP server.
// Same logic as server.mjs, in lib/core.mjs. Handles:
//   GET  /        -> status JSON
//   POST /mcp     -> MCP JSON-RPC (initialize, tools/list, tools/call)
//   GET  /chat    -> simple try-it page in the browser, no Claude needed
//   GET  /mcp    -> short help JSON
import { handleRequest, statusJson, callTool, SAMPLE_TEXT, estimateTokens } from "../lib/core.mjs";

function readBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => resolve(body));
    req.on("error", () => resolve(""));
  });
}

function chatHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Token-saver MCP — try it</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:32px auto;padding:0 16px;line-height:1.5}button{padding:8px 14px;margin:4px 4px 4px 0;cursor:pointer}pre{white-space:pre-wrap;background:#f4f4f4;padding:12px;border-radius:8px}textarea{width:100%;height:120px}</style></head>
<body><h1>Token-saver MCP — try it</h1>
<p>This server does <b>not</b> give unlimited tokens. It shrinks long text locally, so Claude only reads the short version. Sample report: 615 tokens.</p>
<p><button onclick="run('summarize')">Summarize sample in 3 sentences</button>
<button onclick="run('find')">Find December sentences</button>
<button onclick="run('points')">Key points</button>
<button onclick="run('estimate')">Estimate tokens</button></p>
<pre id="out">Tap a button above to try it.</pre>
<script>
async function mcp(method, params){ const r=await fetch('/mcp',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}); return r.json(); }
async function run(kind){
  const out=document.getElementById('out'); out.textContent='Working…';
  const s=await mcp('tools/call',{name:'get_sample_text',arguments:{}});
  const sample=JSON.parse(s.result.content[0].text).sample_text;
  let tool='summarize_text', args={text:sample,max_sentences:3};
  if(kind==='find'){ tool='find_in_text'; args={text:sample,keyword:'December'}; }
  if(kind==='points'){ tool='extract_key_points'; args={text:sample,max_points:5}; }
  if(kind==='estimate'){ tool='estimate_tokens'; args={text:sample}; }
  const res=await mcp('tools/call',{name:tool,arguments:args});
  out.textContent=res.result.content[0].text;
}
</script></body></html>`;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Mcp-Session-Id");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.status(204).end();
  const url = req.url || "/";
  const path = url.split("?")[0];
  if (req.method === "GET" && path === "/chat") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.status(200).send(chatHtml());
  }
  if (req.method === "GET" && (path === "/" || path === "")) {
    return res.status(200).json(statusJson());
  }
  if (req.method === "GET" && path === "/mcp") {
    return res.status(200).json({ mcp_endpoint: "POST /mcp", tools: statusJson().tools });
  }
  if (req.method === "POST" && path === "/mcp") {
    let parsed = req.body;
    if (typeof parsed === "string" || !parsed) {
      const raw = typeof parsed === "string" ? parsed : await readBody(req);
      try { parsed = JSON.parse(raw || "{}"); } catch {
        return res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      }
    }
    const response = handleRequest(parsed);
    return res.status(200).json(response ?? { jsonrpc: "2.0", id: parsed.id ?? null, result: {} });
  }
  return res.status(404).json({ error: "Use POST /mcp for MCP requests, GET / for status, GET /chat to try it." });
}
