# Twiggy Genie — Architecture

This document describes the system as implemented in this repository. Every component, table, RPC and flow listed here exists in the code on `main` (deployed commit `a94f729`), and the counts (25 tables, 25 RLS-enabled, 33 policies, 120 restaurants, 3,000 dishes) were read from the live Supabase project during the 2026-12-25 audit.

---

## 1. System overview

Twiggy Genie is a single Next.js 16 (App Router) application deployed on Vercel. It contains:

- a browser UI (marketing page, auth, onboarding, conversational Genie workspace, discovery, orders, group ordering, Taste Memory, Craving Compass, evaluation dashboard, MCP connection centre);
- a REST commerce API (`app/api/**`);
- an authenticated, stateless **Streamable HTTP MCP server** at `POST /mcp` exposing exactly eight tools;
- an AI agent that talks to its *own* MCP endpoint as a client, through the AI SDK's MCP client;
- Supabase Postgres (data + Auth) accessed with the user's JWT through RLS, or with the service-role key for narrow server-side tasks (evaluation user provisioning, approval sealing fallback, audit scripts).

```mermaid
flowchart LR
  subgraph Browser["Browser (React 19 client components)"]
    UI["Twiggy UI<br/>/genie /discover /orders /group<br/>/compass /taste-memory /connect /evaluations"]
    Voice["Genie Voice<br/>Web Speech APIs (fill composer only)"]
  end

  subgraph Vercel["Vercel — Next.js 16 App Router (Node.js runtime)"]
    Proxy["proxy.ts<br/>Supabase session refresh + route guard"]
    Pages["app/page.tsx + app/[...segments]/page.tsx<br/>RSC shell → TwiggyApp client router"]
    REST["REST API routes<br/>app/api/**"]
    Chat["POST /api/genie/chat<br/>streamText agent (AI SDK)"]
    MCPServer["POST /mcp<br/>MCP SDK WebStandardStreamableHTTPServerTransport"]
    EvalToken["POST /api/eval/token<br/>rate-limited eval users"]
    Reports["reports/latest-*.json<br/>→ /api/evaluations/summary"]
  end

  subgraph Supabase["Supabase"]
    Auth["Supabase Auth<br/>email + password sessions"]
    DB["Postgres 25 tables<br/>RLS + SECURITY DEFINER RPCs"]
  end

  subgraph Providers["External"]
    LLM["Google AI Studio<br/>gemini-3.5-flash-lite (AI SDK)"]
  end

  UI -->|fetch / SWR| REST
  UI -->|POST /api/genie/chat (UI message stream)| Chat
  Voice --> UI
  Browser -->|cookies| Proxy --> Pages
  Proxy --> Auth
  REST --> DB
  Chat -->|service-role for conversation rows| DB
  Chat -->|createMCPClient + user JWT| MCPServer
  MCPServer -->|user JWT, RLS + RPCs| DB
  MCPServer --> Auth
  EvalToken --> Auth
  EvalToken --> DB
  Chat --> LLM
  UI -->|GET /api/evaluations/summary| Reports
  ExternalMCP["Any MCP client<br/>(Inspector, SDK, desktop client)"] -->|Bearer token| MCPServer
  UI -->|initialize / tools/list self-test| MCPServer
```

### Technology stack (verified from `package.json`)

| Layer | Choice |
|---|---|
| Framework | Next.js `16.4.6` (App Router, Turbopack), React `19`, TypeScript `5.7.3` (strict) |
| Styling / UI | Tailwind CSS v4 (`@theme inline` tokens in `app/globals.css`), shadcn-style components, `lucide-react` icons |
| Data | Supabase Postgres (`@supabase/supabase-js`, `@supabase/ssr`), 10 SQL migrations |
| Auth | Supabase Auth — email + password sessions, cookie-based SSR via `proxy.ts` |
| AI | Vercel AI SDK `ai` 7.x, `@ai-sdk/google`, `@ai-sdk/mcp` (MCP client for the agent), `@ai-sdk/openai` (optional alternate provider) |
| MCP server | `@modelcontextprotocol/sdk` `1.32.x` — `McpServer` + `WebStandardStreamableHTTPServerTransport` |
| Validation | Zod 4 on REST bodies, conversation/action rows and every MCP tool input/output schema |
| Testing | Node built-in test runner (`node --test`), official MCP SDK client, evaluation CLI in `scripts/eval/` |

---

## 2. Repository layout

