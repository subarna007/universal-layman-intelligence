# Universal Layman Intelligence Engine

Paste **any YouTube video** or **any web link** (articles, research papers, docs, threads) and get a streaming, plain-English **Layman Intelligence Report**:

- **The 30-second version.** No jargon, like a sharp friend explaining it over coffee.
- **Core breakdown.** What the source actually says, with clickable `MM:SS` timestamps synced to an embedded YouTube player.
- **Past → Present → Future.** Live Google-grounded research on how the topic used to work, where it stands today and where it's heading.
- **Jargon decoder.** Every technical term explained in one sentence with a real-world analogy, plus a one-click "Search deeper" button.
- **Blind spots and counterpoints.** What the creator skipped, oversimplified or got wrong.
- **Deep-dive search.** Ask anything, or click any concept, and get an AI answer with source cards. It falls back to direct Google links with zero API keys.

Reports are cached and shared, so the same link pasted twice comes back instantly at $0 AI cost. Each browser keeps its own private history.

---

## Architecture

```mermaid
flowchart LR
  U[Browser] -- POST /api/analyze --> V[Zod validate]
  V --> N[Normalize URL → sha256]
  N --> C{Cached?}
  C -- yes --> R[Replay report as SSE · no AI cost]
  C -- no --> L[Rate limit per IP]
  L --> K{YouTube?}
  K -- yes --> Y[oEmbed / Data API metadata]
  K -- no --> S[SSRF guard → DNS-pinned fetch → Readability + DOMPurify → Markdown / raw PDF]
  Y & S --> CL[Atomic DB claim · stale pending >3 min recovered]
  CL --> A["Stage A · Gemini streaming JSON<br/>YouTube: agentic → static → description fallback"]
  A -- "subject detected mid-stream" --> T[Stage B · Timeline research<br/>Google Search grounding + title + subject]
  A --> B[Stage B · Blind-spot research]
  A & T & B --> Z[Zod-validated sections → SSE to UI]
  Z --> D[(SQLite · Turso · Postgres)]
  U -- POST /api/search --> SP[SearchProvider: Gemini · Serper · Tavily · Brave · Google links]
```

| Layer | Where | Notes |
| --- | --- | --- |
| Routes | `src/app/api/*` | Thin handlers. `/api/analyze` streams SSE with a 15 s heartbeat and `maxDuration = 300`. |
| Ingestion | `src/lib/ingest/` | URL normalization, SSRF guard, pluggable readers (`local`, `jina`, `firecrawl`), YouTube metadata. |
| AI | `src/lib/ai/` | `AIProvider` interface; Gemini implementation in `gemini/`. The pipeline is vendor-agnostic. |
| Search | `src/lib/search/` | `SearchProvider` interface, four providers, a zero-key Google link builder and a 24 h cache. |
| Data | `src/db/` | Drizzle schemas and repositories for libSQL (SQLite/Turso) and PostgreSQL, auto-migrated. |
| UI | `src/components/` | Next.js 16 App Router, React 19, Tailwind v4, shadcn-style primitives, dark mode. |

### How the report streams

1. **Stage A** sends the video (YouTube URL; static watching for normal videos, `mediaProcessing: AGENTIC` for long ones), the PDF bytes or the article's Markdown to Gemini with a strict JSON schema, and streams the response.
2. As soon as the streamed JSON contains a complete `subject`, **Stage B timeline research** starts in parallel using Google Search grounding. It gets both the source title and the subject so it stays on topic.
3. When Stage A finishes, the TL;DR, breakdown and jargon sections are validated and sent. **Blind-spot research** then runs against the full breakdown.
4. Grounded notes are converted to strict JSON by a cheap Flash-Lite call. Source cards come only from grounding metadata, so links can never be invented by the model.
5. Gemini calls retry 429/5xx with short backoff, then switch once to `GEMINI_FALLBACK_MODEL`. Every stream ends with a `done` or `error` event, and the browser treats 45 s of silence (heartbeats included) as a dead connection, so the UI never stays stuck loading.
6. If Stage B fails, its section is replaced by a clear message. The rest of the report still arrives and is cached.

### Security

- **SSRF guard.** Only http/https on allow-listed ports, no credentials. Every DNS answer must be public unicast; loopback, private, link-local (including cloud metadata `169.254.169.254`), CGNAT, ULA, IPv4-mapped and NAT64 ranges are blocked. Sockets are **pinned to the validated IP**, which defeats DNS rebinding. Redirects are followed manually and re-validated on every hop. Size and time caps apply while streaming.
- **Sanitized extraction.** HTML is parsed with linkedom, a pure-JS DOM with no script engine that runs on any serverless platform. Scripts, frames, embedded objects, event handlers and `javascript:`/`data:` URLs are stripped before Readability runs.
- **Prompt-injection hardening.** Fetched content is passed as delimited data, and the model is told to ignore instructions inside it.
- **Rate limiting** per IP on `/api/analyze` (fresh generations only; cache hits are free) and `/api/search`. Uses Upstash Redis when configured, otherwise in-memory.
- **Security headers**, `X-Powered-By` removed, and an HttpOnly, SameSite=Lax history cookie.

---

## Quickstart

Requirements: **Node.js 22** (the HTML reader needs Node 22.12 or newer).

