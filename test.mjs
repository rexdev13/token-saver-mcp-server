// Smoke test for the token-saver MCP server (stdio transport).
// Run: node test.mjs   (exit 0 = all checks passed)
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
const server = spawn("node", ["server.mjs"], { cwd: new URL(".", import.meta.url).pathname });
let buffer = ""; let nextId = 1; const pending = new Map();
function send(method, params) {
  return new Promise((resolve, reject) => {
    const id = nextId++; pending.set(id, resolve);
    server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 5000);
  });
}
server.stdout.setEncoding("utf8");
server.stdout.on("data", (chunk) => {
  buffer += chunk; let idx;
  while ((idx = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, idx).trim(); buffer = buffer.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line); pending.get(msg.id)?.(msg); pending.delete(msg.id);
  }
});
const checks = [];
function check(name, ok, detail = "") { checks.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`); }
const sample = readFileSync(new URL("sample.txt", import.meta.url), "utf8");
try {
  const init = await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke-test", version: "1.0.0" } });
  check("initialize returns server info", init.result?.serverInfo?.name === "token-saver-mcp");
  const tools = await send("tools/list", {});
  const names = tools.result?.tools?.map((t) => t.name) ?? [];
  check("tools/list returns 6 tools", names.length === 6, names.join(", "));
  const est = await send("tools/call", { name: "estimate_tokens", arguments: { text: sample } });
  const estText = est.result?.content?.[0]?.text ?? "";
  check("estimate_tokens returns a count", estText.includes("estimated_tokens"));
  const sum = await send("tools/call", { name: "summarize_text", arguments: { text: sample, max_sentences: 3 } });
  const sumJson = JSON.parse(sum.result?.content?.[0]?.text ?? "{}");
  check("summarize_text saves tokens", sumJson.percent_saved > 30, `${sumJson.before_tokens} -> ${sumJson.after_tokens} tokens, ${sumJson.percent_saved}% saved`);
  const find = await send("tools/call", { name: "find_in_text", arguments: { text: sample, keyword: "December" } });
  const findJson = JSON.parse(find.result?.content?.[0]?.text ?? "{}");
  check("find_in_text finds December sentences", findJson.matches_found >= 5, `${findJson.matches_found} matches`);
  const trim = await send("tools/call", { name: "trim_to_budget", arguments: { text: sample, max_tokens: 100 } });
  const trimJson = JSON.parse(trim.result?.content?.[0]?.text ?? "{}");
  check("trim_to_budget stays near budget", trimJson.after_tokens <= 130, `${trimJson.after_tokens} tokens`);
  const points = await send("tools/call", { name: "extract_key_points", arguments: { text: sample, max_points: 3 } });
  const pointsJson = JSON.parse(points.result?.content?.[0]?.text ?? "{}");
  check("extract_key_points returns bullets", pointsJson.key_points?.includes("- "), "3 bullets");
  const sampleCall = await send("tools/call", { name: "get_sample_text", arguments: {} });
  check("get_sample_text returns sample", sampleCall.result?.content?.[0]?.text?.includes("Northwind Stays"));
} catch (err) {
  console.log("FAIL  test crashed —", err.message); checks.push({ name: "no crash", ok: false });
} finally { server.kill(); }
const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
