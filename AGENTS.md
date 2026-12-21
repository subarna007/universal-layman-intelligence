# AGENTS.md

Rules for AI coding agents (and humans) working on this repository. Read this
before changing anything. Keep it current when you change a convention.

## What this app is

Paste a YouTube or web URL → a streaming, plain-English **Layman Intelligence
Report**: TL;DR, a ~2-minute spoken explainer (browser speech), timestamped
breakdown, knowledge graph, jargon decoder, and a deep-dive search panel.

## Commands

| Task | Command |
| --- | --- |
| Dev server | `npm run dev` |
| Typecheck | `npm run typecheck` |
| Lint | `npm run lint` |
| Unit tests | `npm test` |
| Production build | `npm run build` |
| Everything CI runs | `npm run verify` |
| New migration after a schema change | `npm run db:generate` (SQLite) and `DATABASE_URL=postgres://x npm run db:generate` (Postgres) |

A change is done only when `npm run verify` is green.

## Architecture in one screen

```
Route handler (src/app/api/*)          thin: parse with Zod → rate limit → call a service → stream/JSON
  └─ src/lib/analyze.ts                cache lookup → ingest → atomic claim → pipeline → persist
       ├─ src/lib/ingest/              URL normalization, SSRF guard, readers (local/jina/firecrawl), YouTube metadata
       ├─ src/lib/ai/pipeline.ts       one streamed call → all sections; vendor-agnostic
       │    └─ src/lib/ai/provider.ts  AIProvider interface  ←  src/lib/ai/gemini/* (the only SDK importer)
       └─ src/db/                      Repository interface + libSQL and Postgres implementations
src/lib/search/                        SearchProvider interface + gemini/serper/tavily/brave + Google links fallback
src/lib/schemas/                       Zod contracts: report, API, search (single source of truth)
src/lib/sse.ts                         Typed SSE events shared by server and client
src/components/report/                 Report UI; client state lives in src/hooks/use-report-stream.ts
```

## Hard rules

1. **Vendor isolation.** Only `src/lib/ai/gemini/**` may import `@google/genai`.
   Only `src/lib/search/providers.ts` may call search vendor HTTP APIs. Routes
   and UI depend on `AIProvider` / `SearchProvider` interfaces.
2. **Every outbound fetch of a user-supplied URL goes through
   `safeFetch` or `validateUrl`** in `src/lib/ingest/ssrf.ts`. Never call
   `fetch(userUrl)` directly. Never weaken `isPublicAddress`.
3. **Zod at every boundary**: request bodies (`parseJsonBody`), env
   (`getEnv()` only — never read `process.env` elsewhere), model output, SSE
   events, third-party API responses.
4. **Report contract changes** (`src/lib/schemas/report.ts`): bump
   `REPORT_SCHEMA_VERSION`. Old cached rows then regenerate automatically.
   Update the fixture in `tests/fixtures.ts`.
5. **Errors** reaching clients are `AppError` with a code from
   `ERROR_CODES` and a user-safe message. Never leak stack traces, upstream
   bodies or keys.
6. **Database**: `schema.sqlite.ts` and `schema.pg.ts` must stay in lock-step,
   as must `repo-libsql.ts` and `repo-pg.ts`. Always generate migrations for
   both dialects; CI fails if a schema changes without one.
7. **Cache semantics**: reports are shared across users (keyed by
   `sha256(normalizedUrl)`); history is per browser via the `uli_anon`
   HttpOnly cookie. A `pending` row older than `PENDING_STALE_MS` (3 min) is
   abandoned and may be re-claimed. Keep claim logic atomic (single
   conditional `UPDATE`/`INSERT … ON CONFLICT`).
8. **Model links are never trusted**: source cards come only from grounding
   metadata or search APIs, never from model-written text.
11. **Speed first**: the report is one streamed Gemini call. Do not add extra
    sequential model calls to `/api/analyze`; put optional work behind a user
    action instead.
9. **Prompt injection**: fetched content is wrapped as data and the system
   prompt says to ignore instructions inside it. Keep it that way.
10. **No placeholders**: no `TODO`, mock data or dead code in `src/`.

## Conventions

- TypeScript `strict` + `noUncheckedIndexedAccess`. No `any`; use `unknown` and narrow.
- Server-only modules start with `import "server-only"`.
- Client components start with `"use client"` and never import from `src/db` or `src/lib/ai/gemini`.
- UI primitives live in `src/components/ui` (shadcn style, Tailwind v4 tokens in `globals.css`). Use theme tokens (`bg-card`, `text-muted-foreground`, `text-highlight`), not raw colours.
- Icons: `lucide-react` only.
- Tests: Vitest in `tests/`. Use `tests/db.ts` (in-memory SQLite with real migrations) and `fakeAI()` from `tests/fixtures.ts`. Never hit real networks in tests; stub `fetch` with `vi.stubGlobal`.
- Test hooks: `setRepositoriesForTests`, `setAIProviderForTests`, `setRateLimiterForTests`.
- `/api/analyze` must keep `export const maxDuration = 300` (Vercel Hobby maximum) and the 15 s SSE heartbeat.

## Adding things

- **A search provider**: implement `SearchProvider` in `src/lib/search/providers.ts`, add its id to `SEARCH_PROVIDER` in `env.ts` and `SearchProviderIdSchema`, wire it in `resolveSearchProvider`, document it in `.env.example` and README, add a test.
- **A reader**: implement `DocumentReader` in `src/lib/ingest/readers/`, run `validateUrl` first, register it in `readers/index.ts`.
- **An AI vendor**: implement `AIProvider`; swap it in `getAIProvider()`. The pipeline needs no change.
- **A report section**: add it to the schema (bump the version), the Stage A output schema in `prompts.ts`, `mapStageA`/`runReportPipeline`, `SectionEventSchema` in `sse.ts`, the reducer in `use-report-stream.ts`, and a component in `src/components/report/`.

## Git

Commits list only the repository owner as author. Do not add co-author or
tool attribution trailers.
