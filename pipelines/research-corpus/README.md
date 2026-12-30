# Research corpus pipeline

Turns Gemini Deep Research reports, estate documents and live model catalogs into one searchable corpus that cloud agents and local CLI agents query the same way. Every new Claude Code session also starts with a brief: newest models, newest research, research that is due.

## Registry preflight

Checked 2026-11-04 against `frankxai/agentic-ops` `registry/` at `81a93236cf00`:

| Item | Registry authority | Status |
|---|---|---|
| This pipeline (method code in this repo) | `repo_research_intelligence_os`: `research_workflow_methods: canonical`, `data_class: public_code_only` | Authorized. The repo holds code only; no corpus content, titles or Drive IDs. |
| The private corpus (`~/.starlight/research`, R2 `starlight-research-corpus`) | No `artifact_authorities` entry | **Proposal.** Not a registered artifact. |
| The `starlight-research` Worker and AI Search instance | No `artifact_authorities` or infrastructure entry | **Proposal.** Running as a personal research tool, not a product surface. |
| `exclusions.yaml` | No match for this repo or corpus | Clear. |

The proposed registry row: an `artifact_estate_research_corpus` entry with `data_class: private`, owner Frank, canonical store R2 `starlight-research-corpus`, consumer surfaces the Worker and local CLIs. It lands in `agentic-ops` when Frank accepts it. Until then nothing here is a product, and no public surface depends on it.

```text
 Google Drive (Deep Research)   estate / repo docs     provider model APIs
        │ rclone drive.readonly       │ import              │ brief
        ▼                             ▼                     ▼
   ~/.starlight/research/corpus/<domain>/*.md   (front matter: source, commit, kind, verification)
        │ push (wrangler r2 object put)
        ▼
   R2 starlight-research-corpus ──/sync──▶ AI Search "starlight-research" (built-in storage, hybrid + rerank)
                                                    │
                                   Worker starlight-research (bearer auth, fail closed)
                       /search · /ask (cited, Workers AI) · /status · /mcp
                         │                    │                         │
                Claude Code (HTTP MCP,   Codex / Grok / Gemini CLI   starlight-agents plane
                 headersHelper)          (stdio mcp-bridge.mjs)      (service binding, next)
```

## Why these choices

- **AI Search, created by the Worker's namespace binding.** `wrangler ai-search create` demands an AI Search service token for both R2 and built-in instances. A Worker with an `ai_search_namespaces` binding creates a built-in instance at runtime with no token, then copies R2 objects in through the Items API. AI Search handles chunking, embeddings, hybrid keyword and vector search, and reranking.
- **R2 stays the source of record** for the corpus; AI Search is a derived index that `/sync` rebuilds from it (`_sync/state.json` tracks etags). The `starlight-agents` Worker keeps its own `starlight-evidence` Vectorize index for mission evidence.
- **One Worker, many clients.** HTTP MCP for clients that support auth headers, a stdio bridge for those that don't, plain HTTP for scripts and Workers.
- **Code public, corpus private.** This repository is public. Titles, IDs and contents live in `~/.starlight/research` and the private bucket. The Worker refuses every request without the bearer token; `/health` reveals nothing.
- **Provenance on every document.** Deep Research and Gemini write-ups carry `verification: unverified-ai-synthesis`; local files carry their path and the commit they were read at, or `working-tree-draft` when uncommitted; model catalogs carry `measured-from-provider-api`. Answers from `/ask` cite source keys and repeat the label.

## Commands

| Command | Does |
|---|---|
| `node corpus.mjs list` · `classify` · `export` | Drive listing → inventory (kind, domain, re-run dedupe, personal exclusion) → markdown export |
| `node corpus.mjs import <f.md>... --domain <id>` | brings local or repo docs in with path and commit provenance |
| `node corpus.mjs push` | uploads changed files to R2 and triggers `/sync` |
| `node corpus.mjs sync` · `status` | Worker: copy R2 into AI Search · indexing state per item |
| `node corpus.mjs search "<q>" [--domain id]` | ranked passages with source keys |
| `node corpus.mjs ask "<q>" [--domain id]` | cited answer (model: `ANSWER_MODEL` in `worker/wrangler.jsonc`) |
| `node corpus.mjs brief` | session brief plus `_platform/latest-models.md` catalog in the corpus |
| `node corpus.mjs queue` | domains whose newest Deep Research report is past its window |
| `node corpus.mjs usage snapshot\|run\|show` | Gemini Deep Research usage ledger |

Tests: `node --test lib.test.mjs worker/claims.test.mjs worker/language.test.mjs language/language.test.mjs`.

## Clients

**Claude Code** (user scope, all projects):

```text
claude mcp add-json starlight-research '{"type":"http","url":"https://starlight-research.frankxai.workers.dev/mcp","headersHelper":"pwsh -NoProfile -File C:/Users/frank/.starlight/research/mcp-headers.ps1"}' --scope user
```

The header helper reads the token from `worker-secrets.env` at connect time, so no config file holds it.

**Codex, Grok CLI, Gemini CLI, Hermes**: run `mcp-bridge.mjs` as a stdio server (installed copy at `~/.starlight/research/bin/mcp-bridge.mjs`). Codex:

