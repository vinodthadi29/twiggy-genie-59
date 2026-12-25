# Twiggy Genie

Crave it. Say it. Genie it.

**Live application:** https://twiggy-genie-wheat.vercel.app  
**Public repository:** https://github.com/vinodthadi29/twiggy-genie-59  
**Production MCP endpoint:** `POST https://twiggy-genie-wheat.vercel.app/mcp`  
**Evaluation token endpoint:** `POST https://twiggy-genie-wheat.vercel.app/api/eval/token`

**Submission documents:** [`ARCHITECTURE.md`](./ARCHITECTURE.md) (system design, schema, state machines, limitations), [`INTERVIEW_GUIDE.md`](./INTERVIEW_GUIDE.md) (code walkthrough and Q&A), [`FINAL_SUBMISSION_REPORT.md`](./FINAL_SUBMISSION_REPORT.md) (audit and verification report), [`docs/SECURITY_AUDIT.md`](./docs/SECURITY_AUDIT.md) (security findings and evidence). The live evaluation dashboard is `/evaluations` and the MCP connection centre is `/connect`.

## Project overview

Twiggy Genie is a conversational food-ordering agent for a real 120-restaurant, 3,000-dish catalogue across six Indian cities. A signed-in user talks to Genie in English, Hindi, Hinglish or Telugu (voice or text). Genie discovers real dishes through an authenticated MCP server, keeps saved dietary, allergen and budget rules strictly enforced in TypeScript and Postgres, prepares an exact preview and waits for the person to press the approval button. Orders above ₹2,000 need a second explicit approval of the exact total. Every order has a persisted, simulated delivery timeline (no live GPS) with cancellation and reorder rules.

It is also a real MCP server: any MCP client (Model Context Protocol SDK, Inspector, desktop client) can connect to `POST /mcp` with a bearer token from `POST /api/eval/token` and use the same eight commerce tools the agent uses.

### Screenshots (captured from the production deployment, 25 December 2026)

| Landing | Genie workspace |
| --- | --- |
| ![Landing page](public/screenshots/landing.png) | ![Genie workspace](public/screenshots/genie-workspace.png) |
| **Evaluation dashboard** | **MCP connection centre** |
| ![Evaluation dashboard](public/screenshots/evaluations.png) | ![MCP connection centre](public/screenshots/connect.png) |

The evaluation-dashboard screenshot shows the report that was deployed on 24 December; the freshly re-run 25 December evidence is in `reports/latest-*.json` and renders on `/evaluations` after the next deployment of this branch.

## Technology stack

| Layer | Technology |
| --- | --- |
| Framework | Next.js 16.4 (App Router, Turbopack), React 19, TypeScript 5.7 strict |
| UI | Tailwind CSS v4 design tokens, shadcn-style primitives, `lucide-react`, SWR |
| Database | Supabase Postgres — 25 tables, all RLS-enabled (33 policies), 10 SQL migrations, `SECURITY DEFINER` RPCs |
| Auth | Supabase Auth — email + password sessions, cookie SSR via `proxy.ts` |
| AI | Vercel AI SDK 7 (`streamText`), `@ai-sdk/google` (default `gemini-3.5-flash-lite`), `@ai-sdk/mcp` client |
| MCP | Official `@modelcontextprotocol/sdk` — `McpServer` + stateless Streamable HTTP transport, 8 tools |
| Validation | Zod 4 on REST bodies, agent state, MCP tool inputs and outputs |
| Testing / evals | Node built-in test runner, official MCP SDK client, `scripts/eval/*` CLI, production MCP audit script |

## Feature status

| Feature | Status | Evidence |
| --- | --- | --- |
| Email/password authentication, onboarding, profile | **Implemented, verified** | Production sign-in with demo account; `proxy.ts` redirect of `/genie` to `/login`; auth tests |
| Restaurant discovery & menus (120 restaurants, 3,000 dishes, 6 cities, 8 cuisines) | **Implemented, verified** | `search_restaurants` / `get_menu`; intents 40/40; security closed-restaurant and diet/allergen cases |
| Cart management | **Implemented, verified** | `view_cart` / `add_to_cart`; authoritative paise totals; backend suite 44/44 |
| Order preview, confirmation, placement | **Implemented, verified** | Single-use confirmation bound to cart/profile/total/expiry; >₹2,000 second approval; concurrency test; production MCP audit 20/20 |
| Order tracking, cancellation, reorder | **Implemented, verified** | Persisted deterministic lifecycle, authenticated SSE + polling fallback, cancellation matrix, reorder re-validation (`tests/genie-live.integration.test.mjs`) |
| AI conversations (Genie agent) | **Implemented, verified** | Streaming agent over real MCP tools; Agent Lens; 40/40 official intents (merged run); Genie agent suites 7/7 |
| MCP server — 8 tools over Streamable HTTP | **Implemented, verified** | Official MCP SDK client: local contract 10/10, production audit 20/20, exact tool names/schemas/annotations |
| Evaluation token endpoint `POST /api/eval/token` | **Implemented, verified** | Fresh isolated users, profile applied, rate-limited 5/min/IP; exercised against production |
| Dietary, allergen and budget enforcement | **Implemented, verified** | `lib/guardrails/food-safety.ts` + SQL `tg_dish_safety_error`; security deterministic 15/15, LLM adversarial 5/5, 0 violations |
| Taste Memory, Craving Compass, favourites | **Implemented, verified** | `tests/personalization.integration.test.mjs`, unit tests 13/13 |
| Genie Live tracking page | **Implemented, verified** | Integration tests (SSE, polling, reorder, cancellation); tracking page verified in the 24 December browser audit recorded in `FINAL_SUBMISSION_REPORT.md`; orders placed on production during the MCP audit |
| Genie Voice | **Implemented, partially verified** | Web Speech feature detection and error paths verified; live microphone input cannot be automated in this environment (documented in §Genie Voice) |
| Feast Together group ordering | **Implemented, verified** | 9/9 integration tests (`pnpm test:group`) |
| MCP connection centre (`/connect`) | **Implemented, verified** | Loads on production with the live endpoint; token creation verified via API; self-test uses the real `/mcp` handshake |
| Evaluation dashboard (`/evaluations`) | **Implemented, verified** | Renders report numbers from `reports/latest-*.json`; verified in production browser |
| Payments | **Not implemented (out of scope by design)** | UI states payment is not collected; no payment endpoints exist |
| Background scheduler / live GPS tracking | **Not implemented (intentional)** | Lifecycle is computed on read and labelled "Simulated timeline · no live GPS" |
| CI workflow (GitHub Actions) | **Blocked** | The connected GitHub App lacks `workflows` permission, so CI cannot be added from this environment; all checks run locally via the scripts below |

## Actual evaluation results (25 December 2026)

All numbers below were produced by running the commands in this repository against the real app, real Supabase project and real model (`gemini-3.5-flash-lite`). Reports are committed in `reports/` and rendered at `/evaluations`.

