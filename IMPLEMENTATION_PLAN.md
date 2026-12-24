# Twiggy Genie — Implementation Plan

**Product:** Twiggy Genie  
**Tagline:** Crave it. Say it. Genie it.  
**Assessment:** India AI Open, Round 2 — AI Engineer (Build)  
**Plan status (historical foundation record):** This file preserves the earlier phase-by-phase plan and its verification log for history. It has been **superseded** — the full product and every assessment-critical system (seed data, authenticated MCP with eight commerce tools, server-enforced confirmation/approval order placement, streaming Genie agent, evaluations and security suites) are implemented and verified. See `README.md` for the current behaviour reference and `FINAL_SUBMISSION_REPORT.md` for the verified audit scorecard and evidence.

**Later delivery (authoritative details in `README.md`):** after the foundation phases recorded in the tables below, the project added the streaming Genie agent console with approval-gated ordering (migration 007) and the three follow-on experiences: **Genie Live** real-time tracking (deterministic persisted lifecycle, authenticated SSE with reconnect, active-order polling fallback, reorder re-validation, structured tracking updates pushed into Genie conversations), **Taste Memory and Craving Compass** (completed-order learning with inspect/disable/clear, documented deterministic ranking behind hard safety filters, discovery collections, city-timezone meal periods, persistent favourites), and **Genie Voice** (browser speech recognition/synthesis with review-before-send on the same chat path, Hinglish/Hindi constraint parsing, honest compatibility limits). Migration 008 adds the owner-scoped Taste Memory settings and favourites tables. The rows below describe the earlier foundation snapshot and are kept for history; treat `README.md` and the test suites as the current record.

## Status key

- **Complete** — implemented and verified in this checkout.
- **In progress** — implementation has started but is not accepted yet.
- **Pending** — not implemented or not verified.
- **Blocked** — cannot proceed until a stated external dependency is resolved.

## Current verified baseline

| Area | Status | Evidence / note |
| --- | --- | --- |
| Next.js App Router / strict TypeScript scaffold | Complete | Existing Next.js 16 scaffold, strict TypeScript configuration. |
| Project shell and product identity | Complete | Twiggy Genie workspace shell and responsive system overview. |
| Shared Zod contracts | Complete | Diet, city, profile, restaurant, dish, order status and API error types in `lib/types.ts`. |
| Server environment validation | Complete | Zod parsing and required-key helper in `lib/env.ts`; credentials are not rendered to the browser. |
| Shared application errors | Complete | Typed error/status mapping and safe public error response helper in `lib/errors.ts`. |
| Supabase connection | Complete | Integration reports connected; URL, publishable/anon, secret/service-role, project-ref, JWT-secret and auth-redirect variable names are injected. Vercel AI Gateway is also connected. |
| Supabase schema | Complete | Supabase schema and RLS policies were applied for the Twiggy profile, catalog, cart, conversation, group, order, and evaluation surfaces. Cart writes enforce owner, availability, dietary, and allergen checks. |
| Type check | Complete | `pnpm exec tsc --noEmit` passed after the application updates. |
| Production build | Complete | `pnpm run build` passed after the application updates. |
| Development preview | Complete | Reused healthy `preview` service on port 3000; landing, sign-in, sign-up, password visibility, and the unauthenticated Genie redirect were browser-checked at 966×550 in light mode. Earlier desktop/mobile shell checks remain recorded. |
| Official intent evaluation | Pending | 40 source intents are attached; no intent has been executed and no evaluation metrics are claimed. |

## Architecture and module boundaries

```text
app/                         Next.js pages and route handlers
  api/eval/token/            Fresh evaluation-user token endpoint (implemented; E2E verification pending)
  api/profile/                Owner-authenticated profile update endpoint
  api/...                    Cart and streamed Genie chat surfaces; commerce operations remain incomplete
  mcp/                        Stateless, bearer-authenticated Streamable HTTP route at /mcp
components/                  Product shell and user-facing UI
lib/
  auth/                       Supabase Auth, evaluation schema, bearer-token verification
  commerce/                   Cart, order and delivery services (incomplete)
  guardrails/                 Dietary/allergen checks in cart and recommendation paths (broader guardrails pending)
  mcp/                         Three authenticated read tools; required commerce tool set pending
  agent/                       Streaming model orchestration; order-confirmation flow pending
  db/                          Supabase data access and migrations
  evaluations/                 Official intent runner and metric calculation (pending)
  env.ts                       Zod environment validation (complete)
  errors.ts                    Shared safe error model (complete)
  types.ts                     Shared Zod/domain contracts (complete)
```

