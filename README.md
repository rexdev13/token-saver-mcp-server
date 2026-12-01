# Token-saver MCP server

A working MCP server that helps Claude use **fewer** tokens, so a Pro limit lasts longer.

## The honest promise

This server does **not** give unlimited tokens, and it cannot change Claude's limits. Anthropic counts tokens on their side, and no MCP can change that.

What it does, locally, with no AI call of its own:

- `estimate_tokens` — measure a text before you send it, so there are no surprises
- `summarize_text` — shrink a long text to its most important sentences
- `find_in_text` — return only the sentences about a keyword, instead of the whole document
- `trim_to_budget` — trim a text to a token budget, keeping the most important sentences
- `extract_key_points` — turn a long text into short bullet points
- `get_sample_text` — get a long sample report to try the tools on, without pasting anything

Every tool reports before/after token counts and percent saved, so you can see the saving.

No dependencies — Node.js standard library only (Node 18+). All work is local and deterministic.

## Try it locally

```bash
cd token-saver-mcp-server
node test.mjs
node server.mjs --http --port 3000
```

## Use it in Claude

Add the MCP endpoint to Claude (Settings > Connectors > Add custom connector), then ask:

- "Get the sample text, then summarize it in 3 sentences and tell me how many tokens I saved"
- "Find only the sentences about December in the sample text"
- "Trim the sample text to 100 tokens"

## Live demo

- Manufact: status page is `<url>/`, MCP endpoint is `<url>/mcp`, try-it-in-a-browser chat is `<url>/chat`.
- Vercel: same paths, with the serverless entry point in `api/index.js` and shared logic in `lib/core.mjs`. `vercel.json` rewrites `/`, `/mcp` and `/chat` to that function.
