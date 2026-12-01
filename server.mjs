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
// That is why it saves tokens: Claude only reads the short version.
//
// No dependencies — Node.js standard library only. Node >= 18.
//   Local (Claude Desktop):  node server.mjs
//   Remote (hosted demo):    node server.mjs --http --port 3000
//   Smoke test:               node test.mjs

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAMPLE_FILE = join(__dirname, "sample.txt");
let SAMPLE_TEXT = "";
try { SAMPLE_TEXT = readFileSync(SAMPLE_FILE, "utf8"); } catch { SAMPLE_TEXT = "Sample report not found."; }

const SERVER_INFO = { name: "token-saver-mcp", version: "1.0.0" };
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const STOPWORDS = new Set(("a an the and or but if then else for of to in on at by with from as is are was were be been being it its this that these those we you they he she i me my our your their his her not no yes do does did have has had will would can could should may might must very just also more most other some any all each".split(" ")));

function estimateTokens(text) {
  const chars = text.length;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  // Rough, honest estimate used by many tools: ~4 chars per token.
  const tokens = Math.ceil(chars / 4);
  return { characters: chars, words, estimated_tokens: tokens };
}

function splitSentences(text) {
  return text.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/).filter((s) => s.length > 3);
}

function wordFreq(sentences) {
  const freq = new Map();
  for (const s of sentences) {
    for (const w of s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/)) {
      if (w.length < 3 || STOPWORDS.has(w)) continue;
      freq.set(w, (freq.get(w) ?? 0) + 1);
    }
  }
  return freq;
}

function scoreSentences(sentences, freq) {
  return sentences.map((sentence, index) => {
    let score = 0;
    for (const w of sentence.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/)) {
      score += freq.get(w) ?? 0;
    }
    return { sentence, index, score };
  });
}

function pickTop(text, count) {
  const sentences = splitSentences(text);
  const freq = wordFreq(sentences);
  const scored = scoreSentences(sentences, freq);
  const top = [...scored].sort((a, b) => b.score - a.score).slice(0, Math.max(1, count));
  top.sort((a, b) => a.index - b.index); // keep original order, so it still reads well
  return { sentences, top: top.map((t) => t.sentence) };
}

function savings(before, after) {
  const b = estimateTokens(before).estimated_tokens;
  const a = estimateTokens(after).estimated_tokens;
  const saved = b - a;
  const pct = b ? Math.round((saved / b) * 100) : 0;
  return { before_tokens: b, after_tokens: a, tokens_saved: saved, percent_saved: pct };
}

function textResult(text) {
  return { content: [{ type: "text", text }] };
}
function errorResult(message) {
  return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
}

const TOOLS = [
  {
    name: "estimate_tokens",
    description: "Estimate how many tokens a text will use in Claude (about 4 characters per token), with character and word counts. Use this BEFORE sending a long text, so there are no surprises.",
    inputSchema: { type: "object", properties: { text: { type: "string", description: "The text to measure" } }, required: ["text"] },
  },
  {
    name: "summarize_text",
    description: "Shrink a long text to its most important sentences, locally, with no AI call. Returns the short version plus before/after token counts and percent saved. Claude then only reads the short version.",
    inputSchema: { type: "object", properties: { max_sentences: { type: "number", description: "How many sentences to keep (default 3)" }, text: { type: "string", description: "The long text to shrink" } }, required: ["text"] },
  },
  {
    name: "find_in_text",
    description: "Find only the sentences about a keyword, instead of sending the whole document to Claude. Returns matching sentences plus before/after token counts.",
    inputSchema: { type: "object", properties: { keyword: { type: "string", description: "Word to search for, e.g. December" }, text: { type: "string", description: "The text to search" } }, required: ["text", "keyword"] },
  },
  {
    name: "trim_to_budget",
    description: "Trim a text to a token budget, keeping the most important sentences in their original order. Returns the trimmed text plus before/after token counts.",
    inputSchema: { type: "object", properties: { max_tokens: { type: "number", description: "Token budget, e.g. 300 (default 300)" }, text: { type: "string", description: "The text to trim" } }, required: ["text"] },
  },
  {
    name: "extract_key_points",
    description: "Turn a long text into short bullet key points, locally, with no AI call. Returns the bullets plus before/after token counts and percent saved.",
    inputSchema: { type: "object", properties: { max_points: { type: "number", description: "How many bullet points to return (default 5)" }, text: { type: "string", description: "The long text" } }, required: ["text"] },
  },
  {
    name: "get_sample_text",
    description: "Get a long sample report (about Northwind Stays) to try the other tools on, without pasting a long text yourself. Use it to test summarize_text, find_in_text, trim_to_budget and estimate_tokens.",
    inputSchema: { type: "object", properties: {} },
  },
];