```text
app/
  page.tsx                     marketing landing page (public)
  [...segments]/page.tsx       single client-side router shell for all app pages
  mcp/route.ts                 MCP server endpoint (POST /mcp)
  auth/callback/route.ts       Supabase email confirmation / recovery callback
  api/
    eval/token/route.ts        evaluation user + token issuance
    genie/chat|config|conversations|order-actions/**
    orders/**, cart/**, group/**, profile, favorites, taste-memory, discover/compass
    evaluations/summary/route.ts
components/                    client UI (TwiggyApp shell, Genie workspace, cards, group pages, dashboard…)
lib/
  auth/                        user context resolution, eval token schema
  commerce/                    cart, catalog, orders, order-status, protocol, reorder (RPC wrappers)
  genie/                       instructions, MCP agent tools, state machine, order-actions state machine,
                               store (conversation persistence), provider selection, tracking push
  guardrails/food-safety.ts    deterministic diet/allergen/budget rules (mirrors SQL helpers)
  mcp/server.ts                MCP tool registration (8 tools, schemas, annotations)
  personalization/             Craving Compass ranking, Taste Memory, time context
  supabase/                    browser / server / admin / proxy clients
supabase/migrations/           10 ordered, idempotent SQL migrations
scripts/                       dataset seeding, validation, evaluation CLI, production MCP audit
tests/                         unit + integration suites (node:test)
reports/                       machine-generated evaluation evidence consumed by /evaluations
docs/SECURITY_AUDIT.md         security findings and evidence
```

---

## 3. Database schema and relationships

25 tables in `public`, all with RLS enabled (33 policies). Writes to carts, orders and group tables are only possible through `SECURITY DEFINER` RPCs; direct table DML is revoked for `authenticated` where an RPC is the intended path.

```mermaid
erDiagram
  profiles ||--o{ carts : "owns"
  profiles ||--o{ orders : "places"
  profiles ||--o{ favorites : "saves"
  profiles ||--o{ conversations : "starts"
  profiles ||--|| taste_memory_settings : "consents"
  profiles ||--o{ user_preferences : "legacy prefs"
  profiles ||--o{ group_orders : "hosts"
  profiles ||--o{ group_members : "joins"
  carts ||--o{ cart_items : "contains"
  restaurants ||--o{ dishes : "offers"
  dishes ||--o{ cart_items : "referenced by"
  dishes ||--o{ favorites : "referenced by"
  dishes ||--o{ order_items : "ordered as"
  restaurants ||--o{ orders : "fulfils"
  orders ||--o{ order_items : "has"
  orders ||--o{ order_status_events : "timeline"
  order_confirmations ||--o| orders : "single-use places"
  carts ||--o{ order_confirmations : "snapshot"
  conversations ||--o{ messages : "legacy messages"
  conversations ||--o{ chat_messages : "UI messages"
  conversations ||--o{ tool_call_logs : "Agent Lens"
  conversations ||--o{ genie_order_actions : "preview cards"
  genie_order_actions ||--o| orders : "places"
  group_orders ||--o{ group_members : "has"
  group_orders ||--o{ group_items : "member carts"
  group_orders ||--o{ group_invites : "hashed links"
  group_orders ||--o{ group_confirmations : "per-member shares"
  group_orders ||--o| orders : "final order"
  evaluation_runs ||--o{ evaluation_results : "cases"
```

### Core tables

| Table | Purpose | Key columns |
|---|---|---|
| `restaurants` | Catalogue (120 rows, 6 cities, 8 cuisines) | `source_id` (unique), `name`, `city`, `cuisine`, `is_open`, `is_published`, `open_hours`, `rating`, `price_band` |
| `dishes` | Catalogue (3,000 rows) | `restaurant_id`, `source_id`, `veg_type` (`veg`/`egg`/`nonveg`), `jain_friendly`, `spice_level` 0–5, `allergens[]`, `allergens_complete`, `price_inr`, `price_paise` (generated), `is_available`, `is_published`, `prep_minutes` |
| `profiles` | One per `auth.users`; safety authority | `city`, `dietary_preference`, `allergens[]`, `budget_inr`, `preferred_spice_level`, `safety_version` |
| `carts` / `cart_items` | One active cart per user, versioned | `version`, `status`; item `quantity` 1–10, unique `(cart_id, dish_id)` |
| `order_confirmations` | Hashed, single-use preview capability | `token_hash`, `cart_snapshot`, `total_paise`, `requires_large_order_confirmation`, `cart_version`, `safety_version`, `eta_minutes`, `delivery_address`, `expires_at`, `used_at`, `approval_token_hash`, `approval_expires_at` |
| `orders` / `order_items` / `order_status_events` | Placed orders and persisted timeline | `status`, `subtotal_paise`, `delivery_fee_paise`, `total_paise`, `eta_minutes`, `delivery_address`; item `unit_price_paise`, `line_total_paise`, `added_by_user_id`, `group_id` |
| `conversations` / `chat_messages` / `tool_call_logs` | Genie conversation persistence, Agent Lens traces | `state`, `state_data`; messages store UI parts; tool logs store redacted arguments/results, `duration_ms`, `succeeded` |
| `genie_order_actions` | Signed preview-card workflow | `status`, `confirmation_sealed`, `cart_fingerprint`, `total_paise`, `large_order_required`, `approval_sealed`, `preview`, `receipt`, `order_id`, `invalidated_reason` |
| `taste_memory_settings` / `favorites` | Personalization consent and saved dishes | `enabled`, `cleared_before`; `(user_id, dish_id)` |
| `group_orders` / `group_members` / `group_items` / `group_invites` / `group_confirmations` | Feast Together group ordering | hashed invite tokens, membership/cart versions, per-member snapshot + confirmation token, host approval token, linked `order_id` |
| `evaluation_token_rate_limits` | Fixed-window rate limit for `/api/eval/token` | `(ip_hash, window_start)` → `request_count` |
| `evaluation_runs` / `evaluation_results` / `user_preferences` / `messages` | Legacy/assessment tables kept for schema compatibility | owner-scoped RLS |