```bash
git clone https://github.com/subarna007/universal-layman-intelligence.git
cd universal-layman-intelligence
npm install
cp .env.example .env.local     # then set GEMINI_API_KEY
npm run dev                    # http://localhost:3000
```

The SQLite database (`./data/app.db`) and its tables are created automatically on the first request.

Health check: `GET /api/health` reports database, AI-key and provider status.

## Environment variables

Only `GEMINI_API_KEY` is required. Everything is validated at startup by `src/lib/env.ts`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | — | **Required.** Google AI Studio key. |
| `GEMINI_VIDEO_MODEL` | `gemini-3.8-flash` | Model that watches YouTube videos. Must support agentic video. |
| `GEMINI_TEXT_MODEL` | `gemini-3.8-flash` | Articles, PDFs, grounded research and search answers. |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.6-flash` | Used when a model is overloaded (429/5xx) after retries. Must support YouTube video. |
| `GEMINI_CALL_TIMEOUT_MS` | `180000` | Time limit for one source-understanding call. The whole request stops at 290 s. |
| `GEMINI_STRUCTURE_MODEL` | `gemini-3.5-flash-lite` | Converts research notes to strict JSON. |
| `VIDEO_PROCESSING` | `auto` | `auto` uses fast static watching for normal videos and token-saving agentic mode for long ones; `agentic` or `static` forces a mode. Each falls back to the other, then to the description. |
| `LONG_VIDEO_MINUTES` | `20` | In `auto` mode, videos longer than this use agentic mode (needs `YOUTUBE_API_KEY` to know the duration). |
| `DATABASE_URL` | `file:./data/app.db` | SQLite file, `libsql://…` (Turso) or `postgres://…`. |
| `DATABASE_AUTH_TOKEN` | — | Turso auth token. |
| `SEARCH_PROVIDER` | `gemini` | `gemini`, `serper`, `tavily`, `brave` or `none`. |
| `SERPER_API_KEY` / `TAVILY_API_KEY` / `BRAVE_API_KEY` | — | Key for the chosen search provider. |
| `READER_PROVIDER` | `local` | `local`, `jina` or `firecrawl`. Use a hosted reader for JavaScript-heavy sites. |
| `JINA_API_KEY` / `FIRECRAWL_API_KEY` | — | Reader keys. Jina also works without a key at lower limits. |
| `YOUTUBE_API_KEY` | — | Adds duration (timestamp validation) and description (fallback). |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | — | Shared rate limiting across serverless instances. |
| `RATE_LIMIT_ANALYZE_PER_HOUR` | `10` | Fresh analyses per IP per hour. |
| `RATE_LIMIT_SEARCH_PER_MIN` | `20` | Searches per IP per minute. |
| `TRUST_PROXY_HEADERS` | `true` | Trust `X-Forwarded-For`. Set `false` if exposed directly. |
| `FETCH_TIMEOUT_MS` / `FETCH_MAX_BYTES` / `SSRF_ALLOWED_PORTS` | `10000` / `5242880` / `80,443` | Fetch safety limits. |

## Deployment

### Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fsubarna007%2Funiversal-layman-intelligence&env=GEMINI_API_KEY,DATABASE_URL,DATABASE_AUTH_TOKEN,UPSTASH_REDIS_REST_URL,UPSTASH_REDIS_REST_TOKEN)

Vercel's filesystem is ephemeral, so use a hosted database:

1. Create a free [Turso](https://turso.tech) database (`libsql://…` + token) or any Postgres (Neon, Supabase).
2. Set `GEMINI_API_KEY`, `DATABASE_URL`, `DATABASE_AUTH_TOKEN` (Turso).
3. Add Upstash Redis so rate limits are shared across instances.
4. `/api/analyze` declares `maxDuration = 300`, the Hobby plan maximum with Fluid compute.

Migrations run automatically on the first request.

### Docker

```bash
docker build -t layman-intelligence .
docker run -p 3000:3000 -e GEMINI_API_KEY=your_key -v layman-data:/app/data layman-intelligence
```

The image uses Next.js standalone output, runs as a non-root user, keeps SQLite on the `/app/data` volume and ships a health check.

## Development

```bash
npm run verify        # typecheck + lint + tests + build (what CI runs)
npm test              # Vitest unit and route tests
npm run db:generate   # after editing src/db/schema.*.ts (generate for both dialects)
npm run db:studio     # browse the local database
```

The test suite covers URL normalization, SSRF blocking (including rebinding-style and encoded-IP cases), the Zod report contract, partial-JSON streaming, the repository (claim races, stale-pending recovery, history isolation), and the `/api/analyze`, `/api/search` and `/api/history` handlers (validation, cache replay, rate limiting, graceful degradation, heartbeats). Tests never touch the network.

See [`AGENTS.md`](./AGENTS.md) for architecture rules and extension recipes.

## Known limits

- Gemini can only watch **public** YouTube videos. Private or unlisted ones fail with a clear message. The free tier allows up to 8 hours of YouTube video per day.
- If the AI can't watch a video (too long, age- or region-restricted), the engine falls back to the creator's description. That needs `YOUTUBE_API_KEY` and a description of at least 300 characters, and the report is clearly labelled as description-based.
- Pages that render all their content with JavaScript need `READER_PROVIDER=jina` or `firecrawl`.

## License

[MIT](./LICENSE) © 2026 Subarna Dahal