function callTool(name, args = {}) {
  switch (name) {
    case "estimate_tokens": {
      if (!args.text) return errorResult("Please pass text to measure.");
      return textResult(JSON.stringify({ ...estimateTokens(args.text), note: "Estimate only: about 4 characters per token. Anthropic counts the real tokens." }, null, 2));
    }
    case "summarize_text": {
      if (!args.text) return errorResult("Please pass text to summarize.");
      const { top } = pickTop(args.text, args.max_sentences ?? 3);
      const summary = top.join(" ");
      return textResult(JSON.stringify({ summary, ...savings(args.text, summary) }, null, 2));
    }
    case "find_in_text": {
      if (!args.text || !args.keyword) return errorResult("Please pass text and keyword.");
      const sentences = splitSentences(args.text);
      const matches = sentences.filter((s) => s.toLowerCase().includes(String(args.keyword).toLowerCase()));
      const found = matches.join(" ") || `No sentences mention "${args.keyword}".`;
      return textResult(JSON.stringify({ keyword: args.keyword, matches_found: matches.length, found, ...savings(args.text, found) }, null, 2));
    }
    case "trim_to_budget": {
      if (!args.text) return errorResult("Please pass text to trim.");
      const budget = args.max_tokens ?? 300;
      const sentences = splitSentences(args.text);
      const freq = wordFreq(sentences);
      const scored = scoreSentences(sentences, freq).sort((a, b) => b.score - a.score);
      const kept = [];
      let used = 0;
      for (const s of scored) {
        const t = estimateTokens(s.sentence).estimated_tokens;
        if (used + t > budget && kept.length) break;
        kept.push(s); used += t;
      }
      kept.sort((a, b) => a.index - b.index);
      const trimmed = kept.map((k) => k.sentence).join(" ");
      return textResult(JSON.stringify({ trimmed, token_budget: budget, ...savings(args.text, trimmed) }, null, 2));
    }
    case "extract_key_points": {
      if (!args.text) return errorResult("Please pass text.");
      const { top } = pickTop(args.text, args.max_points ?? 5);
      const points = top.map((s) => `- ${s}`);
      const joined = points.join("\n");
      return textResult(JSON.stringify({ key_points: joined, ...savings(args.text, joined) }, null, 2));
    }
    case "get_sample_text": {
      return textResult(JSON.stringify({ sample_text: SAMPLE_TEXT, ...estimateTokens(SAMPLE_TEXT), note: "Try: summarize_text on this, or find_in_text with keyword December." }, null, 2));
    }
    default:
      return errorResult(`Unknown tool: ${name}`);
  }
}

function handleRequest(req) {
  if (!req || typeof req !== "object") return null;
  if (req.method?.startsWith("notifications/")) return null;
  const id = req.id ?? null;
  const result = (r) => ({ jsonrpc: "2.0", id, result: r });
  const error = (code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
  switch (req.method) {
    case "initialize": {
      const requested = req.params?.protocolVersion;
      return result({ protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0], capabilities: { tools: {} }, serverInfo: SERVER_INFO });
    }
    case "ping": return result({});
    case "tools/list": return result({ tools: TOOLS });
    case "tools/call": return result(callTool(req.params?.name, req.params?.arguments ?? {}));
    case "resources/list": return result({ resources: [] });
    case "prompts/list": return result({ prompts: [] });
    default: return error(-32601, `Method not found: ${req.method}`);
  }
}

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
      return res.end(JSON.stringify({ server: SERVER_INFO.name, status: "ok", mcp_endpoint: "POST /mcp", tools: TOOLS.map((t) => t.name), honest_note: "This server saves tokens by shrinking text locally. It does NOT give unlimited tokens — Anthropic counts tokens." }, null, 2));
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
