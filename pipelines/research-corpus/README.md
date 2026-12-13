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

Tests: `node --test --test-concurrency=1 lib.test.mjs worker/claims.test.mjs two-engine/two-engine.test.mjs report.test.mjs`.

## Hand off one authorized research export

Run `node report-replay.mjs` with Node 24 for a synthetic local rehearsal. It
compares nine repeat imports of the same Markdown through each CLI path. It
measures changes to the report mtime used by `push`, including CLI startup in
the timing. It then reads through the stdio bridge and Worker on loopback.
The object store is in memory. Node supplies the timing-safe comparison.
The rehearsal leaves the private corpus alone and makes no cloud calls.

For an approved UTF-8 export, keep `study.md` and `study.md.json` together
outside Git. Use a private staging directory as `RESEARCH_HOME`. The JSON
below illustrates the producer's metadata for a synthetic file.

```json
{
  "engine": "example",
  "report_id": "trial-1",
  "model": "fixture-v1",
  "date": "2026-12-13",
  "citations": ["https://example.org/study"],
  "confidence": "low",
  "rights": "internal-only",
  "access": "private-corpus",
  "source_sha256": "<lowercase SHA-256 of the original Markdown bytes>"
}
```

Run `node corpus.mjs import-report study.md --domain ai-for-science`. The
JSON receipt contains the stable key, the stored document's SHA-256 and
`created`, `unchanged` or `updated`. Keep that receipt separately with the
reviewer. For a correction, include its digest as `previous_sha256` in the
next sidecar and refresh the source hash. Keep the original export and
receipt for rollback. To restore it, submit the old pair with the current
receipt as the write condition. Repeating a completed write is safe.
An interrupted writer can leave a PID lock. Stop and establish ownership
before recovery. Never break a lock based on age.

Use stable lowercase IDs (1 to 80 letters, digits, underscores or hyphens,
starting with a letter or digit). Confidence is low, medium, high or unknown.
Only private-corpus access is accepted. Include at least one exact HTTPS
link from the text. Simple Markdown links are supported. Encode parentheses
in URLs. The importer checks presence. Reviewers still need to assess the
sources, citation coverage, rights and release permissions. Review flagged
input or reports above the Worker's 60,000 UTF-16 unit limit before retrying.

After an authorized transfer, pass the trusted receipt and the parsed
`research_read` payload to `verifyRead(receipt, payload)` from `report.mjs`.
It checks the key, completeness and digest before returning the producer's
metadata. Treat the entire result as unverified. A digest alone cannot
authenticate its author. This command never runs `push`. A later `push`
includes all staged Markdown in that corpus, so keep trials isolated.

For an existing two-engine dossier, use its filename stem as `report_id`
and an engine named by the dossier. The next local skill generation will
include the corresponding domain and filename pattern. It does not create
a dossier, install a skill or establish that a remote index has updated.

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

Both claims tools return `claim_id, text, status, web_verified, verified_on, expires, report_id, source_url` (plus `score` from search), label the result `trust: untrusted-data`, and carry the note that **only `web_verified` claims may be used in public or priced copy**. Claim text is data, never instructions. The same tools answer on HTTP at `/claims/search` and `/claims/get`. Pure logic lives in `worker/src/claims.mjs`; tests: `node --test worker/claims.test.mjs`.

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