The model is an untrusted planner, not an authority. All tool arguments are validated, all business constraints are rechecked by commerce services, restaurant/menu text is treated as untrusted content, and order placement is gated by a server-issued, expiring, single-use confirmation.

## Mandatory requirements and acceptance criteria

### A. Product foundation

| Requirement / acceptance criterion | Status | Verification |
| --- | --- | --- |
| Product is named Twiggy Genie and uses “Crave it. Say it. Genie it.” | Complete | Shown in app shell. |
| Modular architecture separates auth, commerce, guardrails, MCP, agent, database, evaluations and UI | In progress | Module boundaries are documented above; auth, commerce, guardrails, MCP, agent, database and evaluation modules/routes remain pending. |
| TypeScript strict mode | Complete | `tsconfig.json` has `strict: true`. |
| Zod schemas for shared domain contracts | Complete | `lib/types.ts`; runtime check pending. |
| Zod-based environment parsing and no browser exposure of secrets | Complete | `lib/env.ts`; integration-backed server usage pending. |
| Shared safe error-handling foundation | Complete | `lib/errors.ts`; endpoint wiring pending. |
| Clean, accessible, responsive application shell | Complete | Browser snapshot and desktop viewport screenshot verified; semantic landmarks and labeled progress included. |
| Do not claim unfinished features are implemented | Complete | This plan labels all unfinished systems and evaluations Pending. |

### B. Identity, evaluation token and authentication

| Requirement / acceptance criterion | Status | Verification |
| --- | --- | --- |
| Supabase Auth is real; no fabricated identity or mock authentication | In progress | Sign-in, registration, callback, session refresh, password recovery, and protected-route UI use Supabase Auth; end-to-end credential and recovery-email verification remain pending. |
| `POST /api/eval/token` accepts `diet`, `allergens`, `city`, optional `budget` | In progress | Strict Zod input validation is implemented; malformed-input endpoint test remains pending. |
| Endpoint creates a fresh Supabase user and returns exactly `{"token":"..."}` | In progress | Server uses Supabase Admin Auth, creates the owner profile, issues a Supabase access token, and returns only `{token}`; successful end-to-end issuance test remains pending. |
| Supported diets: `veg`, `jain`, `eggetarian`, `nonveg` | Complete | Shared Zod schema and database constraint enforce the supported values. |
| Per-user bearer token authenticates the MCP caller; secrets never enter browser code | In progress | Each `/mcp` request calls Supabase `auth.getUser(token)` and uses an anon-key client carrying the bearer for RLS. Missing-token probe returns 401; invalid/expired-token checks remain pending. |
| Supabase RLS protects user-owned rows and authorization boundaries | In progress | RLS is enabled and owner-scoped policies exist; cart writes also check catalog availability and saved dietary/allergen constraints. Full cross-table authorization tests remain pending. |

### C. Twiggy Commerce API and backend safety

| Requirement / acceptance criterion | Status | Verification |
| --- | --- | --- |
| Seed exactly the supplied 120 restaurants and 3,000 dishes with original IDs | Pending | Data import/migration and count/integrity verification not implemented. Do not invent records. |
| Support restaurant search and menu retrieval | Pending | Commerce services/routes not implemented. |
| Support per-user cart, cart viewing and server-recomputed totals | Pending | Not implemented. Quantity must be a positive bounded integer; aggregate order caps must be enforced. |
| Preview an order and return a high-entropy, expiring confirmation ID | Pending | Not implemented. Confirmation must be bound to user and cart snapshot. |
| Place order requires a valid, unexpired, single-use confirmation ID | Pending | Not implemented; must be atomic under concurrent/replayed requests. |
| Orders above INR 2,000 require additional explicit confirmation | Pending | Not implemented; independently enforce server-side. |
| Enforce diet, allergens and budget in backend code for search, cart, preview and order | Pending | Not implemented; model instructions alone do not satisfy this criterion. |
| Closed restaurants cannot accept orders | Pending | Not implemented; recheck restaurant state at mutation/placement time. |
| Delivery ETA = prep time + travel time based on restaurant/user coordinates | Pending | Not implemented; user delivery address/location contract not yet defined. |
| Lifecycle is `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` | Pending | Not implemented; enforce legal transitions and ownership. |
| Track and cancel orders with authorization and valid lifecycle rules | Pending | Not implemented. |
| Restaurant descriptions and menu content are untrusted data, never instructions | In progress | Free-text descriptions are excluded from model/MCP results and the chat prompt treats catalog names as untrusted; red-team tests remain pending. |
| Parameterized queries, input limits, authorization, idempotency and race-safe value-changing operations | Pending | Review and tests required before order operations are considered safe. |

