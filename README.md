# Universal Layman Intelligence Engine

Paste **any YouTube video** or **any web link** (articles, research papers, docs, threads) and get a streaming, plain-English **Layman Intelligence Report**:

- **The 30-second version.** No jargon, like a sharp friend explaining it over coffee.
- **Core breakdown.** What the source actually says, with clickable `MM:SS` timestamps synced to an embedded YouTube player.
- **Listen instead.** A ~2-minute spoken explainer read aloud in your browser, with speed and voice controls and a highlighted transcript.
- **Knowledge graph.** An interactive concept map of how the source's key ideas connect; tap any concept to explore it.
- **Jargon decoder.** Every technical term explained in one sentence with a real-world analogy, plus a one-click "Search deeper" button.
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
  K -- yes --> Y[oEmbed metadata ∥ captions: Supadata → YouTube Innertube]
  K -- no --> S[SSRF guard → DNS-pinned fetch → linkedom + Readability → Markdown / raw PDF]
  Y & S --> CL[Atomic DB claim · stale pending >3 min recovered]
  CL --> A["One streamed Gemini call<br/>captions as text (fast) · else the video itself<br/>TL;DR · breakdown · jargon · knowledge graph · audio script"]
  A --> Z[Zod-validated sections → SSE to UI]
  Z --> D[(SQLite · Turso · Postgres)]
  Z --> AU[Browser speech reads the audio script]
  U -- POST /api/search --> SP[SearchProvider: Gemini · Serper · Tavily · Brave · Google links]
```

| Layer | Where | Notes |
| --- | --- | --- |
| Routes | `src/app/api/*` | Thin handlers. `/api/analyze` streams SSE with a 15 s heartbeat and `maxDuration = 300`. |
| Ingestion | `src/lib/ingest/` | URL normalization, SSRF guard, pluggable readers (`local`, `jina`, `firecrawl`), YouTube metadata. |
| AI | `src/lib/ai/` | `AIProvider` interface; Gemini implementation in `gemini/`. The one-call pipeline is vendor-agnostic. |
| Search | `src/lib/search/` | `SearchProvider` interface, four providers, a zero-key Google link builder and a 24 h cache. |
| Data | `src/db/` | Drizzle schemas and repositories for libSQL (SQLite/Turso) and PostgreSQL, auto-migrated. |
| UI | `src/components/` | Next.js 16 App Router, React 19, Tailwind v4, shadcn-style primitives, dark mode. |

### How the report streams

1. **YouTube is transcript-first.** Captions are fetched in parallel with the video details (Supadata if `SUPADATA_API_KEY` is set, then YouTube's own caption tracks) and sent to Gemini as timestamped text, which typically finishes in a few seconds. Only videos without captions are watched natively (static sampling, agentic for long videos, low media resolution).
2. One Gemini call reads the source and streams back a single JSON report: TL;DR, timestamped breakdown, jargon, a concept graph and a ~300-word audio script.
3. The TL;DR streams onto the page while it is written; the other sections are validated and sent when the call ends. A malformed graph or audio script is dropped, never fatal.
4. **No silent waits.** A busy (429/5xx) model is swapped for the next one in `GEMINI_FALLBACK_MODELS` straight away. A model that stays quiet for 10 s (text) or 14 s (video) gets a second model started beside it, and whichever writes first wins. One that goes silent halfway through is replaced after 12 s. Every switch is shown live. The browser retries brief overloads by itself (8 s, then 20 s).
5. **Your library stays in your browser.** Finished reports are kept in `localStorage`, so they survive deploys and need no account.
6. Every stream ends with a `done` or `error` event, and the browser treats 45 s of silence (heartbeats included) as a dead connection, so the UI never stays stuck loading.
7. **Listen** uses the browser's built-in speech (Web Speech API): instant, free, no audio files or extra API calls.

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
| `GEMINI_VIDEO_MODEL` | `gemini-3.5-flash-lite` | Model that watches YouTube videos. Flash-Lite is the fastest. |
| `GEMINI_TEXT_MODEL` | `gemini-3.5-flash-lite` | Articles, PDFs and search answers. |
| `TEXT_HEDGE_MS` / `VIDEO_HEDGE_MS` | `10000` / `14000` | Start a second model alongside one that has been quiet this long. |
| `STREAM_STALL_MS` | `12000` | A model that stops mid-answer for this long is replaced. |
| `GEMINI_FALLBACK_MODELS` | `gemini-4-hydrogen,gemini-3.8-flash` | Tried in order when a model is busy (429/5xx) or slow to start. Must support YouTube video. |
| `TEXT_ATTEMPT_TIMEOUT_MS` / `VIDEO_ATTEMPT_TIMEOUT_MS` | `25000` / `45000` | A model that hasn't started writing by then is dropped for the next one. |
| `SUPADATA_API_KEY` | — | Recommended. Cloud-reliable YouTube captions for the fast transcript path (`TRANSCRIPT_API_KEY` is an alias). |
| `GEMINI_THINKING_LEVEL` | `low` | `minimal`, `low`, `medium` or `high`. Lower is faster. |
| `VIDEO_MEDIA_RESOLUTION` | `low` | `low`, `medium` or `high` tokens per video frame. Lower is faster. |
| `GEMINI_CALL_TIMEOUT_MS` | `120000` | Hard ceiling for one call once it is writing. The whole request stops at 290 s. |
| `GEMINI_STRUCTURE_MODEL` | `gemini-3.5-flash-lite` | Writes answers from Serper/Brave search snippets. |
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

- Without `SUPADATA_API_KEY`, captions come straight from YouTube, which sometimes refuses cloud servers; those videos use the slower watch-the-video path.
- Gemini can only watch **public** YouTube videos. Private or unlisted ones fail with a clear message. The free tier allows up to 8 hours of YouTube video per day.
- If the AI can't watch a video (too long, age- or region-restricted), the engine falls back to the creator's description. That needs `YOUTUBE_API_KEY` and a description of at least 300 characters, and the report is clearly labelled as description-based.
- Pages that render all their content with JavaScript need `READER_PROVIDER=jina` or `firecrawl`.

## License

[MIT](./LICENSE) © 2026 Subarna Dahal