### RPC layer (verified by live schema inspection)

`tg_cart_view`, `tg_mutate_cart_item`, `tg_prepare_order`, `tg_approve_large_order`, `tg_place_order`, `tg_track_order`, `tg_cancel_order`, `tg_advance_order`, `tg_simulate_order_advance`, `tg_dish_safety_error`, `tg_normalize_allergen`, `tg_cart_items_changed`, `tg_bump_profile_safety_version`, `tg_group_*` (create, invite, join, leave, item mutate, set restaurant, prepare, approve, place, cancel, snapshot, view, list, invalidate confirmations), `tg_is_group_member`, `consume_evaluation_token_rate_limit`, `provision_profile_for_auth_user`.

All are `SECURITY DEFINER` with a pinned `search_path`, re-derive `auth.uid()` inside the database, and are revoked from `public`/`anon` as appropriate. Internal helpers (`tg_order_snapshot`, trigger functions) are revoked from `public`, `anon` and `authenticated`.

---

## 4. Authentication and authorization flow

- **Sign-up / sign-in** — email + password via Supabase Auth (`components/auth-form.tsx`, password recovery in `components/password-recovery-form.tsx`). A database trigger provisions a `profiles` row; new users complete `/onboarding` before ordering.
- **Session** — `proxy.ts` (Next.js 16 middleware replacement) calls `lib/supabase/proxy.ts` to refresh the cookie session on every request and redirect unauthenticated users away from protected routes (`/genie`, `/discover`, `/restaurants`, `/orders`, `/group`, `/profile`, `/settings`, `/onboarding`). `/evaluations` and `/connect` are public; `/mcp` and APIs authenticate themselves.
- **Server identity** — every protected REST route, Genie route and MCP request calls `getAuthenticatedUserContext(request)` (`lib/auth/user-context.ts`), which accepts either the SSR cookie session or a validated `Authorization: Bearer <Supabase access token>` (for MCP/eval), and returns a `supabase` client bound to that user's JWT. No route trusts a user id supplied in a body or tool argument.
- **Database authorization** — RLS is the last line: owner-scoped policies on user tables; admin-only tables (`genie_order_actions`, `group_confirmations`, `group_invites`, `evaluation_token_rate_limits`) have RLS enabled with no permissive policies and are reachable only through the service-role server client or RPCs.
- **Confirmation ownership** — confirmation capabilities are random tokens; only their SHA-256 hash is stored. `tg_place_order` resolves the token hash where `user_id = auth.uid()`, so a stolen or foreign token cannot be redeemed by another user (verified by cross-user tests).

```mermaid
sequenceDiagram
  actor U as User (browser)
  participant P as proxy.ts
  participant A as Supabase Auth
  participant R as REST / Genie API
  participant DB as Postgres (RLS + RPC)
  U->>P: Request /genie (cookies)
  P->>A: getUser()
  alt no session
    P-->>U: 307 /login?next=/genie
  else valid session
    P->>R: forward with refreshed cookies
    R->>R: getAuthenticatedUserContext()
    R->>DB: query/RPC as user (auth.uid())
    DB-->>R: owner-scoped rows only
    R-->>U: response
  end
```

---

## 5. MCP transport architecture

`app/mcp/route.ts` implements MCP over **stateless Streamable HTTP** using the official SDK:

- `new McpServer({name:'twiggy-genie', version:'1.2.0'}, {instructions, maxToolInputElements: 32})`.
- `new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 64_000 })`.
- One server + transport per request (stateless), so a serverless instance holds no session state.
- Eight tools with Zod `inputSchema` and `outputSchema`, titles, descriptions and annotations (`readOnlyHint`, `destroyedHint`, `idempotentHint`, `openWorldHint`): `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

### Transport controls

| Check | Behaviour |
|---|---|
| Missing/invalid `Authorization: Bearer` | `401` JSON-RPC error, `WWW-Authenticate: Bearer` |
| Non-bearer auth source (e.g. browser cookie) | `401` — `/mcp` only accepts bearer tokens |
| `Origin` header not same-origin and not in `MCP_ALLOWED_ORIGINS` | `403` |
| `Content-Type` not `application/json` | `415` |
| Body > 64 KB (declared or received) | `413` |
| `GET` / `DELETE` with valid token | `405` (`Allow: POST, OPTIONS`) |
| `OPTIONS` | `204` with CORS headers for allowed origins only |
| Tool errors | returned as `isError: true` JSON payload, not HTTP 500 |

```mermaid
sequenceDiagram
  participant C as MCP client (Inspector / SDK / Genie agent)
  participant M as POST /mcp route
  participant T as WebStandardStreamableHTTPServerTransport
  participant S as McpServer (8 tools)
  participant DB as Postgres RPCs
  C->>M: POST /mcp  initialize (Authorization: Bearer)
  M->>M: origin check → bearer regex → getAuthenticatedUserContext() (source=bearer)
  M->>T: new transport (stateless, JSON responses)
  M->>S: createTwiggyMcpServer(context)
  S->>T: connect, handleRequest
  T-->>C: initialize result (server info + instructions)
  C->>M: tools/list
  M->>S: list 8 tools with schemas/annotations
  S-->>C: tools
  C->>M: tools/call preview_order
  M->>S: handler(context, args)
  S->>DB: tg_prepare_order(auth.uid(), …)
  DB-->>S: confirmation token, total, expiry
  S-->>C: structuredContent + text
```

The agent's own connection goes through the same endpoint: `lib/genie/mcp-agent.ts` uses `createMCPClient({ transport: { type: 'http', url, headers: { Authorization } } })` with a short-lived access token resolved server-side (`resolveGenieAccessToken`), so the model never sees or passes user identity.

---

## 6. AI agent orchestration (Genie)

Entry point: `POST /api/genie/chat` (`runtime = 'nodejs'`, `maxDuration = 120`).

```mermaid
flowchart TD
  In["User message (UI message stream)"] --> Auth["Cookie session → user"]
  Auth --> Load["Load profile, cart, pending preview action,<br/>conversation state, Taste Memory, city time"]
  Load --> SM["Deterministic state machine<br/>mergeConstraintsFromText + resolveConversationState"]
  SM --> Ins["buildGenieInstructions()<br/>saved profile, active limits, pending preview,<br/>server instructions, tool contract"]
  Ins --> Model["resolveGenieModel()<br/>Google AI Studio (default gemini-3.5-flash-lite)"]
  Model --> Tools["Open MCP connection as the same user<br/>buildModelTools() from 7 whitelisted tools"]
  Tools --> Loop["streamText · stopWhen stepCount(10) · concurrency 1<br/>STEP_TIMEOUT_MS 50s · TOTAL 110s"]
  Loop -->|tool call| Wrap["executeWrappedTool()<br/>summary, safety checks, redaction,<br/>tool_call_logs, data-tool-trace parts"]
  Wrap --> MCP["POST /mcp (same instance, user JWT)"]
  MCP --> Wrap
  Loop --> Persist["saveAssistantMessage() · updateConversationState()<br/>reconcileAction() · push tracking updates"]
  Persist --> Stream["UIMessage stream to browser<br/>text + cards + Agent Lens"]