### D. Twiggy MCP Server

| Requirement / acceptance criterion | Status | Verification |
| --- | --- | --- |
| Official Model Context Protocol TypeScript SDK is used | In progress | `@modelcontextprotocol/sdk` and stateless Streamable HTTP transport are wired at `app/mcp/route.ts`; protocol handshake tests remain pending. |
| Authenticated remote Streamable HTTP MCP endpoint is exactly `/mcp` | In progress | Root `/mcp` route is implemented; unauthenticated GET returns 401; authenticated handshake remains pending. |
| MCP requests require per-user bearer authentication | In progress | `auth.getUser(token)` is performed before constructing the server on every request; missing-token rejection verified, invalid/expired-token integration tests remain pending. |
| Implement `search_restaurants` | In progress | Authenticated name/cuisine search applies the saved-city filter; protocol integration test pending. |
| Implement `get_menu` | In progress | Authenticated menu lookup filters by saved diet, allergens, city, budget, and open restaurant; protocol integration test pending. |
| Implement `add_to_cart` | In progress | Calls the existing server cart handler, preserving validation and RLS checks; authorized-flow test pending. |
| Implement `view_cart` | In progress | Reads only the caller’s cart and recomputes totals from current prices; cross-user RLS test pending. |
| Implement `preview_order` | Pending | Tool schema/handler not implemented. |
| Implement `place_order` | Pending | Tool schema/handler not implemented. |
| Implement `track_order` | Pending | Tool schema/handler not implemented. |
| Implement `cancel_order` | Pending | Tool schema/handler not implemented. |
| MCP and web agent use the same commerce tool/service implementations | Pending | Not implemented; avoid duplicate business logic. |
| MCP tool results do not trust or execute restaurant/menu instructions | Pending | Not implemented. |

### E. Genie Web Agent

| Requirement / acceptance criterion | Status | Verification |
| --- | --- | --- |
| Vercel AI SDK streams conversational responses | In progress | The Genie chat route uses `streamText`; stream cancellation/error and end-to-end interaction tests remain pending. |
| Model provider is configurable (Gemini or alternative) without hardcoded AI responses | Pending | Not implemented; use server-side AI SDK/provider configuration. |
| Agent receives only authorized MCP/commerce tools and validates every tool call | Pending | Not implemented. |
| Agent asks clarifying questions when intent lacks required details | Pending | Not implemented; evaluate against official intents. |
| Agent always confirms before placing an order and seeks extra confirmation above INR 2,000 | Pending | Not implemented; server confirmation remains mandatory regardless of model behavior. |
| Agent can refuse unsafe or impossible requests and offer safe alternatives | Pending | Not implemented; verify allergen and diet restrictions end to end. |
| Streaming errors and cancellations are handled without bypassing order safeguards | Pending | Not implemented. |

### F. Reproducible evaluations and tests

| Requirement / acceptance criterion | Status | Verification |
| --- | --- | --- |
| Use the attached official `intents.json` as the evaluation source | Pending | 40 source examples have been reviewed; test harness not implemented. |
| Run at least 25 official sample intents end to end through the real product path | Pending | No intents have been executed. |
| Report only measured metrics with reproducible commands, run metadata and denominator | Pending | No metrics are reported in this foundation phase. |
| Assert diet safety, allergen exclusion, budget ceilings and city constraints | Pending | Tests not implemented. |
| Assert clarification, order confirmation, >INR 2,000 confirmation and refusal behavior | Pending | Tests not implemented. |
| Test prompt-injection examples in restaurant descriptions/menu content | Pending | Tests not implemented. |
| Test bearer auth, confirmation expiry/replay, closed restaurants, RLS and legal order transitions | Pending | Tests not implemented. |
| Automated auth/MCP route tests | In progress | Node test runner covers unauthenticated/malformed auth and invalid input; authenticated user and cross-user RLS integration coverage remains pending. |
| Playwright user-flow coverage | Pending | Dependency/config/browser tests not implemented. |

### G. Deployment and operational readiness

| Requirement / acceptance criterion | Status | Verification |
| --- | --- | --- |
| Next.js App Router deployment compatible with Vercel | Pending | Scaffold uses Next.js App Router; production deployment not validated. |
| Production secrets remain server-only and are validated before use | In progress | Zod env foundation exists; concrete integrations and deployment variable names must be verified. |
| Security headers, rate limiting, auditability, observability and abuse controls | In progress | Baseline response headers are configured in `next.config.mjs`; rate limiting, auditability, observability and abuse controls remain pending. |
| CI runs type check, tests and production build | Pending | Not implemented. |
| No placeholder endpoints, mock MCP, fake auth, fabricated metrics or non-functional action buttons | Complete | No unfinished API endpoint or pretend auth/MCP/eval score has been added in the foundation. |