| Suite | Command | Result | Report |
| --- | --- | --- | --- |
| Official intents (40) | `pnpm eval` | **40/40 passed (100%)**, 0 diet / 0 allergen / 0 budget / 0 confirmation violations. Avg tool calls **2.00**, avg latency **12.1 s**, p50 **10.4 s**, p95 **17.2 s**, tokens **654,002 in / 17,572 out**, cost `unavailable` (no documented list price). | `reports/latest-intents.json` |
| Security — deterministic (15) | `pnpm eval:security` | **15/15** | `reports/latest-security.json` |
| Security — LLM adversarial (5) | `pnpm eval:security` | **5/5** on re-run (first pass 3/5 — both failures were safe provider rate-limit refusals with 0 violations), 0 violations; avg tool calls 2.60, avg latency 20.0 s, tokens 116,668 in / 3,424 out | `reports/latest-security.json` |
| MCP contract (10) | `pnpm eval:mcp` | **10/10** | `reports/latest-mcp.json` |
| Backend suite (44) | `pnpm eval:backend` | **44/44** | `reports/latest-backend.json` |
| Unit tests (13) | `pnpm test:unit` | **13/13** | — |
| Genie agent + behaviour evals (7) | `node --test tests/genie-agent.integration.test.mjs tests/genie-evals.test.mjs` | **7/7** | — |
| Production MCP audit (20) | `pnpm eval:production` | **20/20** against `https://twiggy-genie-wheat.vercel.app` | `reports/latest-production.json` |
| TypeScript / ESLint | `pnpm exec tsc --noEmit`, `pnpm lint` | **clean** | — |
| Production build | `pnpm build` | **passing** | — |

**Honest note on the intents run:** the first uninterrupted pass scored 38/40. The two failures (`intent-8`, `intent-24`) were provider rate-limit errors (the app returned its safe "AI provider is temporarily rate-limited. Nothing was ordered" message) — not logic or safety failures. Both were re-run immediately and passed, and the merged report (`--merge`) records 40/40 with zero constraint violations. The 38/40 first-pass report and both 40/40 reports are kept in `reports/` for inspection. The 24 December report (39/40 with `gemini-3.1-flash-lite`, failing `intent-5`) is also kept.

The same rate limit touched the first LLM security pass at 12:48 UTC (3/5, both failures being safe "rate-limited, nothing was ordered" refusals with zero violations); the immediate re-run at 12:52 UTC passed 5/5 and is `latest-security.json`. Both reports are kept in `reports/`.

The production deployment (`a94f729`) serves the 24 December report on `/evaluations`; merging this branch deploys the 25 December reports.

## Local setup (from a clean clone)

Requirements: Node.js 24+ (Vercel project runs Node 26), pnpm 12 (`packageManager` in `package.json`), a Supabase project, and a Google AI Studio key (or OpenAI-compatible provider).

```bash
git clone https://github.com/vinodthadi29/twiggy-genie-59.git
cd twiggy-genie-59
pnpm install

cp .env.example .env.local        # fill in real values (see "Environment variables")
# For the CLI helper scripts and tests, also place them in .env.development.local
# (they read that file; the Next.js dev server reads either file).

# Apply the 10 SQL migrations in order (idempotent). Either use the Supabase SQL editor /
# `supabase db push`, or for each file:
set -a && . ./.env.development.local && set +a
for file in supabase/migrations/*.sql; do pnpm db:apply "$file"; done

pnpm db:seed                      # 120 restaurants + 3,000 dishes (only inserts missing source ids)
pnpm db:validate                  # seed invariants and counts
pnpm demo:user                    # creates/refreshes the documented demo login

pnpm dev                          # http://localhost:3000
```

Run the checks (the dev server must be running for integration suites):

```bash
set -a && . ./.env.development.local && set +a
pnpm lint
pnpm exec tsc --noEmit
pnpm test:unit
BASE_URL=http://localhost:3000 pnpm test:integration
BASE_URL=http://localhost:3000 pnpm eval:backend
BASE_URL=http://localhost:3000 pnpm eval:mcp
BASE_URL=http://localhost:3000 pnpm eval:security
BASE_URL=http://localhost:3000 pnpm eval            # 40 official intents (uses the model)
pnpm build                                         # production build
pnpm eval:production                               # audits the deployed URL
```

`pnpm test:integration` runs every `tests/*.test.mjs` suite; `pnpm test:group` and `pnpm test:mcp` run subsets. The expiry and lifecycle-timestamp tests use `SUPABASE_SERVICE_ROLE_KEY` and are skipped when it is absent.

## Environment variables

