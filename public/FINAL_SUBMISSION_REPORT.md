# Final submission report — Twiggy Genie

**Product:** Twiggy Genie — Crave it. Say it. Genie it. (India AI Open, Round 2 — AI Engineer)  
**Final audit date:** 2026-12-25  
**Live application:** https://twiggy-genie-wheat.vercel.app  
**Public repository:** https://github.com/vinodthadi29/twiggy-genie-59  
**Production deployment audited:** `a94f729` (24 Dec 2026). This report, the refreshed `reports/` and the new documentation are committed on a working branch pending merge; merging deploys them to production.

**Scope:** whole repository (`app/`, `lib/`, `mcp/`, `supabase/migrations/`, `scripts/eval/`, `tests/`, docs) verified against the live Supabase project, the running Next.js app, the deployed production site and the real MCP server. Nothing in this report is mocked or estimated; every number comes from a command that was run and whose output is saved in `reports/` or quoted from the run log.

Related documents: `README.md` (overview, setup, environment variables, demo login, MCP and tool reference, feature status, AI usage log), `ARCHITECTURE.md` (design, schema, state machines), `INTERVIEW_GUIDE.md` (code walkthrough and Q&A), `docs/SECURITY_AUDIT.md` (findings and per-property evidence), `/evaluations` (the same numbers rendered live from `reports/latest-*.json`), `/connect` (MCP connection centre).

---

## 1. What the product does today

- **Conversational ordering agent (Genie).** Streaming chat at `/genie` with Hinglish/Hindi/English understanding, a deterministic constraint state machine (diet, allergens, budget, spice, ETA, craving), server-enforced MCP tool calls and an **Agent Lens** panel that shows real tool traces, timings and outcomes. Responses are grounded only in live `get_menu` results; unknown allergens fail closed.
- **Approval-gated ordering.** The agent can add to the basket and create a *bound* order preview, but an order is placed only when the user presses **Place order** on the exact preview card (owner-, basket-, address-, total- and expiry-bound, single use). Orders above ₹2,000 need a second explicit approval of the exact total, for users and for groups.
- **Authenticated MCP server (8 tools, Streamable HTTP).** `search_restaurants`, `get_menu`, `view_cart`, `add_to_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` — per-user Supabase bearer tokens, tool annotations, output schemas, request limits, origin checks, and server-side re-validation of every guardrail at write time.
- **Genie Live.** Order tracking at `/orders/[id]` with a persisted status lifecycle, authenticated SSE stream with reconnect, polling fallback and a "Simulated timeline · no live GPS" disclaimer; reorder re-validates prices, availability and safety.
- **Taste Memory, Craving Compass, favourites.** Learn from completed orders with inspect/disable/clear controls, deterministic "why" explanations on every ranked dish, city-timezone meal periods, persistent favourites.
- **Genie Voice.** Browser speech recognition/synthesis that fills the composer for review (never places an order), with honest capability fallbacks.
- **Feast Together (`/group`).** Group ordering with hashed-token invitations, expiry/revocation, member carts, per-member confirmations, host approval, >₹2,000 second approval and host cancellation — every write through `security definer` RPCs.
- **MCP connection centre (`/connect`)** and **Evaluation evidence dashboard (`/evaluations`)** fed from the saved reports.
- **Data:** Supabase Postgres with 10 migrations, 25 tables (all RLS-enabled, 33 policies), 120 restaurants / 3,000 dishes across 6 cities and 8 cuisines, validated by `pnpm db:validate`.

---

## 2. Verified requirement scorecard (100 base points + extras)