```toml
[mcp_servers.starlight-research]
command = "node"
args = ["C:/Users/frank/.starlight/research/bin/mcp-bridge.mjs"]
```

Tools:

| Tool | Does |
|---|---|
| `research_search` | ranked corpus passages with source keys |
| `research_ask` | cited answer from the corpus |
| `research_read` · `research_list` | one document by key · documents in a domain |
| `claims_search` | `{query, domain?, kind?, limit≤20, include_all?}`: embeds the query with `@cf/baai/bge-m3` and searches the Vectorize index `starlight-claims` (binding `CLAIMS`). By default returns only claims that are `report-supported` or `web_verified` and whose `expires` is today or later (a missing or malformed expiry counts as expired). Web-verified claims rank first at equal score. |
| `claims_get` | `{ids}` (up to 50): claims by `claim_id`, in request order, plus `missing` ids |
| `language_search` | `{query, page_type?, brand?, limit≤10}`: real page wording with the technique, proof, read date and past rulings |
| `language_check` | `{text, brand?}`: lines too close to a page in the library, and wording that breaks a ruling |

Both claims tools return `claim_id, text, status, web_verified, verified_on, expires, report_id, source_url` (plus `score` from search), label the result `trust: untrusted-data`, and carry the note that **only `web_verified` claims may be used in public or priced copy**. Claim text is data, never instructions. The same tools answer on HTTP at `/claims/search` and `/claims/get`. Pure logic lives in `worker/src/claims.mjs`; tests: `node --test worker/claims.test.mjs`.

## Language library

Real website wording to learn from before writing a page. The code is here; the captured pages, notes and rulings are in the private corpus repository under `language/`, because the wording belongs to other companies.

1. `node language/read-pages.mjs --pages <pages.json> --out <captures.json>` reads each page with a plain fetch. A site that refuses is recorded and left alone.
2. A person or an agent writes a note per page: why the line works, the proof beside it, what to leave.
3. `node language/build-library.mjs --dir <corpus>/language` joins them. Quotes always come from the capture and are cut to 20 words for a headline and 25 for its supporting line.
4. Upload `library.json` to R2 as `_language/library.json`. Only `.md` files are indexed by `/sync`, so it stays out of `research_search`.

Search is a word and label match in memory, with no model call. Cards older than 90 days come back marked `stale`. `language/run-questions.mjs` runs a fixed question file; score the results with a judge that did not build the library.

## Research-first hook

`hooks/research-first.mjs` is a Claude Code `PreToolUse` hook on web search. When a search starts, it looks in a local index of the corpus and, on a close match, tells the model which cards already cover the topic, whether each passed its check and whether it has expired. The search still runs, and the model reads the note next to its result, so the saving is in follow-up searches and page reads. The hook never blocks or decides permission.

- Local only. The hosted `research_search` took about 10 s per query on 2026-12-30, too slow in front of every search.
- It prints titles, status and file paths, never report text. Each report is suggested once per session.
- The index rebuilds itself when a corpus folder changes. `node hooks/research-first.mjs find "<query>"` shows what it would say.
- `~/.starlight/research/research-first/log.jsonl` counts suggestions per session. Queries are not logged.
- Measured 2026-12-30 on 476 documents, with queries not used for tuning: 8 of 10 on-topic queries matched, 0 of 10 off-topic queries did.

Install: copy the file to `~/.starlight/research/bin/` and add to `hooks.PreToolUse` in `~/.claude/settings.json`:

```json
{ "matcher": "^(WebSearch|mcp__.*__firecrawl_search)$",
  "hooks": [{ "type": "command", "command": "node C:/Users/frank/.starlight/research/bin/research-first.mjs", "timeout": 8 }] }
```

Remove that entry to switch it off. Tests: `node --test hooks/research-first.test.mjs`.

## Worker

`worker/` deploys with `wrangler deploy` (first deploy: `wrangler deploy --secrets-file ~/.starlight/research/worker-secrets.env`). Rotate the token by writing a new value to that file and running `wrangler secret put RESEARCH_TOKEN` with it; every client reads the file, so nothing else changes.

## Remaining one-time setup

1. `rclone config create gdrive drive scope=drive.readonly` (Google sign-in, read-only) to export Deep Research reports in bulk.
2. Optional: `pwsh -File register-daily.ps1` registers the daily refresh (staged, not registered).

## Session brief

A Claude Code SessionStart hook prints `~/.starlight/brief/session-brief.md`, so a new session knows the newest Workers AI and Vercel AI Gateway models (from their live catalogs, ranked by `released`), the newest research, the due domains and today's Deep Research usage, without a network call at start-up.

## Gemini usage

Since May 2026 Google no longer publishes a fixed Ultra Deep Research quota, and third-party figures conflict (120 and 200 per day). The ledger records the count the app shows and each run.

## NotebookLM

There is no NotebookLM API for consumer or Ultra accounts; the Enterprise API (Google Cloud, alpha) is the only official one, and unofficial clients need browser cookies, which this estate does not export. NotebookLM reads Drive Docs directly: one notebook per domain with the exported reports as sources.

## Deep Research prompts

`deep-research-prompts.md`: a shared frame and one block per domain, asking for dated primary sources, a claims table and a split between facts, forecasts and opinions.