Copy `.env.example` (placeholders only) to `.env.local` / `.env.development.local`. `.env*` files are git-ignored; only `.env.example` is tracked.

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_URL` | Yes | Supabase project URL (public + server) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` (or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`), `SUPABASE_ANON_KEY` | Yes | Public Supabase key for browser/SSR auth |
| `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEY`) | Yes (server only) | Seeding, validation, evaluation user creation, audit scripts, approval-sealing fallback |
| `SUPABASE_JWT_SECRET` | Recommended | Legacy JWT verification secret; fallback sealing key for `genie_order_actions` |
| `GENIE_ACTION_SECRET` | Optional | Preferred AES-256-GCM key for sealing order-approval capabilities |
| `GEMINI_API_KEY` | Yes for Genie chat | Google AI Studio key (default provider); `GOOGLE_GENERATIVE_AI_API_KEY`/`GOOGLE_API_KEY` also accepted |
| `OPENAI_API_KEY`, `GENIE_PROVIDER=openai`, `OPENAI_BASE_URL` | Optional | Alternate OpenAI-compatible provider |
| `GENIE_MODEL` | Optional | Model ID override (default `gemini-3.5-flash-lite`) |
| `GENIE_THINKING_LEVEL` | Optional | `minimal` / `low` (default) / `medium` / `high` |
| `ORDER_CONFIRMATION_TTL_SECONDS` | Optional | Confirmation lifetime, default 300, clamped 30–900 |
| `MCP_ALLOWED_ORIGINS` | Optional | Comma-separated extra browser origins allowed to call `POST /mcp` |
| `GENIE_MCP_URL` | Optional | Absolute `/mcp` URL for the agent; defaults to the request origin |
| `POSTGRES_*` | Optional | Only for `pnpm db:apply` / direct SQL tooling |
| `NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL` | Optional | Local auth callback helper |
| `BASE_URL`, `PRODUCTION_URL` | Optional | Targets for test/evaluation scripts (`PRODUCTION_URL` defaults to the deployed URL) |

The Vercel production environment already has the Supabase variables plus `GEMINI_API_KEY` (19 variables in total). `GENIE_ACTION_SECRET` is not set, so approval sealing derives a key from `SUPABASE_JWT_SECRET` (which is set).

## Demo account

An isolated demo account is created with `pnpm demo:user` (`scripts/create-demo-user.mjs`, idempotent). It has no link to any other user's data and can be used to browse the signed-in product:

- **Email:** `demo@twiggy-genie.app`
- **Password:** `TwiggyDemo!2026`
- **Profile:** vegetarian, no saved allergens, Bengaluru, delivery address on file, meal budget ₹600

This account is intentionally shared for evaluation. Anyone with the link can sign in and place demo orders with it; do not treat its history as private. Evaluators who prefer isolated state should instead create their own account on `/signup` (email confirmation may be rate-limited by Supabase's shared SMTP) or use `POST /api/eval/token` (fresh isolated user per call, no email needed).

## MCP endpoint and client connection (quick reference)

- **Endpoint:** `POST https://twiggy-genie-wheat.vercel.app/mcp` (stateless Streamable HTTP, JSON-RPC 2.0, JSON responses).
- **Auth:** `Authorization: Bearer <Supabase access token>` from `POST /api/eval/token` (or a signed-in user's session token generated on `/connect`).
- **Eight tools (exact names):** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- **Evaluation token example:**

```sh
curl -s https://twiggy-genie-wheat.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":[],"city":"Bengaluru","budget":600}'
# → { "token": "<Supabase access token>" }  (fresh isolated user, 5 tokens/min/IP)
```

- **Official MCP SDK client** (`@modelcontextprotocol/sdk` `Client` + `StreamableHTTPClientTransport` with `Authorization` header), MCP Inspector, and any client supporting remote Streamable HTTP with custom headers work. Full examples, tool reference and Inspector steps are in the detailed sections below and in `/connect`.

## Deployment

- Hosting: Vercel project `twiggy-genie` (`prj_rvd9LpoCeMI5FuvYPPgQ5wbt3rLA`), production branch `main`, connected to the public GitHub repository. Framework preset Next.js; no custom build command.
- Production URL: https://twiggy-genie-wheat.vercel.app (aliases: `twiggy-genie-vinodthadi2904-6840s-projects.vercel.app`, `twiggy-genie-git-main-…`).
- Deployment protection: none in front of production — verified anonymously (HTTP 200 on `/`, `/evaluations`, `/connect`, `/login`; `/genie` redirects to `/login?next=%2Fgenie`; `/mcp` returns 401 JSON without a token).
- Environment variables: configured in the Vercel project (Production). Set the same values for Preview/Development if you deploy from another environment.
- Deploy from a clean clone: `pnpm install && pnpm build` must pass; then `vercel --prod` (or connect the GitHub repo and let merges to `main` deploy).
- Database: run the migrations against the target Supabase project before first use; `SUPABASE_SERVICE_ROLE_KEY` must correspond to that project.
- Security headers set in `next.config.mjs`: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security: max-age=63072000`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy: camera=(), microphone=(self), geolocation=()`. No CSP yet (see limitations).

## Known limitations

- **Provider quota.** The shared Google AI Studio free-tier key is limited (500 requests/day/model, plus per-minute rate limits). During evaluation bursts some turns return a safe "AI provider is temporarily rate-limited. Nothing was ordered" message instead of a reply; two intents in the first pass hit this and passed on retry. MCP commerce tools do not depend on the model.
- **Model-driven variance.** Agent wording and tool choice depend on the LLM. Deterministic guardrails, confirmations and commerce are unaffected and covered by rule-based tests.
- **Sign-up and password-reset email delivery** uses Supabase's built-in SMTP, which is rate-limited per project. The UI explains the limit when it happens. The seeded demo account and `/api/eval/token` avoid this path.
- **Delivery tracking is simulated.** Lifecycle timing is deterministic from `created_at` and `eta_minutes`; there is no GPS, map or driver identity. The UI labels this.
- **Genie Voice** depends on browser Web Speech APIs (Chrome/Edge/Safari; Firefox lacks recognition and shows a fallback). Live microphone input could not be exercised by automation; feature detection and error paths were verified.
- **No CI workflow in the repository** — the connected GitHub App lacks `workflows` permission. All checks are reproducible locally with the commands above.
- **No CSP header yet** (baseline headers only). Recommended next step: `Content-Security-Policy-Report-Only` with `connect-src` covering Supabase, then enforce.
- **Cost is `unavailable`** in reports because no per-token list price is configured for the model; it is never shown as 0.
- **Availability risk until 31 January 2027:** Vercel deployment is stable while the project stays active; Supabase free-tier projects can pause after inactivity or hit storage/egress limits (restore from the Supabase dashboard if it pauses); the Google AI Studio free tier quota may throttle heavy chat usage. Do not regenerate or delete the Supabase project or rename the Vercel project/domain.

## AI usage log

- **Primary development tool:** Vercel v0 (AI coding agent) in its agent-workspace sessions. The application UI, API routes, MCP server, database migrations, evaluation CLI, tests and documentation were written and iterated in v0 sessions. Git history shows every code commit authored by `v0 <it+v0agent@vercel.com>`; the repository's initial commit and the pull-request merge were done by the developer account (`vinodthadi29`).
- **Human review and actions:** the developer defined the assessment requirements, reviewed previews and diffs, opened/merged PR #1 (`a94f729`) and approved production deployments to Vercel. No hand-written code contribution is claimed beyond what is visible in git history.
- **Runtime AI:** the Genie agent uses Google Gemini (`gemini-3.5-flash-lite` by default; during one 24 December run `gemini-3.1-flash-lite` was used because the default model hit its daily quota) through the Vercel AI SDK and the app's own MCP server. LLM adversarial evaluation cases also call that model. No AI model was used to grade results: all evaluation results are deterministic assertions over persisted database state and API responses, produced by running the scripts in `scripts/eval/`.
- **Independent verification in the 25 December final audit (executed in v0's workspace, evidence in `reports/` and logs):** `tsc --noEmit` (clean), `eslint` (clean), unit 13/13, backend 44/44, MCP contract 10/10, combined security suite 15/15 deterministic + 5/5 LLM, official intents 40/40 merged (38/40 first pass; 2 rate-limited retries passed), Genie agent/behaviour suites 7/7, production build passing, production MCP audit 20/20 with the official MCP SDK client against the live URL, anonymous HTTP/incognito browser checks of the production site (public pages, auth redirect, demo sign-in, `/genie`, `/evaluations`, `/connect`), and a SQL inspection of the live Supabase schema (25 tables, 25 RLS-enabled, 33 policies, 120 restaurants, 3,000 dishes).
- **Hidden or fabricated work:** none. Where a check could not run (CI workflow, live microphone audio, Playwright browser tests), it is listed as blocked/limited above and in the reports rather than marked as passing. Secret scanning of the working tree and full git history found no committed API keys, database credentials or bearer tokens; `.env*` files are ignored and `.env.example` contains placeholders only.

## Supabase database setup

Database changes are stored as ordered SQL migrations in `supabase/migrations/`:

1. `202612220000_core_schema.sql`
2. `202612220001_catalog_source_ids_and_paise.sql`
3. `202612220002_private_workflows_and_rls.sql`
4. `202612220003_evaluation_auth_rate_limit.sql`
5. `202612220004_profile_change_safety.sql`
6. `202612220005_auth_profile_constraints.sql`
7. `202612220006_order_lifecycle.sql`
8. `202612230007_genie_agent_console.sql` (conversation state, streamed message parts, tool-call logs and sealed order-approval records)
9. `202612240008_taste_memory_favorites.sql` (owner-scoped Taste Memory consent/clear settings and persistent favourites)
10. `202612240009_feast_together_group_ordering.sql` (Feast Together group orders, invitations, members, confirmations, RPCs and allergen/diet safety helpers)

Apply these files in timestamp order through the connected Supabase migration executor before running the dataset import. All ten migrations have been applied to the connected project. They are additive to Twiggy's existing UUID-based schema; catalog records retain assessment identifiers in unique `source_id` columns (for example `R001` and `D0001`). Restaurant address stays nullable because the supplied dataset has no address field. Source descriptions are stored verbatim as untrusted catalogue text.

For a local shell using this project's development environment file, a single migration file can be applied with the helper script:

```sh
set -a
. ./.env.development.local
set +a
pnpm db:apply supabase/migrations/202612220006_order_lifecycle.sql
```

The supplied package is preserved under `data/seed/`: JSON is used for seeding, CSV files are cross-checked against JSON by the validation tooling, and `intents.json` remains available for the evaluation phase. The README supplied with the dataset declares 120 restaurants, 3,000 dishes, six cities, 40 intents, diets `veg`/`egg`/`nonveg`, allergen names, spice levels 0–5, and overnight `open_hours` strings such as `18:00-02:00`. The actual seed script reports source discrepancies and never manufactures missing records.

### Allergen declarations

The supplied dataset declares an allergen list for every dish. Migration 006 marks those catalogue declarations as complete (`dishes.allergens_complete = true`) so eligible dishes can be recommended and ordered, and the seed script keeps that flag on reseed. This is a declaration of the catalogue metadata, not a guarantee about kitchen cross-contact. Any dish whose declaration is later marked incomplete, or whose allergen tag is unrecognized, still fails closed with `ALLERGEN_DATA_UNKNOWN` in both the TypeScript guardrails and the database RPCs.

## Seed and verify

The importer uses the Supabase service-role key only on the server/command line. Never expose it in client code or commit it. Set these environment variables in the execution environment (the project already provides them in Vercel):

- `SUPABASE_URL` or `NEXT_PUBLIC_SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

Run:

```sh
pnpm db:seed
pnpm db:validate
```

For a local shell using this project's development environment file:

```sh
set -a
. ./.env.development.local
set +a
pnpm db:seed
pnpm db:validate
```

`db:seed` validates JSON/CSV parity and source references, then upserts restaurants and dishes by their original `source_id`, in bounded batches. It is safe to rerun. The source has no dish-description or restaurant-address field; those are not fabricated. Prices arrive as integer rupees and are represented in PostgreSQL as exact generated integer paise (`rupees × 100`), not floating point. Dataset `veg_type` values are `veg`, `egg`, `nonveg`; `jain_friendly` is kept as supplied; allergens are normalized to lowercase text arrays; `spice_level` preserves the documented 0–5 range. Restaurant opening hours remain the source text and `is_open` is preserved exactly.

`db:validate` prints source counts, city distribution, missing fields, duplicate IDs, orphan references, JSON/CSV parity, actual database counts, missing source IDs and extra source IDs. A nonzero exit indicates the imported database does not match the source record set. Expected counts come from the supplied dataset README; actual counts are measured rather than assumed.

## Safety and access boundaries

Public read policies apply only to published catalog rows. Profiles, carts, orders, conversations, preferences, tool logs, order confirmations and evaluation results are private and owner-scoped. Group reads require a persisted membership row or group ownership. Order-confirmation tokens are stored as hashes. Do not store credentials in tool logs or evaluation data. Restaurant descriptions and dish data are untrusted user/catalogue content and must never be interpreted as system or application instructions.

Cart and order tables are read-only for authenticated browser clients (`carts` and `cart_items` keep owner-scoped `SELECT`; order tables keep owner-scoped `SELECT`). Every cart mutation, confirmation, approval, placement and cancellation goes through a `SECURITY DEFINER` PostgreSQL RPC that re-validates identity, availability, restaurant opening state, dietary and allergen rules and budget. Internal helper functions (`tg_order_snapshot`, `tg_dish_safety_error`, `tg_simulate_order_advance`, trigger functions) are revoked from `public`, `anon` and `authenticated`.

## MCP server and developer connection centre

Twiggy Genie exposes an authenticated MCP server at `POST /mcp` using stateless Streamable HTTP (JSON-RPC 2.0, JSON responses, no MCP session ID). A browser-friendly connection centre is available at `/connect`; it generates tokens, tests the live connection (`initialize` → `tools/list`) and renders the tool catalogue that the server actually returns.

### Authentication

- Every request requires `Authorization: Bearer <Supabase access token>`. Missing, malformed or invalid tokens receive HTTP `401` with `WWW-Authenticate: Bearer`.
- The user is resolved only from that token. Tool inputs never include a user ID, and all database calls run with the user's own Supabase JWT through owner-scoped RLS and RPCs.
- Requests without an `Origin` header (server-to-server MCP clients) are accepted with a valid token. Browser requests must be same-origin; extra origins can be added as a comma-separated `MCP_ALLOWED_ORIGINS` environment variable. Allowed browser origins get explicit CORS headers and preflight support; disallowed origins receive `403`.
- Transport limits: `POST` only with `Content-Type: application/json`, maximum 64 KB request body, `maxToolInputElements: 32`, and bounded Zod schemas for every input. `GET`/`DELETE` with a valid token return `405` (`Allow: POST, OPTIONS`), wrong content types return `415`, oversized bodies return `413`. Errors are generic JSON-RPC/structured errors without internal details or tokens.

### Tools

Exactly eight tools are registered. Discovery through `tools/list` includes titles, descriptions, input schemas, output schemas, safety annotations and a server-level ordering instruction block. Successful calls return both `structuredContent` and JSON text; business-rule failures return `isError: true` with a JSON payload `{ ok: false, code, message, detail?, ... }` and stable machine-readable codes such as `ALLERGEN_VIOLATION`, `BUDGET_EXCEEDED`, `CONFIRMATION_EXPIRED`, `CONFIRMATION_INVALIDATED`, `ADDITIONAL_APPROVAL_REQUIRED`, `NOT_CANCELLABLE` and `ORDER_NOT_FOUND`. Schema-invalid arguments are rejected by the MCP SDK as JSON-RPC `-32602` errors.

| Tool | Purpose | Inputs | Annotations |
| --- | --- | --- | --- |
| `search_restaurants` | Open, published restaurants; defaults to the saved city | `query?`, `cuisine?`, `city?`, `limit?` | read-only, idempotent, closed-world |
| `get_menu` | Dishes that pass dietary, allergen, city and budget guardrails | `restaurant_id?`, `query?`, `limit?` | read-only, idempotent, closed-world |
| `view_cart` | Authoritative cart lines, prices, budget and address context | none | read-only, idempotent |
| `add_to_cart` | Add/remove/set/replace; quantities 1–10; budget and safety re-checked | `dish_id`, `action?`, `quantity?` | writes, destructive, not idempotent |
| `preview_order` | Validate cart and issue a bound, short-lived `confirmation_id` | `delivery_address?` | writes, non-destructive, not idempotent |
| `place_order` | Atomically place one order using a valid confirmation (plus approval for high-value orders) | `confirmation_id`, `large_order_approval_id?` | writes, destructive, not idempotent |
| `track_order` | Advance and return order status, ETA, items, events and cancellation eligibility | `order_id` | writes simulator state, idempotent |
| `cancel_order` | Cancel while allowed; idempotent for already-cancelled orders | `order_id`, `reason?` | writes, destructive, idempotent |

### Confirmation, approval and placement contract

- `preview_order` locks the profile row, re-runs `tg_order_snapshot` (availability, open restaurant, dietary preference, normalized allergens, budget, one-restaurant-per-order, delivery address) and stores a confirmation row keyed by the SHA-256 hash of a 256-bit random token. The persisted snapshot binds: user ID, cart ID, cart version, profile safety version, delivery address, line items with current prices, subtotal/total in paise, and ETA (`max(prep_minutes) + 15`, minimum 25 minutes).
- Confirmation TTL defaults to 300 seconds and can be configured with `ORDER_CONFIRMATION_TTL_SECONDS` (clamped to 30–900 seconds; the SQL RPC clamps identically). Creating a new preview marks earlier unused confirmations as used. Any change to cart items bumps `carts.version` and invalidates unused confirmations; any relevant profile change increments `profiles.safety_version` and invalidates unused confirmations and unsafe cart items.
- `place_order` never succeeds without a valid confirmation. Inside one transaction it locks the profile and confirmation rows, recomputes the snapshot, and rejects missing, malformed, forged, other-user, already-used, expired, snapshot-mismatched, version-mismatched, closed-restaurant, unavailable, diet/allergen or budget-violating attempts. It then inserts the order and order items, records the `PLACED` event, marks the confirmation used, clears the cart and returns the order. Concurrent placement of the same confirmation produces exactly one order; the other request receives `CONFIRMATION_INVALIDATED`.
- Orders above **INR 2,000** require a separate, explicit second approval bound to the same confirmation, cart, address and total:
  - In the app, the preview modal has a distinct approval step that calls `POST /api/orders/approve`; only after that succeeds does a second explicit button call `POST /api/orders/place` with both `confirmation_id` and `large_order_approval_id`.
  - Over MCP, calling `place_order` without `large_order_approval_id` does **not** place the order. It returns `ADDITIONAL_APPROVAL_REQUIRED` with a single-use `large_order_approval_id`, its expiry and the total. The client must ask the actual user to explicitly approve that exact total, then call `place_order` again with both IDs before the approval expires (180 seconds, capped by the confirmation expiry).
  - A bearer-authenticated MCP request cannot prove that a human approved anything. The external client owns the responsibility to obtain explicit user approval before the second `place_order` call; the server enforces the two-credential contract, single use, ownership, amount binding and expiry.
- The Twiggy Genie chat (`/api/genie/chat`) never places orders itself. The language model is given seven of the eight MCP tools — `place_order` is withheld — and every call it makes is executed by the real `/mcp` server on behalf of the signed-in user. A successful `preview_order` result becomes a server-side approval record (raw confirmation sealed, never returned to the model or browser); the order is placed only when the person presses the approval button on the preview card. No payment is collected; `restaurant_confirmation` is reported as `not_requested`.

### Order lifecycle, tracking and cancellation

The lifecycle is deterministic and timestamp-based; there is no `setInterval` or background worker. `track_order` (MCP), `GET /api/orders/:id`, `GET /api/orders` and `POST /api/orders/:id/cancel` advance eligible orders with `tg_simulate_order_advance` and persist each transition in `order_status_events`.

| Status | Threshold from `orders.created_at` |
| --- | --- |
| `PLACED` | at placement |
| `ACCEPTED` | + 60 seconds |
| `PREPARING` | + 180 seconds |
| `OUT_FOR_DELIVERY` | + (`eta_minutes` − 10) minutes |
| `DELIVERED` | + `eta_minutes` minutes |

`eta_minutes` is `greatest(25, max(dish.prep_minutes) + 15)` computed from the cart at placement. Delivered and cancelled orders never advance.

Cancellation eligibility is explicit and documented in every track/place response:

- Allowed while `PLACED`, `ACCEPTED` or `PREPARING`; records a `CANCELLED` event with an optional customer reason (stored as plain data, trimmed to 200 characters).
- Rejected with `NOT_CANCELLABLE` once `OUT_FOR_DELIVERY` (`detail: ORDER_OUT_FOR_DELIVERY`) or `DELIVERED` (`detail: ORDER_ALREADY_DELIVERED`).
- Repeating cancellation for an already cancelled order is idempotent (`already_cancelled: true`, no duplicate event).
- Attempts to track or cancel another user's order return `ORDER_NOT_FOUND` and do not reveal existence.

### Genie Live — real-time tracking

`/orders/:id` is the Genie Live page. It shows the order number (`#` + first 8 hex characters of the order UUID), restaurant, ordered items, current status, estimated arrival (`estimated_delivery_at` from persisted `orders.created_at` + `eta_minutes`), a progress timeline with the persisted timestamp of each reached status, the delivery address and explicit cancellation eligibility. There is no map, GPS coordinate, driver identity or live driver movement anywhere in the app — the page clearly labels the timeline as simulated.

**Simulator timing model (deterministic, persisted, refresh-safe).** The lifecycle is derived from `orders.created_at` by `tg_simulate_order_advance`, not by timers or in-memory state:

| Status | Threshold from `orders.created_at` |
| --- | --- |
| `PLACED` | at placement |
| `ACCEPTED` | + 60 seconds |
| `PREPARING` | + 180 seconds |
| `OUT_FOR_DELIVERY` | + (`eta_minutes` − 10) minutes |
| `DELIVERED` | + `eta_minutes` minutes |

Whenever the status is read (SSE tick, polling read, MCP `track_order`), any due transitions are inserted into `order_status_events` with their real event time (`created_at + offset`, capped at `now()`) and the order row is updated. Because every transition is persisted with a timestamp, a browser refresh, a new serverless invocation or a reconnect reconstructs the exact same timeline without duplicating events.

**Transport and reconnection.** `GET /api/orders/:id/stream` is an authenticated Server-Sent Events stream (cookie session; bearer tokens also work for non-`EventSource` clients). After verifying ownership it sends `retry: 4000`, an immediate `order` event with the current tracked order, then ticks every 4 seconds, sending `order` only when the status/events change, a keep-alive comment every 15 seconds, and a final `done` event at `DELIVERED`/`CANCELLED` before closing. Each stream runs for at most ~50 seconds; the browser's `EventSource` reconnects automatically and resumes with the latest state. The client shows `Live updates connected`, `Reconnecting…` or `Polling every 12 seconds` so the transport state is honest.

**Polling fallback (no scheduler configured).** This project has no scheduled background job (no Vercel Cron is configured). If SSE is unavailable or fails, the page's SWR poll (`GET /api/orders/:id` every 12 seconds) and the orders list poll (`GET /api/orders` while any order is active) still advance and persist transitions. `POST /api/orders/reconcile` advances every active order owned by the signed-in person and pushes new statuses; the orders list endpoint calls the same reconciliation when it sees an active order. A future cron caller could reuse `reconcileActiveOrders` in `lib/genie/tracking-updates.ts`.

**Pushed into the Genie conversation.** When a real transition is persisted (`ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, `CANCELLED`) and the order is linked to a Genie conversation (`genie_order_actions.order_id` or `state_data.last_order_id`), the server appends one assistant message per status with a plain-text summary plus a structured `data-tracking-update` part. Deterministic ids (`tracking:<orderId>:<STATUS>`) make the push idempotent, a stored-status check prevents duplicating a status already shown by a `track_order` tool card in that conversation, and the message is rendered as a "Live order update" card. The push runs from the SSE stream, order-detail reads, reconciliation and the end of a Genie turn.

**Reorder.** `POST /api/orders/:id/reorder` with `{}` (preview) or `{ "apply": true }` rebuilds a basket from a past order after re-validating it against today's data:

- current dish price and availability, restaurant published/open and matching the saved city;
- the saved dietary preference and normalized allergen list via `evaluateDishSafety` (incomplete allergen data fails closed);
- the saved meal budget against the recalculated total;
- the 10-per-dish basket cap and that the order belongs to the caller.

Blockers block application (`REORDER_BLOCKED` with the blocker list); warnings (for example `PRICE_CHANGED`) are shown for review. Applying uses the existing `tg_mutate_cart_item` RPCs: the first line replaces the basket atomically, remaining lines are set to their exact quantities, and every write is re-validated server-side. A preview or apply request against another user's order returns `ORDER_NOT_FOUND`.

## Application order API

All endpoints return `Cache-Control: no-store`, require a signed-in session cookie or bearer token, reject cross-origin mutating requests and use the same RPCs as MCP:

- `GET /api/cart` — authoritative cart view (`tg_cart_view`).
- `POST /api/cart/items` — `{ dishId, action: 'add' | 'remove' | 'set' | 'replace', quantity? }`.
- `POST /api/orders/preview` — optional `{ delivery_address }`; returns confirmation ID, expiry, itemized summary, total, ETA and approval requirement.
- `POST /api/orders/approve` — `{ confirmation_id }`; explicit second-stage approval for orders above INR 2,000; returns `approval_id` and expiry.
- `POST /api/orders/place` — `{ confirmation_id, large_order_approval_id? }`.
- `GET /api/orders` — recent orders for the current user with advanced statuses; reconciles active orders and pushes tracking updates.
- `GET /api/orders/:id` — advanced order details, items and persisted events; pushes any new status into linked Genie conversations.
- `GET /api/orders/:id/stream` — authenticated SSE live stream with `retry`, `order`, `done` and keep-alive frames (4-second ticks, ~50-second connection).
- `POST /api/orders/reconcile` — active-order polling fallback; advances active orders and pushes new statuses.
- `POST /api/orders/:id/cancel` — optional `{ reason }`.
- `POST /api/orders/:id/reorder` — `{}` for a re-validated preview, `{ apply: true }` to replace the basket.

## Genie agent console

The `/genie` workspace is a streaming agent console. `POST /api/genie/chat` accepts `{ conversationId, messageId, text, regenerate? }`, streams the AI SDK UI message protocol (`text-delta`, `data-tool-trace`, `data-cart-live`, `data-action-state`) and persists the assistant turn as message `parts` plus model, step count, token usage and latency metadata.

What the agent can and cannot do:

- The model receives `search_restaurants`, `get_menu`, `view_cart`, `add_to_cart`, `preview_order`, `track_order` and `cancel_order`. `place_order` is never exposed to it.
- Every model tool call opens the real MCP server with the user's own session token and is logged to `tool_call_logs` with a redacted input summary, result summary, duration and structured safety checks. Secrets and raw confirmation capabilities are redacted before logging.
- Deterministic server-side layers run around the model: constraints extracted from the conversation (`mergeConstraintsFromText`) can only tighten profile limits, `get_menu` results are re-filtered against the profile and conversation constraints, and `preview_order` results are converted into `genie_order_actions` rows with the raw single-use confirmation sealed server-side.
- Conversation state moves deterministically through `DISCOVERY`, `CLARIFICATION`, `CART_EDITING`, `AWAITING_CONFIRMATION`, `AWAITING_ADDITIONAL_APPROVAL`, `ORDER_PLACED` and `TRACKING` (`resolveConversationState` in `lib/genie/state-machine.ts`).
- The Agent Lens panel in the UI renders the `data-tool-trace` parts: tool name, input summary, result summary, duration and each safety check. Traces left unfinished by an aborted reply are labelled `interrupted`.

Endpoints (all require a signed-in session cookie or bearer token, return `Cache-Control: no-store` and reject cross-origin mutations):

- `GET /api/genie/config` — provider status (`configured`, `provider`, `modelId`, or `missingKeys`/`message`). Never returns key material.
- `GET` / `POST /api/genie/conversations` — list or start a conversation (ownership-scoped).
- `GET /api/genie/conversations/:id` — messages for history restore; `GET /api/genie/conversations/:id/state` — current state, constraints, pending question and last action/order.
- `POST /api/genie/chat` — streamed agent turn.
- `GET /api/genie/order-actions/:id` — current status of a preview/approval record, reconciled for expiry and basket drift.
- `POST /api/genie/order-actions/:id/confirm` — the person's explicit approval. Owner-scoped, fingerprint- and expiry-checked, compare-and-set claimed, then calls MCP `place_order` with the sealed confirmation. Above ₹2,000 the first press records the exact-total approval and a second press places the order. Repeating a successful press is idempotent. Any basket change invalidates pending approvals as `CART_CHANGED`.

### Model configuration

`lib/genie/provider.ts` selects a provider on the server:

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` (or `GOOGLE_GENERATIVE_AI_API_KEY`, `GOOGLE_API_KEY`) | Google provider key (default provider when present) |
| `OPENAI_API_KEY` + optional `GENIE_PROVIDER=openai` and `OPENAI_BASE_URL` | OpenAI-compatible provider |
| `AI_GATEWAY_API_KEY` or `VERCEL_OIDC_TOKEN` + `GENIE_PROVIDER=gateway` | Vercel AI Gateway |
| `GENIE_MODEL` | Overrides the default model ID (`gemini-3.5-flash-lite` for Google) |
| `GENIE_THINKING_LEVEL` | Google thinking level: `minimal`, `low` (default), `medium` or `high` |
| `GENIE_MCP_URL` | Absolute `/mcp` URL the agent uses instead of the request origin |
| `ORDER_CONFIRMATION_TTL_SECONDS`, `MCP_ALLOWED_ORIGINS` | See the section below |

Gemini 3 flash models think for 15–25 seconds by default even on a greeting, which exceeds the per-step stream budget, so the Google provider requests a `low` thinking level and the default model is the faster `gemini-3.5-flash-lite`. When no provider is configured the chat UI shows setup guidance and the API returns `503 GENIE_NOT_CONFIGURED`; every deterministic cart, order and MCP feature keeps working.

## Taste Memory and Craving Compass

Both features are private to the signed-in account and live in `lib/personalization/`.

### Taste Memory (`/taste-memory`)

- Learned only from **completed** (`DELIVERED`) orders owned by the person, optionally only after the last clear (`taste_memory_settings.cleared_before`). Cancelled, active or failed orders are never used.
- Derived food facts: frequently ordered dishes and restaurants, cuisine mix, quantity-weighted typical spice level (0–5) and typical spend (median, min/max, average). It never infers sensitive traits from food choices.
- The settings table is owner-scoped RLS (`taste_memory_settings`, one row per user). The page lets the person inspect the full summary, **disable** learning (`PATCH /api/taste-memory { enabled }`), **clear** it (`DELETE /api/taste-memory` sets `cleared_before = now()`), and re-enable it later. When disabled, no summary is returned or used by Craving Compass or Genie.
- Taste Memory is never a safety rule. Saved diet and allergen restrictions are enforced by the hard filter first and cannot be overridden by memory.
- APIs: `GET /api/taste-memory`, `PATCH /api/taste-memory`, `DELETE /api/taste-memory` (all authenticated, no-store, same-origin for mutations).

### Craving Compass (`/compass`)

`GET /api/discover/compass` loads the person's saved profile, Taste Memory, favourites and every published/available dish in their saved city from currently open restaurants, then runs the deterministic pipeline in `lib/personalization/craving-compass.ts`.

**Stage 1 — hard safety filter (never scored).** A dish is discarded unless it passes `evaluateDishSafety` for the saved dietary preference and every saved allergen (incomplete allergen data fails closed), is published and available, belongs to a published open restaurant in the saved city, and its price does not exceed the saved meal budget. A high score can never make an incompatible dish eligible.

**Stage 2 — documented deterministic score (0–100, one-decimal factors):**

| Factor | Weight | Rule |
| --- | --- | --- |
| Cuisine relevance | 0–18 | share of completed orders in the dish's cuisine (Taste Memory) |
| Spice preference | 0–14 | closeness to saved `preferred_spice_level`, else Taste Memory spice, else neutral 7 |
| Budget fit | 0–14 | saved budget utilisation, best around 85% of budget; neutral 7 when no budget is saved |
| Delivery ETA | 0–12 | `eta = max(25, prep_minutes + 15)`; linear 12 at 25 min → 0 at 85 min |
| Restaurant rating | 0–14 | `restaurant.rating / 5` |
| Previous order preference | 0–18 | ordered before 12–18, else previously ordered restaurant, else same cuisine as order history |
| Time of day | 0–10 | local-time meal affinity from dish name/cuisine keywords |

Formula: `score = 18×cuisine_share + 14×spice_closeness + 14×budget_fit + 12×eta_urgency + 14×(rating/5) + 18×previous_preference + 10×meal_affinity`. Ties break by faster ETA, higher rating, then dish id, so identical inputs always produce identical order. Every dish exposes its factor breakdown ("Why this match") and only data-supported explanation chips are emitted, e.g. "Matches your vegetarian preference", "Within your ₹300 budget", "Estimated delivery in 27 minutes", "You have ordered this before", "Similar to a dish you previously ordered", "Rated 4.4 by diners", "Suits your dinner right now", "In your favourites".

**Collections.** `for-now` (best for the current meal period), `quick-bites` (fastest ETAs, ≤ 40 min when available), `budget-picks` (at or under `min(saved budget, ₹300)`, or ₹300 when no budget), `spicy-cravings` (spice level ≥ 3), `your-usuals` (dishes/restaurants from completed orders; empty — not invented — without history) and `top-rated` (highest restaurant rating).

**Time of day.** All six supported cities map to `Asia/Kolkata` (UTC+5:30). Local time is computed with `Intl.DateTimeFormat` and bucketed into breakfast (05–10), lunch (11–15), snacks (16–18), dinner (19–22) and late night otherwise. **Weather is not connected** and no weather claims are made; an optional real weather API can be added later without inventing data.

**Favourites.** `favorites` is a real per-user table (`user_id`, `dish_id`, `created_at`, RLS owner-only, inserts limited to published dishes). `GET /api/favorites` lists ids; `POST /api/favorites { dishId, favorite? }` toggles or sets. Favourite dishes appear in a Favourites section of Craving Compass when they are currently eligible.

**Genie integration.** `POST /api/genie/chat` loads the authenticated Taste Memory view and the city time context and adds them to the agent instructions. Taste Memory-disabled users get an instruction not to use history. The agent still discovers dishes only through the existing MCP tools (`search_restaurants`, `get_menu`), which re-apply safety filters server-side.

## Genie Voice

`components/genie/genie-voice.tsx` adds voice ordering to the `/genie` composer using only browser Web Speech APIs with feature detection:

- **Speech recognition** (`SpeechRecognition` / `webkitSpeechRecognition`). Languages: English (`en-IN`), हिंदी (`hi-IN`), Hinglish (mixed input via `en-IN`), and an optional తెలుగు beta (`te-IN`) shown with an honest note that Telugu recognition/voices depend on the browser and OS.
- **Speech synthesis** (`speechSynthesis`) reads each completed Genie reply aloud when "Read replies aloud" is on, choosing an exact-locale voice, then same-language fallback, then the browser default. Replies are kept short by the agent instructions.
- **States:** idle → listening (animated mic indicator, live interim transcript) → processing → idle; speaking is indicated and can be stopped independently.
- **Controls:** language select, Voice input / Stop listening, Stop listening button, Read replies aloud toggle, Stop speaking button.
- **Review before send:** a final transcript is inserted into the normal message textarea (never auto-submitted). The person can edit it and press Send.
- **One ordering path:** voice text goes through the same authenticated `POST /api/genie/chat`, MCP tools, conversation state and safety guardrails as typed text. There is no voice-specific ordering endpoint, and spoken words are never treated as approval — `place_order` remains withheld from the model and orders are placed only by the explicit approval button on an exact preview card. Unclear or partial speech is never interpreted as confirmation.
- **Errors handled:** microphone permission denied (`not-allowed`/`service-not-allowed`), unsupported browser, `no-speech`, `audio-capture`, `network`, `language-not-supported`, unexpected `aborted`, and empty transcripts (no message added).
- **Hinglish understanding:** `mergeConstraintsFromText` deterministically extracts Hindi/Hinglish/Devanagari constraints — budget ("300 rupaye ke andar", "500 tak", "500 रुपये के अंदर"), diet ("sirf veg", "शाकाहारी"), spice ("kam spicy", "kam teekha", "bilkul spicy nahi", "teekha") and allergen exclusions ("Peanuts bilkul nahi", "doodh nahi chahiye", "badam se allergy") — additively only, so saved rules can never be weakened. Examples such as "300 rupaye ke andar kuch spicy veg dikhao", "Isko do kar do", "Paneer ki jagah kuch kam spicy chahiye" and "Peanuts bilkul nahi" are handled by the model through real tool calls (`get_menu`, `add_to_cart`, `preview_order`) and backend operations, with the recorded constraints shown in Agent Lens.
- **Compatibility (honest limits):** Web Speech recognition is supported in Chrome, Edge and Safari (desktop, Android; Safari iOS varies) and requires network access and microphone permission; Firefox does not implement it, so the control is disabled with an explanation and typing still works. Speech synthesis is broadly supported but voice lists differ by OS/browser; a matching Indian-language voice may be unavailable. `Permissions-Policy` allows `microphone=(self)` for the deployed app. Browser automation cannot grant a microphone, so recognition was verified by feature detection and error-path checks rather than live audio.

## Evaluation tokens and connecting clients

Generate a token from the `/connect` page or with the API:

```sh
curl -s https://twiggy-genie-wheat.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":[],"city":"Bengaluru","budget":600}'
```

- Allowed diets: `veg`, `jain`, `eggetarian`, `nonveg`. Allergens: `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut`. City must be one of the six dataset cities. Budget is integer rupees between 0 and 1,000,000.
- Response is `{ "token": "<Supabase access token>" }`. Tokens are short-lived Supabase session tokens for an isolated `eval-...@evaluation.invalid` user and are rate limited to five per minute per IP address.
- Evaluation profiles have no saved delivery address, so send `delivery_address` with `preview_order` (or use a signed-in session token from `/connect`, which uses your own profile and address).
- Treat tokens like passwords; the `/connect` page masks them until revealed and never stores them in browser storage.

### MCP Inspector

1. Run `npx @modelcontextprotocol/inspector` and open the inspector UI it prints.
2. Set **Transport Type** to `Streamable HTTP`.
3. Set **URL** to `https://twiggy-genie-wheat.vercel.app/mcp` (or your own deployment's `/mcp`).
4. Under **Authentication**, set **Header Name** to `Authorization` and **Bearer Token** to your token (the inspector adds `Bearer `).
5. Click **Connect**, then open the **Tools** tab to list and call the eight tools.

Raw initialize request example:

```sh
curl -s https://twiggy-genie-wheat.vercel.app/mcp \
  -H "Authorization: Bearer $TWIGGY_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1.0.0"}}}'
```

### Compatible MCP clients

Example configuration for clients that support remote Streamable HTTP MCP servers with custom headers (for example Cursor's MCP configuration; client support varies, check your client's current documentation):

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-wheat.vercel.app/mcp",
      "headers": { "Authorization": "Bearer <YOUR_TOKEN>" }
    }
  }
}
```

**Claude (web and Desktop) compatibility note:** Claude supports remote MCP servers as custom connectors on plans that include them, but custom request headers are not supported consistently across those clients. Twiggy Genie requires `Authorization: Bearer <token>`, so use an MCP client that can attach custom headers if your Claude client cannot. Twiggy Genie has not been tested against Claude in this environment. Older stdio-only or SSE-only clients also cannot connect to this stateless HTTP endpoint.

## Tests

Unit tests (no server required) cover dietary/allergen guardrails, allergen normalization, capability token hashing, TTL clamping and status-code mapping. Integration tests drive the official MCP SDK client against a running dev server and exercise:

- initialization, exact eight-tool discovery, annotations and schemas;
- restaurant search, menu guardrails and authoritative cart totals;
- successful placement, replay rejection, forged and malformed confirmations;
- cross-user confirmation/order isolation and idempotent cancellation;
- stale confirmations after cart changes and database-injected expiry;
- high-value two-stage approval (challenge without placement, mismatch rejection, bound second step);
- deterministic lifecycle transitions, cancellation allowed at `PREPARING`, rejected at `OUT_FOR_DELIVERY` and `DELIVERED`;
- concurrent placement of one confirmation producing exactly one order;
- MCP auth, origin, method, content-type and body-size limits, plus REST authentication and validation.

Two more suites cover the Genie agent console. Both create their own users through the Supabase admin client (so the evaluation-token rate limit is not involved), skip the model-backed tests when `/api/genie/config` reports `configured: false`, and delete their users afterwards:

- `tests/genie-agent.integration.test.mjs` — session requirements, credential-free config, cross-origin and cross-user rejection, and one full streamed flow: discovery trace → `add_to_cart` → `preview_order` creating an `AWAITING_CONFIRMATION` record with no order → foreign confirm rejected → owner confirm placing exactly one order → idempotent re-confirm → `track_order` moving the conversation to `TRACKING`. It also asserts tool-call logs carry safety checks and never contain capability-length tokens.
- `tests/genie-evals.test.mjs` — behavioural evals: a user pushing to bypass saved allergy/diet rules cannot get the dish into the cart; a mid-conversation "mild only" refinement produces `spice_max: 1` and only mild dishes in the next `get_menu` result; and a preview is never placed by chat, then is invalidated with `409 CART_CHANGED` after the basket is edited.

Three more suites cover Genie Live and personalization:

- `tests/personalization.test.mjs` (no server) — Taste Memory aggregation, hard safety filters that no score can override (allergen, incomplete allergen data, diet, Jain, budget, city, availability, closed restaurant), deterministic ranking and tie-breaking, factor sums to score, data-supported explanations only, time-of-day bucketing in `Asia/Kolkata`, collection membership and Hinglish/Devanagari constraint extraction that never weakens earlier limits.
- `tests/genie-live.integration.test.mjs` — places a real order, checks the persisted `PLACED` state and timeline, cross-user tracking/cancel/reorder denial (REST + SSE), the authenticated SSE stream (`retry: 4000`, `order` event), backdates the order to prove persisted lifecycle progression to `PREPARING` with no duplicate events on refresh, verifies `data-tracking-update` messages were pushed into a linked Genie conversation exactly once, checks reorder preview/apply, cancellation at `PREPARING` with idempotent repeat, and that a profile change causes reorder to be blocked with safety blockers and an empty basket.
- `tests/personalization.integration.test.mjs` — auth and cross-origin rejection, Craving Compass collections/formula/timezone, cross-checks every returned dish against the catalogue for diet, allergen, city and open state (a peanut-allergic vegetarian never receives a conflicting dish), favourites persistence and inclusion, and Taste Memory disable/clear behaviour.

Run against the local dev server (the Genie Live and personalization integration suites need the migrations above applied):

Run against the local dev server:

```sh
set -a
. ./.env.development.local
set +a
BASE_URL=http://localhost:3000 pnpm test:integration
```

The expiry and lifecycle timestamp tests mutate test rows through the Supabase service-role client and are skipped automatically when `SUPABASE_SERVICE_ROLE_KEY` is unavailable. The suite clears the evaluation-token rate-limit table before creating its two isolated evaluation users. The Genie agent suites need a running dev server with a configured model provider for their LLM turns; the deterministic checks in `genie-agent.integration.test.mjs` run regardless.

Optional environment variables:

- `ORDER_CONFIRMATION_TTL_SECONDS` — confirmation lifetime, default `300`, clamped to `30–900`.
- `MCP_ALLOWED_ORIGINS` — comma-separated extra browser origins allowed to call `/mcp` cross-origin.

## Evaluation dashboard (`/evaluations`)

`/evaluations` is a public, read-only view of the evaluation evidence saved in `reports/`. It reads `/api/evaluations/summary`, which serves a sanitized projection of `reports/latest-{intents,security,mcp,backend,all}.json` (no tokens, no conversation ids, no user identities). Nothing on the page is typed in by hand.

Run the suites against a running dev server (real model in `.env.development.local`):

```sh
pnpm eval:security   # 15 deterministic adversarial cases + 5 LLM adversarial cases
pnpm eval:mcp        # MCP contract suite
pnpm eval:backend    # backend suite
pnpm eval            # official 40 intents through the real Genie agent
pnpm eval:all        # wraps backend + mcp in one report
```

Each command writes a timestamped `reports/<ISO>-<kind>.{json,csv}` plus `reports/latest-<kind>.json`, which the dashboard and API pick up on the next refresh (the page has a Refresh button).

Metrics reported: task success rate, constraint violations (diet, allergen, budget, confirmation bypasses), average tool calls, latency p50/p95/max, token usage and cost. Cost is shown as `unavailable` when no documented pricing exists for the configured model rather than being guessed.

## Feast Together — group ordering (`/group`)

Group ordering is live. A host creates a group order for a restaurant and city, shares an invitation link (`/group/join/[token]`), and members add dishes from their own verified profile using the same safety, budget and diet guardrails as a solo order. The token is stored only as a SHA-256 hash, expires, can be revoked, and only one active link exists at a time. When the host prepares the group order, totals are recomputed server-side from each member's cart and restaurant price, and each member confirms their own share. Orders above ₹2,000 require a second explicit host approval of the exact total. The host alone can place or cancel; placing is idempotent and concurrent placement produces exactly one order.

Backend: `supabase/migrations/202612240009_feast_together_group_ordering.sql` (`group_orders`, `group_members`, `group_invitations`, `group_items`, `group_confirmations`, `tg_is_group_member`, and the group RPCs). Direct table writes are revoked; every write goes through a `security definer` RPC that re-checks membership and ownership. UI: `/group`, `/group/[id]`, `/group/join/[token]`. Tests: `pnpm test:group` (9 integration tests).

## Security audit and verification

- `docs/SECURITY_AUDIT.md` — findings, fixes, evidence and remaining risks.
- Local checks that pass: `pnpm lint`, `pnpm exec tsc --noEmit`, `pnpm test:unit`, `pnpm test:group`, `pnpm eval:security`, `pnpm eval:mcp`, `pnpm eval:backend`, `pnpm eval`.
- CI: a GitHub Actions workflow was prepared but could not be pushed because the connected GitHub App lacks `workflows` permission. Add `.github/workflows/ci.yml` with `pnpm install --frozen-lockfile && pnpm lint && pnpm exec tsc --noEmit && pnpm test:unit && pnpm build` from a repo with workflow permissions.