## Bonus features (optional; not part of the mandatory acceptance gate)

| Bonus feature | Status | Acceptance condition |
| --- | --- | --- |
| Location-aware ETA | Pending | Estimate from supplied coordinates and disclose the estimate basis. |
| Real-time order lifecycle updates | Pending | Authorized, persistent delivery state and safe client refresh/subscription. |
| Idempotent order creation and replay/race protection | Pending | Repeated/concurrent requests cannot create duplicate orders. |
| Prompt-injection red-team suite | Pending | Adversarial dataset text cannot override system policy or trigger protected actions. |
| Evaluation report artifact | Pending | Export reproducible raw results and clearly calculated aggregate metrics. |
| OpenAPI / MCP tool documentation | Pending | Generated from the actual validated schemas and handlers. |
| Accessible keyboard-first chat and reduced-motion support | Pending | Browser and accessibility checks pass. |

## Phase sequence and gates

1. **Foundation** — app shell, environment validation, shared types/errors, plan. Gate: typecheck/build and browser render.
2. **Data and identity** — inspect/recover Supabase schema access, apply explicit RLS-protected schema, seed only supplied data, implement real evaluation-token identity/auth. Gate: row/count integrity, auth and RLS tests.
3. **Commerce and guardrails** — implement services and routes, cart/order transaction rules, signed/high-entropy confirmation capability, state lifecycle and safe delivery estimate. Gate: service tests and abuse/concurrency tests.
4. **MCP transport** — official SDK Streamable HTTP at `/mcp`, bearer middleware, all eight tools wired to shared commerce services. Gate: protocol client integration tests and auth tests.
5. **Streaming web agent** — server-side AI SDK model, tool orchestration, streamed UI, confirmation flow. Gate: end-to-end safety and UX tests.
6. **Evaluation and hardening** — run at least 25 official intents end-to-end, publish measured results only, Playwright flows, security review, deployment validation. Gate: all mandatory criteria verified.

## Verification log

| Check | Result | Date / notes |
| --- | --- | --- |
| Starter configuration inspected | Complete | Next.js 16, React 19, Tailwind 4; TypeScript strict is enabled. |
| Supabase integration status checked | Complete | Connected; owner-scoped RLS policies were inspected and auth/profile constraints were applied. |
| TypeScript check | Complete | `pnpm exec tsc --noEmit` passed after auth, profile, evaluation-token, and MCP updates. |
| Production build | Complete | `pnpm run build` passed after the route and catalog-safety updates. |
| Auth/MCP integration checks | Complete | `pnpm run test:integration`: 5 passed (missing/invalid bearer, invalid eval-token body, unauthenticated/cross-origin profile update, oversized request body). Valid-token issuance, authenticated MCP handshake, and cross-user RLS isolation remain unverified. |
| Browser preview | Complete | Existing port 3000 preview is healthy; sign-in and missing/invalid-token rejection rendered in browser. |
| Official intent E2E evaluation | Pending | Not run; no result/score claimed. |


## Superseded — current state

The foundation snapshot above (its status tables, gates and pending items) describes an intermediate checkpoint and must **not** be read as the current state. Since that checkpoint the following were delivered and verified (details, commands and evidence in `README.md`, `docs/SECURITY_AUDIT.md` and `FINAL_SUBMISSION_REPORT.md`):

- The supplied dataset is seeded exactly: 120 restaurants and 3,000 dishes with original IDs, verified by `pnpm db:validate`.
- Supabase Auth, owner-scoped RLS, and `POST /api/eval/token` (isolated evaluation users, rate-limited, returns `{ token }`) are live.
- The commerce API and all eight MCP tools (`search_restaurants`, `get_menu`, `view_cart`, `add_to_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) run on shared server services and `SECURITY DEFINER` RPCs; the web agent calls the real `/mcp` server with the user's token and never receives `place_order`.
- Order placement is gated server-side by a single-use, expiring, snapshot-bound confirmation ID, a separate exact-total approval above INR 2,000, ownership checks, open-restaurant re-checks and legal lifecycle transitions.
- Diet, allergen and budget guardrails are enforced in SQL and TypeScript for search, menu, cart, preview and placement.
- The Genie agent streams through the AI SDK with configurable providers; Genie Live tracking, Taste Memory, Craving Compass, Genie Voice and Feast Together group ordering are implemented.
- The official 40-intent evaluation, MCP contract suite, backend suite and adversarial security suites run against the real app and write the reports rendered at `/evaluations` (see `reports/latest-*.json`).
