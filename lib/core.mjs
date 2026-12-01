// Shared token-saver logic, used by both server.mjs (stdio + long-running HTTP)
// and api/index.js (Vercel serverless). No Node http/stdio here, so it runs anywhere.
// All work is local and deterministic, with no AI call of its own.

export const SERVER_INFO = { name: "token-saver-mcp", version: "1.0.0" };
export const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

export const SAMPLE_TEXT = `Northwind Stays Quarterly Report — December 2026.

Northwind Stays is a small hotel group in Stockholm with twelve rooms across two buildings near the harbour. December was the busiest month of the year for Northwind Stays, with occupancy reaching 94 percent in the second week of December. The December bookings were driven mainly by Christmas visitors, winter tourists, and business travellers attending end of year meetings in Stockholm. The hotel team worked long hours in December to keep check in fast and rooms clean.

Revenue in December rose to 412,000 SEK, up from 298,000 SEK in November. The increase in December revenue came from higher room prices, more weekend bookings, and a large group booking for a company Christmas party. The company Christmas party booked eight rooms for three nights in December and also booked the breakfast room for a private dinner. That single December group booking was worth 68,400 SEK.

Customer feedback in December was mostly positive. Guests praised the sea view rooms, the warm breakfast, and the friendly staff at Northwind Stays. The most common complaint in December was slow wifi in the top floor rooms, and the second most common complaint was noise from the harbour in the early morning. The hotel plans to fix the wifi in January and to offer earplugs in the harbour facing rooms.

The VIP customers in December included Anna Lindqvist from Stockholm, Erik Johansson from Gothenburg, and Maria Berg from Uppsala. Anna Lindqvist stayed for five nights in December and booked the sea view double room twice. Erik Johansson is a regular business traveller who stays at Northwind Stays almost every month. Maria Berg booked a family room for Christmas and left a five star review.

Bookings for January are slower so far, with only 41 percent of rooms booked. The team expects January bookings to rise after the New Year, when business travel returns to Stockholm. The main goal for January is to fill weekday rooms with business travellers and to promote the winter package, which includes breakfast, sauna, and a late checkout. The winter package was popular in December and sold out twice.

In summary, December was a strong month for Northwind Stays, with high occupancy, high revenue, and happy guests. The main problems to fix are the wifi on the top floor and the morning harbour noise. January will be quieter, so the team will focus on repairs, staff training, and the winter package promotion.`;

const STOPWORDS = new Set(("a an the and or but if then else for of to in on at by with from as is are was were be been being it its this that these those we you they he she i me my our your their his her not no yes do does did have has had will would can could should may might must very just also more most other some any all each".split(" ")));

export function estimateTokens(text) {
  const chars = text.length;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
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
    for (const w of sentence.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/)) score += freq.get(w) ?? 0;
    return { sentence, index, score };
  });
}

function pickTop(text, count) {
  const sentences = splitSentences(text);
  const freq = wordFreq(sentences);
  const scored = scoreSentences(sentences, freq);
  const top = [...scored].sort((a, b) => b.score - a.score).slice(0, Math.max(1, count));
  top.sort((a, b) => a.index - b.index);
  return { sentences, top: top.map((t) => t.sentence) };
}

function savings(before, after) {
  const b = estimateTokens(before).estimated_tokens;
  const a = estimateTokens(after).estimated_tokens;
  const saved = b - a;
  const pct = b ? Math.round((saved / b) * 100) : 0;
  return { before_tokens: b, after_tokens: a, tokens_saved: saved, percent_saved: pct };
}

function textResult(text) { return { content: [{ type: "text", text }] }; }
function errorResult(message) { return { content: [{ type: "text", text: `Error: ${message}` }], isError: true }; }

export const TOOLS = [
  { name: "estimate_tokens", description: "Estimate how many tokens a text will use in Claude (about 4 characters per token), with character and word counts. Use this BEFORE sending a long text, so there are no surprises.", inputSchema: { type: "object", properties: { text: { type: "string", description: "The text to measure" } }, required: ["text"] } },
  { name: "summarize_text", description: "Shrink a long text to its most important sentences, locally, with no AI call. Returns the short version plus before/after token counts and percent saved. Claude then only reads the short version.", inputSchema: { type: "object", properties: { max_sentences: { type: "number", description: "How many sentences to keep (default 3)" }, text: { type: "string", description: "The long text to shrink" } }, required: ["text"] } },
  { name: "find_in_text", description: "Find only the sentences about a keyword, instead of sending the whole document to Claude. Returns matching sentences plus before/after token counts.", inputSchema: { type: "object", properties: { keyword: { type: "string", description: "Word to search for, e.g. December" }, text: { type: "string", description: "The text to search" } }, required: ["text", "keyword"] } },
  { name: "trim_to_budget", description: "Trim a text to a token budget, keeping the most important sentences in their original order. Returns the trimmed text plus before/after token counts.", inputSchema: { type: "object", properties: { max_tokens: { type: "number", description: "Token budget, e.g. 300 (default 300)" }, text: { type: "string", description: "The text to trim" } }, required: ["text"] } },
  { name: "extract_key_points", description: "Turn a long text into short bullet key points, locally, with no AI call. Returns the bullets plus before/after token counts and percent saved.", inputSchema: { type: "object", properties: { max_points: { type: "number", description: "How many bullet points to return (default 5)" }, text: { type: "string", description: "The long text" } }, required: ["text"] } },
  { name: "get_sample_text", description: "Get a long sample report (about Northwind Stays) to try the other tools on, without pasting a long text yourself. Use it to test summarize_text, find_in_text, trim_to_budget and estimate_tokens.", inputSchema: { type: "object", properties: {} } },
];

export function callTool(name, args = {}) {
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
      const kept = []; let used = 0;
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
    default: return errorResult(`Unknown tool: ${name}`);
  }
}

export function handleRequest(req) {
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

export function statusJson() {
  return { server: SERVER_INFO.name, status: "ok", mcp_endpoint: "POST /mcp", tools: TOOLS.map((t) => t.name), honest_note: "This server saves tokens by shrinking text locally. It does NOT give unlimited tokens — Anthropic counts tokens." };
}