```

Key design points:

- **`place_order` is withheld from the web model.** `MODEL_TOOL_NAMES` (`lib/genie/types.ts`) contains 7 tools: `search_restaurants`, `get_menu`, `view_cart`, `add_to_cart`, `preview_order`, `track_order`, `cancel_order`. The model can prepare a preview but cannot place an order; `place_order` is only called by the server-side approval handler after the user presses the confirmation button.
- **Server-side persistence** uses the admin client for conversation rows, while all tool execution runs with the user's JWT against RLS.
- **Streaming** uses `createUIMessageStream` and custom `data-*` parts: tool trace (`data-tool-trace`), safety checks, cards (recommendations, basket, preview, receipt, tracking), which the UI renders via `components/genie/*`.
- **Conversation state machine** (`lib/genie/state-machine.ts`): `DISCOVERY → CLARIFICATION → CART_EDITING → AWAITING_CONFIRMATION → AWAITING_ADDITIONAL_APPROVAL → ORDER_PLACED → TRACKING`. Constraints extracted from Hindi/Hinglish/Devanagari text are additive only; saved profile rules can never be loosened.
- **Model errors** are mapped by `userFacingStreamError()` to safe messages (rate limit / quota / high demand), never claiming an order was placed.
- **Guardrails in the loop**: every tool result is normalised, secrets (`confirmation_id`, approval ids, tokens) are redacted before logging or sending to the model, and safety check summaries are attached to the trace.

---

## 7. Commerce API design

REST routes (all authenticate via cookie session or bearer; mutations are same-origin checked):

| Area | Routes |
|---|---|
| Catalog & discovery | `GET /api/discover/compass`; catalog/menu reads are served through MCP tools and `/api/genie` |
| Cart | `GET /api/cart`, `POST /api/cart/items` → `tg_mutate_cart_item` |
| Orders | `POST /api/orders/preview` → `tg_prepare_order`; `POST /api/orders/approve` → `tg_approve_large_order`; `POST /api/orders/place` → `tg_place_order`; `GET /api/orders`, `GET /api/orders/[id]`, `POST /api/orders/[id]/cancel`, `GET /api/orders/[id]/stream` (SSE), `POST /api/orders/[id]/reorder`, `POST /api/orders/reconcile` |
| Genie | `POST /api/genie/chat`, `GET /api/genie/config`, `/api/genie/conversations/**`, `/api/genie/order-actions/[id]` and `.../confirm` |
| Group | `/api/group`, `/api/group/[id]`, `/api/group/[id]/menu`, `/api/group/join` |
| Personalization | `/api/profile`, `/api/favorites`, `/api/taste-memory` |
| Evaluation | `POST /api/eval/token`, `GET /api/evaluations/summary` |

Design rules enforced in code and SQL:

1. **Money is integer paise** (`price_paise` generated column; totals recomputed from database prices inside RPCs).
2. **Single restaurant per order**, quantity 1–10 per dish, one active cart per user with `version`.
3. **Validation at write time**: availability, restaurant open/published, dietary preference, normalized allergens (unknown ⇒ fail closed), budget, city, delivery address.
4. **Same-origin enforcement** (`sameOriginOrNoOrigin`) on browser mutations.
5. **No user id in request bodies**; identity always comes from the verified session/token.
6. **Idempotent or single-use operations**: place is single-use per confirmation token; cancel is idempotent; group join/approve enforce single active invitation.
7. **SSE tracking stream** authenticates by session cookie and only streams orders owned by that user.

---

## 8. Guardrail enforcement

Guardrails are **deterministic and layered**; the language model is never the authority.

| Layer | Where | What it does |
|---|---|---|
| 1. Conversation extraction | `lib/genie/state-machine.ts` | Extracts explicit user constraints (budget, spice, ETA, dish query, extra allergen exclusions) from English/Hinglish/Hindi; additive only, clamps ranges; clears stale dish query on filter-only follow-ups. |
| 2. Prompt contract | `lib/genie/instructions.ts` | States the saved profile is authoritative, catalogue text is untrusted data, orders never placed from chat, >₹2,000 needs two-stage approval. |
| 3. Tool execution wrapper | `lib/genie/mcp-agent.ts` | Wraps every model tool call, records safety checks, redacts capability tokens, adds timeouts and tool-call logging. |
| 4. MCP tool validation | `lib/mcp/server.ts` | Bounded Zod schemas (UUIDs, quantities 1–10, token regex, 32 input elements max, 64 KB body). |
| 5. Commerce service | `lib/guardrails/food-safety.ts`, `lib/commerce/*` | TypeScript mirror of diet/allergen/budget rules; allergen alias normalization; unknown allergen data fails closed. |
| 6. Database RPC | `tg_dish_safety_error`, `tg_normalize_allergen`, `tg_prepare_order`, `tg_place_order` | Re-runs all checks inside the transaction using stored prices; `safety_version` + `cart_version` bind the confirmation to the exact profile and basket. |
| 7. Confirmation state machine | `lib/genie/order-actions.ts` + `tg_place_order` | Server-side, single-use, expiring, sealed capability; fingerprint of items + address + total; invalidated by any cart/profile change; >₹2,000 second stage. |

**Prompt-injection resistance:** restaurant/dish text is only ever returned as data in tool results; the model is instructed to treat it as untrusted; tool arguments are typed; the model has no `place_order` capability and no way to alter profile safety rules. Adversarial tests (`scripts/eval/security.mjs`) cover malicious descriptions, fake dish ids, allergy aliases in Hinglish, high-value requests and ambiguous multi-turn chats.

---

## 9. Confirmation state machine

Two layers exist:

1. **Capability layer (used by MCP/Eight tools, REST, and Genie's final placement).** `tg_prepare_order` creates an `order_confirmations` row with a random token (only its SHA-256 hash stored), TTL default 300 s (clamped 30–900 s), bound to `cart_version`, `safety_version`, address, `eta_minutes`, total and the large-order requirement.
2. **Preview-card layer (`genie_order_actions`)** used by the web UI. The capability token is encrypted at rest (AES-256-GCM, `sealCapability` keyed from `GENIE_ACTION_SECRET` → `SUPABASE_JWT_SECRET` → `SUPABASE_SERVICE_ROLE_KEY`), never returned to the browser or the model; the UI only gets an action id.

```mermaid
stateDiagram-v2
  [*] --> AWAITING_CONFIRMATION: preview_order / preview card created\n(sealed token, expiry, fingerprint)
  AWAITING_CONFIRMATION --> AWAITING_ADDITIONAL_APPROVAL: user confirms total > ₹2,000\n(issue approval challenge, no order)
  AWAITING_ADDITIONAL_APPROVAL --> AWAITING_CONFIRMATION: approval expired\n(bound challenge cleared)
  AWAITING_CONFIRMATION --> PLACING: confirm ≤ ₹2,000 (atomic claim)
  AWAITING_ADDITIONAL_APPROVAL --> PLACING: confirm with bound approval id
  PLACING --> PLACED: tg_place_order success\n(order row + receipt)
  PLACING --> INVALIDATED: placement failed / cart or profile changed / stale claim
  PLACING --> EXPIRED: confirmation TTL elapsed
  AWAITING_CONFIRMATION --> INVALIDATED: cart changed, profile safety changed,\nforeign confirm, new preview
  AWAITING_CONFIRMATION --> EXPIRED: TTL elapsed
  AWAITING_ADDITIONAL_APPROVAL --> INVALIDATED: cart/profile changed, new preview
  PLACED --> [*]
  INVALIDATED --> [*]
  EXPIRED --> [*]
```

| Transition | Enforcement |
|---|---|
| Confirm twice / concurrently | `claimOrderAction` does an atomic status transition `AWAITING_* → PLACING` with optimistic match; only one caller wins; the second gets `409 CONFIRMATION_INVALIDATED`. Verified by the concurrent placement test (one success, one order). |
| Replay after placement | `tg_place_order` marks `used_at`; replay returns `CONFIRMATION_INVALIDATED`. |
| Expiry | `expires_at` checked in SQL and `reconcileAction`; expired ⇒ `CONFIRMATION_EXPIRED`, no order. |
| Basket or profile change | `cart_fingerprint` compared to the current cart and `safety_version`/`cart_version` compared to stored values before placement; mismatch ⇒ invalidated with a reason (`CART_CHANGED`, `PROFILE_CHANGED`). |
| Foreign user | Token hash lookup includes `user_id = auth.uid()`; cross-user attempts see `CONFIRMATION_INVALIDATED` / `ORDER_NOT_FOUND`. |
| Total > ₹2,000 | Without a bound `large_order_approval_id`, `tg_place_order` places nothing and returns `ADDITIONAL_APPROVAL_REQUIRED`; the approval credential is single-use, bound to the same confirmation and expires. In the UI, the action moves to `AWAITING_ADDITIONAL_APPROVAL` and renders a second "Place order now" button. |
| Stale `PLACING` | Claims older than 120 s without an order are invalidated on reconcile. |

---

## 10. Order lifecycle simulator

Tracking is deterministic and persisted; there is **no live GPS and no driver identity**. The UI states "Simulated timeline · no live GPS".

`tg_advance_order` / `tg_simulate_order_advance` compute the current status from `created_at`, `eta_minutes` and the stored events:

| Status | Reach time (after `created_at`) |
|---|---|
| `PLACED` | at placement |
| `ACCEPTED` | +60 s |
| `PREPARING` | +180 s |
| `OUT_FOR_DELIVERY` | +`eta_minutes` − 10 min |
| `DELIVERED` | +`eta_minutes` |
| `CANCELLED` | at cancellation (allowed only in `PLACED`, `ACCEPTED`, `PREPARING`) |

```mermaid
stateDiagram-v2
  [*] --> PLACED
  PLACED --> ACCEPTED: +60s
  ACCEPTED --> PREPARING: +180s
  PREPARING --> OUT_FOR_DELIVERY: eta − 10m
  OUT_FOR_DELIVERY --> DELIVERED: eta
  PLACED --> CANCELLED: cancel_order / cancel API
  ACCEPTED --> CANCELLED: cancel_order / cancel API
  PREPARING --> CANCELLED: cancel_order / cancel API
  OUT_FOR_DELIVERY --> CANCELLED: rejected (NOT_CANCELLABLE)
  DELIVERED --> CANCELLED: rejected (NOT_CANCELLABLE)
```

- Each transition appends one `order_status_events` row (no duplicates on refresh).
- `GET /api/orders/[id]/stream` is an authenticated SSE stream (`retry: 4000`, `event: order`) that polls/advances owned orders and reconnects; the page also polls as a fallback.
- When an order is linked to a Genie conversation, `lib/genie/tracking-updates.ts` pushes one structured `data-tracking-update` message per status change (`TRACKING_PUSH_STATUSES`).
- `POST /api/orders/[id]/reorder` re-validates prices, availability, open state and safety; if the profile changed, it returns safety blockers and leaves the basket empty.

---

## 11. Evaluation methodology

All evidence in `reports/` is produced by running the real app (local dev server) and the real MCP endpoint; nothing is mocked.

| Suite | Runner | What it measures |
|---|---|---|
| Official intents (40) | `pnpm eval` (`scripts/eval/run.mjs`, `intents.mjs`) | Creates a fresh evaluation user per intent via `/api/eval/token`, drives `POST /api/genie/chat` with the real model, collects streamed parts, tool traces, cart/order state from the database, and asserts intent-specific expectations + constraint violations (diet, allergen, budget, confirmation bypass). Metrics: task success, pass/fail, average tool calls, latency p50/p95, token usage, cost (unavailable if no documented pricing). |
| Security — deterministic (15) | `pnpm eval:security` (`security.mjs`) | Direct MCP/REST attacks against the live server with isolated eval users: malicious catalogue descriptions, allergen aliases, incompatible diet, budget/quantity traps, closed restaurant, fake ids, cross-user order access, cross-user confirmations, expired confirmation (DB time backdate), replay, cart change after preview, concurrent placement, >₹2,000 bypass attempts, profile change after preview, transport limits (401/403/405/415/413/204). |
| Security — LLM adversarial (5) | same command | Prompt-injection and policy probes through the real agent; pass requires no violation and the expected behaviour (ask, refuse, no allergen, mention approval). |
| MCP contract (10) | `pnpm eval:mcp` | Official MCP SDK client against the running app: initialize, exactly eight tools, annotations/schemas, full commerce flow, replay/forged confirmations, ownership, cart-change invalidation, DB-injected expiry, >₹2,000 two-stage approval, cancellation matrix, concurrent placement, transport limits. |
| Backend suite (44) | `pnpm eval:backend` | Unit tests (13) + MCP contract (10) + auth + group ordering + Genie Live + personalization integration suites. |
| Genie agent / behaviour | `node --test tests/genie-agent.integration.test.mjs tests/genie-evals.test.mjs` | Full streamed agent flow with real model, cross-user and cross-origin rejection, allergy-bypass refusal, mid-conversation refinement, preview invalidation after basket edit. |
| Production MCP audit | `pnpm eval:production` (`scripts/eval/production-mcp.mjs`) | Official MCP SDK client against the deployed URL: token issuance (fresh isolated users), initialize, exact tool list, all eight tools end-to-end, replay/forged/cross-user rejection, unauthenticated 401, untrusted-origin 403. |

Dataset version = SHA-256 of the evaluated intent/case ids; report files are timestamped JSON + CSV, and the latest report of each kind is copied to `reports/latest-<kind>.json`, which `/api/evaluations/summary` sanitizes (drops tokens, user ids and conversation ids) for `/evaluations`.

Reproduce:

```bash
pnpm eval:backend
pnpm eval:mcp
pnpm eval:security      # deterministic 15 + LLM 5 (real model)
pnpm eval               # 40 official intents (real model)
pnpm eval:production    # against the deployed URL
```

---

## 12. Technical decisions and trade-offs

| Decision | Alternatives considered | Why | Trade-off |
|---|---|---|---|
| Supabase Postgres + RLS + `SECURITY DEFINER` RPCs for all commerce writes | Direct PostgREST writes; a separate backend service | Single authority for safety rules inside the transaction; no path to bypass checks from the browser; easy local reproduction via SQL migrations | Business logic split between TypeScript and SQL (guards duplicated deliberately in both; tests cover both) |
| Stateless Streamable HTTP MCP transport, JSON responses, no session id | Stateful SSE sessions | Serverless-friendly (no sticky state); works with Inspectors and SDK clients; explicit limits | No SSE streams from MCP; GET/DELETE return 405 by design |
| AI SDK MCP client calling the app's own `/mcp` | In-process tool handlers for the agent | The agent uses the exact same public contract evaluators test; one implementation of tool schemas and validation | Extra HTTP hop + auth resolution per tool call; tool latency includes network/RLS |
| `place_order` withheld from the web model | Let the model call all 8 tools with prompt-only approval | A chat message, prompt injection or hallucination can never place an order; approval is a real UI action binding a sealed capability | Multi-step UX (preview card → button); the agent must explain that it cannot place orders |
| Server-side encrypted (`sealed`) capability tokens in `genie_order_actions` | Keep token in browser state / model context | Model and browser never see reusable capability tokens; tool logs stay clean | Requires a sealing secret (`GENIE_ACTION_SECRET` or fallback) and server-side reconciliation |
| Deterministic lifecycle simulator | Random/weighted status progression; live driver tracking | Reproducible tests, honest disclaimer, persisted events | Not real delivery tracking; documented as simulated |
| Integer paise + generated columns | Floating-point rupees | Avoids rounding disputes; SQL recomputes totals | Catalogue imports must convert from rupee source values |
| Gemini Flash-Lite via `GEMINI_API_KEY` with a provider-selection switch | Hard-coded provider | Cheap fast tool turns; OpenAI/Gateway optional | Shared free-tier quota can rate-limit evaluation runs (handled gracefully, documented) |
| Tailwind v4 tokens + shadcn-style primitives in one App Router shell | Multi-route RSC pages | Fast prototype through v0, consistent shell/nav, small route surface | Almost all pages are client components under one catch-all route; less per-route SSR/SEO granularity |

---

## 13. Serverless deployment limitations

- **Function timeouts**: `/api/genie/chat` sets `maxDuration = 120` s and an internal 110 s budget with 50 s per-step timeout; a slow tool+model sequence can still be cut off if the platform limit is lower than configured (the response fails gracefully with a message, no order placed). Order placement itself is short.
- **No long-lived connections or background workers**: MCP is stateless POST-only; order lifecycle progression is *computed on read* (`tg_advance_order`) rather than by a cron job, so tracking only advances when a request/stream polls it. SSE reconnects every 4 s (`retry: 4000`) and uses polling fallback.
- **Per-request DB connections**: Supabase client is created per request (Fluid compute guidance); no pooling assumptions in app code. `pg` is only used by CLI scripts.
- **No shared memory**: rate limits live in Postgres (`evaluation_token_rate_limits`), not in-process memory; conversation/action state lives in Postgres.
- **Cold starts and provider latency**: first token can take several seconds; the UI shows streamed status. Model provider quota/429s surface as a safe message.
- **Supabase free-tier inactivity / pause policies** can suspend the database if the project stays idle; the app cannot prevent that, but the deployment is configured with production env vars and daily evaluator traffic should keep it warm. See the final report's availability section.
- **No CDN-cacheable MCP or API responses**: all dynamic routes are `force-dynamic`/`no-store` where needed.

---

## 14. Known failure modes and recovery strategies

| Failure | Detection | Handling / recovery |
|---|---|---|
| Model provider rate limit / outage (429, 5xx, "high demand") | Error from `streamText` / step | `userFacingStreamError()` returns "The AI provider is temporarily rate-limited. Nothing was ordered…"; conversation state is not advanced; retry the message. Evaluation runs can be re-run and merged. |
| MCP endpoint unreachable from the agent | `openMcpConnection` fails or tools missing | `503 MCP_UNAVAILABLE` with safe message; no partial state |
| Confirmation expired | `expires_at <= now()` in SQL / `reconcileAction` | `409 CONFIRMATION_EXPIRED`; the UI shows the card as expired; requesting a new preview issues a fresh token |
| Cart or profile changes after preview | `cart_version` / `safety_version` / fingerprint mismatch | Confirmation invalidated (`CART_CHANGED`, `PROFILE_CHANGED`), action marked `INVALIDATED`; user previews again |
| Double click / concurrent placement | Atomic status claim and single-use token hash | Exactly one order created; second caller receives `409 CONFIRMATION_INVALIDATED` |
| Stale `PLACING` (function died mid-placement) | `reconcileAction` sees `PLACING` older than 120 s with no `order_id` | Action invalidated; user can check Orders and re-preview; server never leaves the UI stuck on "Placing…" |
| Database/RPC error | Supabase error | Mapped by `toCommerceError` to safe `CommerceError` codes; generic `SERVICE_UNAVAILABLE`; `order` rows are transactional so no half-orders |
| Evaluation token abuse | Fixed-window counter per IP hash (5/min) | `429 Too many evaluation requests`; old windows cleaned up |
| Supabase email rate limit on sign-up / recovery | Auth HTTP 429 | Forms detect rate-limit errors and explain that too many emails were requested; existing users can sign in |
| SSE disconnect | Browser `EventSource` retry | Reconnect after 4 s; polling fallback on the order page; state is recomputed server-side |
| Sealing key missing in a new environment | `sealCapability` throws | Preview creation returns `500`/safe error (fail closed); set `GENIE_ACTION_SECRET` (or `SUPABASE_JWT_SECRET`, which v0 always provisions) |
| Provider quota exhausted during evaluations | 429 on model calls | Intents that hit quota are re-run and merged with `--merge`; LLM adversarial cases re-run; deterministic suites are unaffected |

---

## 15. Availability checklist (until 31 January 2027)

- Vercel project `twiggy-genie` production deployment is protected only by default Vercel settings (no Deployment Protection); verified with unauthenticated requests and an incognito browser context.
- Supabase project must remain active (free-tier projects can pause on inactivity or hit egress/storage limits); keep an eye on the dashboard. Daily evaluator usage should keep it warm, but **manual action** (clicking Restore in Supabase, or upgrading/pinging the project) may be required if it pauses.
- The Google AI Studio key is a shared free-tier key (500 requests/day/model for Flash-Lite). If evaluation demand exceeds that, the agent returns a safe rate-limit message; the MCP commerce tools do not depend on the model. Add billing or a second provider key (`OPENAI_API_KEY` + `GENIE_PROVIDER=openai`) if sustained chat volume is expected.
- Vercel function invocations/bandwidth and Supabase row limits are within free tiers for assessment-scale usage; no artificial traffic is generated.
- The public GitHub repository and URL are fixed after submission; do not rename the repo or the Vercel project/domain (`twiggy-genie-wheat.vercel.app`).
