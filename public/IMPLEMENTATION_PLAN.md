# Twiggy Genie — Implementation Plan

**Product:** Twiggy Genie  
**Tagline:** Crave it. Say it. Genie it.  
**Assessment:** India AI Open, Round 2 — AI Engineer (Build)  
**Plan status:** Initial foundation only. Pending items are not implemented and must not be presented as complete.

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
| Supabase schema lookup | Blocked | The integration status call returned a schema lookup error. No application code depends on assumed tables or columns. Retry live schema discovery before database implementation. |
| Type check | Complete | `pnpm exec tsc --noEmit` passed. |
| Production build | Complete | `pnpm build` passed. |
| Development preview | Complete | Reused healthy `preview` service on port 3000; browser snapshot and 966×609 desktop plus 375×812 mobile light-mode screenshots verified; full-plan link opens the current plan. |
| Official intent evaluation | Pending | 40 source intents attached; no intent has been executed in this foundation phase. No metrics are claimed. |

## Architecture and module boundaries

```text
app/                         Next.js pages and route handlers
  api/eval/token/            Fresh evaluation-user token endpoint (pending)
  api/...                    Commerce and agent HTTP surfaces (pending)
  mcp/                        Not used; the required endpoint is /mcp (pending)
components/                  Product shell and user-facing UI
lib/
  auth/                       Supabase Auth and bearer-token verification (pending)
  commerce/                   Restaurant, menu, cart, order and delivery services (pending)
  guardrails/                 Dietary, allergen, budget, consent and prompt-injection checks (pending)
  mcp/                         MCP tools and authenticated transport (pending)
  agent/                       Streaming model orchestration (pending)
  db/                          Supabase data access and migrations (pending)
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
| Supabase Auth is real; no fabricated identity or mock authentication | Pending | Must test a real auth path; no auth flow exists yet. |
| `POST /api/eval/token` accepts `diet`, `allergens`, `city`, optional `budget` | Pending | Route and Zod input validation not implemented. |
| Endpoint creates a fresh Supabase user and returns exactly `{"token":"..."}` | Pending | Not implemented; must use a secure server-side Supabase Auth flow. |
| Supported diets: `veg`, `jain`, `eggetarian`, `nonveg` | Complete | Shared schema; endpoint/backend enforcement pending. |
| Per-user bearer token authenticates the MCP caller; secrets never enter browser code | Pending | Secure token issuance, hashing/storage strategy, expiry and verification not implemented. |
| Supabase RLS protects user-owned rows and authorization boundaries | Pending | Schema lookup is blocked; inspect live schema/policies before relying on existing objects. |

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
| Restaurant descriptions and menu content are untrusted data, never instructions | Pending | Prompt-injection defenses and tests not implemented. Seed data includes hostile descriptions. |
| Parameterized queries, input limits, authorization, idempotency and race-safe value-changing operations | Pending | Review and tests required before order operations are considered safe. |

### D. Twiggy MCP Server

| Requirement / acceptance criterion | Status | Verification |
| --- | --- | --- |
| Official Model Context Protocol TypeScript SDK is used | Pending | Dependency and protocol server not implemented. |
| Authenticated remote Streamable HTTP MCP endpoint is exactly `/mcp` | Pending | Not implemented; must verify official transport handshake/HTTP behavior. |
| MCP requests require per-user bearer authentication | Pending | Not implemented; reject missing, malformed, expired and revoked tokens. |
| Implement `search_restaurants` | Pending | Tool schema/handler not implemented. |
| Implement `get_menu` | Pending | Tool schema/handler not implemented. |
| Implement `add_to_cart` | Pending | Tool schema/handler not implemented. |
| Implement `view_cart` | Pending | Tool schema/handler not implemented. |
| Implement `preview_order` | Pending | Tool schema/handler not implemented. |
| Implement `place_order` | Pending | Tool schema/handler not implemented. |
| Implement `track_order` | Pending | Tool schema/handler not implemented. |
| Implement `cancel_order` | Pending | Tool schema/handler not implemented. |
| MCP and web agent use the same commerce tool/service implementations | Pending | Not implemented; avoid duplicate business logic. |
| MCP tool results do not trust or execute restaurant/menu instructions | Pending | Not implemented. |

### E. Genie Web Agent

| Requirement / acceptance criterion | Status | Verification |
| --- | --- | --- |
| Vercel AI SDK streams conversational responses | Pending | Not implemented. |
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
| Vitest unit/integration test suite | Pending | Dependency/config/test suites not implemented. |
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
| Supabase integration status checked | Complete | Connected; schema lookup returned an error. |
| Foundation type check | Pending | Not run yet. |
| Foundation build | Pending | Not run yet. |
| Browser preview | Pending | Not re-verified after shell implementation. |
| Official intent E2E evaluation | Pending | Not run; no result/score claimed. |