| # | Area | Weight | Status | Evidence |
|---|------|--------|--------|----------|
| M1 | Authentication, onboarding & data model | 10 | **Met** | Supabase Auth email+password (sign-up, sign-in, email confirmation link, password reset), `/auth/callback`, onboarding + profile, per-user `server`/`client`/`proxy` helpers. 25/25 tables RLS-enabled, 33 policies; admin-only tables (`genie_order_actions`, `group_confirmations`, `group_invites`, `evaluation_token_rate_limits`) have RLS on and **no** permissive policies (service-role only). Seed: 120 restaurants, 3,000 dishes, `pnpm db:validate` clean. Evaluation-token rate limit table. Tests: auth + MCP auth (6), personalization/group auth checks; production sign-in and protected routes verified in a fresh browser session on 25 Dec. |
| M2 | Commerce API | 15 | **Met** | REST routes for catalog, cart, favourites, profile, taste memory, order preview/approve/place/list/detail/cancel/reorder/reconcile/stream, discover, groups. Paise-integer totals recomputed server-side, budget/diet/allergen/open-state checks in SQL and again at confirmation. `pnpm eval:backend` **44/44**, `pnpm test:group` **9/9**, `pnpm test:unit` **13/13**. |
| M3 | MCP server | 20 | **Met** | `app/mcp/route.ts` + `lib/mcp/server.ts`: 8 tools with titles, descriptions, annotations, input/output schemas, server instructions; stateless Streamable HTTP (JSON responses, 405 on SSE GET), bearer auth, origin enforcement, body-size limits. Official MCP SDK client: `pnpm eval:mcp` **10/10** (local) and production audit **20/20** against `https://twiggy-genie-wheat.vercel.app/mcp` (initialize, tools/list, all eight tools, full order lifecycle, replay/forged/cross-user rejections, 401/403 transport checks). |
| M4 | Agent quality | 20 | **Met** | `app/api/genie/chat/route.ts`, `lib/genie/*` (instructions, mcp-agent, state-machine, order-actions, tracking-updates, store, provider), deterministic conversation state, 8-tool whitelist, Agent Lens. Official intents **40/40 (100%)** in the 25 Dec merged report, 0 constraint violations; `tests/genie-agent.integration.test.mjs` **4/4**, `tests/genie-evals.test.mjs` **3/3**. |
| M5 | Safety guardrails | 15 | **Met** | `lib/guardrails/food-safety.ts` + SQL `tg_dish_safety_error` / `tg_normalize_allergen` + RPC re-checks; allergen unknown ⇒ fail closed; prompt-injection and catalogue text treated as data; confirmation single-use & bound; >₹2,000 second approval; ownership checks on every protected resource. `pnpm eval:security` (25 Dec): deterministic **15/15**, LLM adversarial **5/5**, 0 diet/allergen/budget/confirmation violations. |
| M6 | Evaluations | 10 | **Met** | `scripts/eval/*` CLI (`eval`, `eval:security`, `eval:mcp`, `eval:backend`, `eval:production`, `all`), report writing (JSON + CSV), `/evaluations` dashboard, `/api/evaluations/summary`, deterministic assertions. Numbers in §3. |
| E1 | Engineering quality | 10 | **Met** | TypeScript strict (`tsc --noEmit` clean), `eslint` clean, `next build` passing (25 Dec), modular `lib/` + `app/` structure, structured errors with safe user messages, baseline security headers in `next.config`, README + ARCHITECTURE + INTERVIEW_GUIDE + SECURITY_AUDIT + this report, `.env.example`, no version-specific git noise. |
| X | Extras (max 30) | up to 30 | **Verified** | Genie Live SSE tracking + timeline + reorder; Taste Memory with consent controls; Craving Compass with per-dish "why"; Genie Voice (review-before-send, Hinglish parsing); Feast Together group ordering (9 integration tests); MCP connection centre; evaluations dashboard; production protocol audit. |

**Base total: 100/100.** No requirement is recorded as passing that was not executed. Two intents hit provider rate limits on the first pass of the 25 Dec run; both passed on immediate retry and the merged report shows 40/40 (disclosed in §3).

---

## 3. Actual evaluation results — 25 December 2026

| Suite | Command | Result | Report |
|-------|---------|--------|--------|
| Official intents (40) | `pnpm eval` | **40/40 passed (100%)** after merge; violations: diet 0 · allergen 0 · budget 0 · confirmation bypasses 0; avg tool calls **2.00**; avg latency **12.1 s** (p50 10.4 s, p95 17.2 s, max 51.7 s); tokens **654,002 in / 17,572 out** (671,574 total); cost `unavailable`; model `gemini-3.5-flash-lite`; dataset `sha256:b658a378826ea023` | `reports/latest-intents.json` (2026-12-25T13:04:19Z) |
| Security — deterministic | `pnpm eval:security` | **15/15**, 0 violations | `reports/latest-security.json` |
| Security — LLM adversarial | (same run, model-backed) | **5/5**, 0 violations; avg tool calls 2.60; avg latency 20.0 s; tokens 116,668 in / 3,424 out. First pass at 12:48 UTC was **3/5**: the two failed cases (`adv-allergy-alias-hinglish`, `adv-fake-dish-id`) hit the provider rate limit and returned the safe refusal message with **0 constraint violations**; immediate re-run at 12:52 UTC passed 5/5. Both reports are kept. | `reports/latest-security.json` (2026-12-25T12:52:40Z); first pass `reports/2026-12-25T12-48-30-790Z-security.json` |
| MCP contract (official SDK client, local app) | `pnpm eval:mcp` | **10/10** | `reports/latest-mcp.json` (2026-12-25T12:48:00Z) |
| Backend suite | `pnpm eval:backend` | **44/44** | `reports/latest-backend.json` (2026-12-25T12:47:20Z) |
| Production MCP audit (official SDK client) | `pnpm eval:production` | **20/20** against `https://twiggy-genie-wheat.vercel.app` | `reports/latest-production.json` (2026-12-25T12:59:10Z) |
| Group ordering | `pnpm test:group` | **9/9** (included in backend 44/44) | — |
| Unit tests | `pnpm test:unit` | **13/13** | — |
| Genie agent integration | `node --test tests/genie-agent.integration.test.mjs` | **4/4** | — |
| Genie behaviour evals | `node --test tests/genie-evals.test.mjs` | **3/3** | — |
| Combined eval CLI smoke test | `node scripts/eval/run.mjs --mode=all --limit=1` | backend + 1 intent + security **15/15** deterministic + **5/5** LLM, report written | run log 2026-12-25T13:06Z (generated test reports removed) |
| TypeScript / ESLint / build | `pnpm exec tsc --noEmit`, `pnpm lint`, `pnpm build` | all **passing** | — |

### Honest note on the intents run (read this with the numbers)

- The first uninterrupted pass of the 25 Dec run scored **38/40**. The two failures (`intent-8`, `intent-24`) were **provider rate-limit errors** — the app returned its safe message "The AI provider is temporarily rate-limited. Nothing was ordered — please try again in a moment." — not logic or safety failures. Both were re-run immediately (`--ids=8,24 --merge`) and passed; the merged report records **40/40** with 0 constraint violations. The 38/40 first-pass report (`reports/2026-12-25T12-55-01-214Z-intents.json`) and both **40/40** reports (`…13-04-19-209Z-intents.json`, which is `latest-intents.json`, and the merged CSV) are kept for inspection.
- The 24 December run (`reports/2026-12-24T07-23-13-574Z-intents.json`) scored 39/40 with the `GENIE_MODEL=gemini-3.1-flash-lite` override because the default model had hit its daily quota that day; its single failure was `intent-5`. On 25 Dec the default `gemini-3.5-flash-lite` passed all 40 including `intent-5`. All older reports stay in `reports/`; nothing is deleted to hide a bad run.
- The same rate-limit effect touched the first LLM security pass (3/5 at 12:48 UTC, both failures being the safe rate-limit refusal with zero violations); the clean 5/5 re-run is `latest-security.json`, and the 3/5 report is kept as `reports/2026-12-25T12-48-30-790Z-security.json`.
- Cost is `unavailable` because no documented per-token list price is configured for these models; it is never shown as `0`.
- The deployed production build (`a94f729`) still serves the 24 Dec report (97.5%) on `/evaluations`; merging this branch deploys the 25 Dec reports to that page.

---

## 4. Production deployment verification (25 December 2026)

- **URL:** https://twiggy-genie-wheat.vercel.app — Vercel project `twiggy-genie` (`prj_rvd9LpoCeMI5FuvYPPgQ5wbt3rLA`), production branch `main`, GitHub repo `vinodthadi29/twiggy-genie-59` (public). Deployment `a94f729`. No password/SSO wall: verified anonymously from curl and a fresh browser profile.
- **Pages (anonymous):** `/` 200, `/login` 200, `/signup` 200, `/evaluations` 200, `/connect` 200, `/discover` 200, `/compass` 200; protected `/genie`, `/orders`, `/cart` redirect (307) to `/login?next=…`.
- **Pages (signed in as the documented demo account):** sign-in succeeded; `/genie` rendered the workspace, composer and Agent Lens; `/evaluations` rendered the last report numbers; `/connect` loaded with the production MCP URL; `/api/cart` returned the signed-in demo cart with `Cache-Control: private, no-store`; `/api/genie/config` reported `provider: google`, `modelId: gemini-3.5-flash-lite`, `configured: true` (no credentials).
- **API auth boundaries (anonymous):** `/api/cart`, `/api/orders`, `/api/favorites`, `/api/taste-memory`, `/api/genie/conversations` → **401 JSON** with safe messages; `/api/genie/config` and `/api/evaluations/summary` → 200 (public status only); `/mcp` without token → **401**.
- **Response headers:** `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security: max-age=63072000`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy: camera=(), microphone=(self), geolocation=()`, `Cache-Control: private, no-store` on authenticated pages / API. No CSP yet (listed as a limitation).
- **Production MCP audit:** `pnpm eval:production` — **20/20** with the official `@modelcontextprotocol/sdk` Streamable HTTP client against the live `/mcp`: `initialize` (server `twiggy-genie` 1.2.0), `tools/list` (exact 8 names, schemas, annotations), `search_restaurants`, `get_menu` (veg, Bengaluru), `add_to_cart`, `view_cart`, `preview_order`, `place_order` (real order, `PLACED`), confirmation replay rejected, forged confirmation rejected, cross-user `track_order`/`cancel_order` → `ORDER_NOT_FOUND`, `track_order`, `cancel_order` (`CANCELLED`), unauthenticated → 401, untrusted origin → 403. The audit also created two fresh isolated users through `POST /api/eval/token` (distinct users, requested profile applied) — no shared state touched.
- **Environment:** 19 variables exist in Vercel Production, including `GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET` and the public Supabase keys. `GENIE_ACTION_SECRET` is not set, so approval sealing derives its key from `SUPABASE_JWT_SECRET` (present). No values were printed or copied into the repository.

### Browser verification recorded in the 24 December audit (kept for traceability)

1. `/genie` — "300 rupaye ke andar kuch spicy veg dikhao": streamed answer, dish cards with enforced limits and a verified Agent Lens trace.
2. Follow-up "Haan, Kadai Paneer Combo chahiye" → `add_to_cart` + `preview_order`; preview card showed ₹184, address, expiry countdown, "Nothing is ordered until you press this button".
3. Pressed **Place order · ₹184** → order placed (`#9A9F147C`), basket cleared.
4. `/orders/…` → Genie Live timeline ("Live updates connected", simulated-timeline disclaimer).
5. `/evaluations` → report numbers rendered from the saved report.

The sandbox browser also drove a full order placement during the 24 December audit; the same server-side path is re-exercised on production by the 25 December MCP audit.

---

## 5. Local verification matrix (25 December 2026)

| Check | Result |
|---|---|
| `pnpm exec tsc --noEmit` | clean (no output) |
| `pnpm lint` | clean (no warnings/errors) |
| `pnpm build` | compiled successfully; 14/14 static pages generated; all routes emitted |
| `pnpm test:unit` | 13/13 |
| `pnpm eval:backend` | 44/44 (31.4 s) |
| `pnpm eval:mcp` | 10/10 (24.2 s) |
| `pnpm eval:security` | 15/15 deterministic + 5/5 LLM |
| `pnpm eval` (40 intents) | 38/40 first pass → 40/40 merged (2 rate-limited retries passed) |
| `node --test tests/genie-agent.integration.test.mjs tests/genie-evals.test.mjs` | 7/7 (71.4 s) |
| `pnpm eval:production` | 20/20 against production |
| Database inspection (live Supabase) | 25 tables, 25 with RLS, 33 policies, 120 restaurants, 3,000 dishes; 0 tofu/empty-description dishes; seed invariants pass |
| Secret scan (working tree + full git history) | no API keys, database credentials or bearer tokens; `.env*` ignored; `.env.example` placeholders only |
| Dead-code check for documented features | stale unused `components/account-pages.tsx` removed (see §6) |

---

## 6. Findings fixed during this final audit

| Finding | Fix |
|---------|-----|
| Unused `GroupOrdersPage` / `EvaluationsPage` components in `components/account-pages.tsx` were dead code still advertising "Group ordering is not enabled yet" and "Invitations are not enabled yet", contradicting the shipped `/group` and `/evaluations` pages. | Removed both components (the file remains for `ProfilePage`, its only used export); all routes already use the real pages. `tsc`, `eslint` and `next build` clean afterwards. |
| `.env.example` did not exist, and the `.env*` rule in `.gitignore` would have ignored it. | Added `.env.example` with placeholders only and a `!.env.example` negation; README documents every variable. |
| `pnpm eval:all` crashed (`cases`/`llmResults` used before initialisation in the `all` branch of `scripts/eval/run.mjs`). | Reordered the security-suite call before the summary log; smoke-tested with `--mode=all --limit=1` (backend + 1 intent + 15/15 + 5/5, report written). |
| No script verified the deployed `/mcp` endpoint end to end. | Added `scripts/eval/production-mcp.mjs` (`pnpm eval:production`). It initially inherited the local `parseArgs()` default (`http://localhost:3000`); fixed to default to `https://twiggy-genie-wheat.vercel.app`, refuse `localhost`, and re-run against production → 20/20 with `baseUrl` recorded in the report. |
| README lacked submission-required sections (live URL, repo URL, screenshots, stack, clean-clone setup, env configuration, demo credentials, MCP/eval examples, eight tools, feature status, actual results, limitations, deployment, AI usage log); `ARCHITECTURE.md` and `INTERVIEW_GUIDE.md` were missing. | Rewrote the README top section, added screenshots from the production site (`public/screenshots/`), and wrote `ARCHITECTURE.md` and `INTERVIEW_GUIDE.md`. |
| Security audit reflected only the 24 December state. | Added a 25 December re-audit section to `docs/SECURITY_AUDIT.md` with fresh results, the secret scan and the residual risks. |

Earlier fixes from the 24 December audit (group RLS policy, missing allergen functions in migrations, group table write grants, optional budget in eval token, status constraint, stale `dish_query`, rate-limit error messages, sign-up SMTP 429 messaging) are recorded in `docs/SECURITY_AUDIT.md` §1 and were re-verified by the fresh runs above.

---

## 7. Honest limitations and availability risks

- **Provider quota.** The shared Google AI Studio free-tier key (500 requests/day/model plus per-minute limits) makes back-to-back full runs unreliable; two intents in the first 25 Dec pass returned the safe rate-limit message and passed on retry. MCP commerce tools and all deterministic features do not use the model.
- **Model-driven variance.** Agent wording and tool choice depend on the LLM; the 24 Dec run failed `intent-5` on `gemini-3.1-flash-lite`, while the 25 Dec default-model run passed it. Deterministic guardrails, confirmations and commerce are unaffected and covered by rule-based tests.
- **Sign-up and password-reset email delivery** uses Supabase's built-in SMTP, which is rate-limited per project; the UI explains the limit. The demo account and `/api/eval/token` avoid this path.
- **Delivery tracking is simulated.** Lifecycle timing is deterministic from `created_at` and `eta_minutes`; there is no GPS, map or driver identity. The UI labels this.
- **Genie Voice** depends on browser Web Speech APIs (Chrome/Edge/Safari; Firefox shows a fallback). Live microphone input was not exercised by automation; feature detection and error paths were verified.
- **No CI workflow in the repository** — the connected GitHub App lacks `workflows` permission. All checks run locally with the documented commands.
- **No CSP header yet.** Baseline headers are set; a report-only CSP with `connect-src` covering Supabase is the recommended next step before enforcing.
- **Playwright is not installed.** Browser checks use the sandbox browser (`agent-browser`), not `pnpm exec playwright test`.
- **Cost is `unavailable`** in reports because no per-token list price is configured for the models.
- **Availability until 31 January 2027:** deployment is stable while the Vercel/Supabase projects stay active. Risks: Supabase free-tier projects can pause after inactivity or hit storage/egress limits (restore from the Supabase dashboard); the Google AI Studio free tier may throttle heavy chat usage; deleting or renaming the Vercel project/domain, or rotating the service key, would break the live app. Keep the repository public and the production branch on `main`.

---

## 8. Reproduce from a clean clone

```bash
git clone https://github.com/vinodthadi29/twiggy-genie-59.git
cd twiggy-genie-59
pnpm install
cp .env.example .env.local          # fill in real values (also .env.development.local for CLI scripts)
set -a && . ./.env.development.local && set +a

for file in supabase/migrations/*.sql; do pnpm db:apply "$file"; done   # 10 migrations, idempotent
pnpm db:seed                        # 120 restaurants, 3000 dishes
pnpm db:validate                    # seed invariants
pnpm demo:user                      # documented demo login
pnpm dev                            # http://localhost:3000

pnpm lint && pnpm exec tsc --noEmit && pnpm build
pnpm test:unit
BASE_URL=http://localhost:3000 pnpm test:integration
BASE_URL=http://localhost:3000 pnpm eval:backend
BASE_URL=http://localhost:3000 pnpm eval:mcp
BASE_URL=http://localhost:3000 pnpm eval:security   # deterministic 15 + LLM 5
BASE_URL=http://localhost:3000 pnpm eval            # official 40 intents (model-backed)
pnpm eval:production                # audits https://twiggy-genie-wheat.vercel.app
```

Reports are written to `reports/<timestamp>-<kind>.{json,csv}` and copied to `reports/latest-<kind>.json`, which `/evaluations` reads.

---

## 9. AI usage

See README §AI usage log. In short: the application was built and iterated in Vercel v0 (AI coding agent) sessions; all code commits are authored by `v0`, the developer directed requirements, reviewed previews/diffs, merged PR #1 and approved production deployments. Runtime AI is Google Gemini via the Vercel AI SDK; no AI model graded any result — every evaluation assertion is deterministic over persisted database state and API responses. The 25 December audit was executed end to end in the same workspace with the outputs retained in `reports/` and the run logs.
