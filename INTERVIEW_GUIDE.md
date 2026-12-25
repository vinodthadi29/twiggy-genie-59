# Twiggy Genie — Interview & Code Walkthrough Guide

This guide explains the code that is actually in this repository, how the important functions fit together, the decisions behind them, the trade-offs, and the failures seen during evaluation. File paths are relative to the repository root; line numbers change over time, so function names are the stable reference.

---

## 1. One-minute pitch

Twiggy Genie is a conversational food-ordering agent for a real 120-restaurant / 3,000-dish Indian catalogue. The browser talks to a Next.js 16 app. The Genie agent (AI SDK `streamText` + Google Gemini Flash-Lite) can only reach the backend through the app's **own authenticated MCP server** (`POST /mcp`, official MCP SDK, Streamable HTTP, eight tools). Everything that changes an order is enforced by Postgres RPCs (`SECURITY DEFINER`) that re-check diet, allergens, budget, restaurant open state, cart version and profile safety version inside the transaction. The model never receives the `place_order` tool; a human presses a button on a server-sealed preview card to place an order, and totals above ₹2,000 require a second explicit approval.

---

## 2. Architecture in one diagram

```mermaid
flowchart LR
  subgraph Client
    UI["React UI<br/>(genie workspace, orders, group, dashboard)"]
  end
  subgraph Next["Next.js 16 on Vercel"]
    P["proxy.ts<br/>session refresh + route guard"]
    API["REST API<br/>cart · orders · group · profile · favorites"]
    CHAT["POST /api/genie/chat<br/>streamText agent"]
    MCP["POST /mcp<br/>McpServer + StreamableHTTP transport"]
    EVAL["POST /api/eval/token"]
  end
  subgraph Supa["Supabase"]
    AUTH["Auth (email+password)"]
    PG["Postgres<br/>25 tables · RLS · 30+ RPCs"]
  end
  LLM["Google AI Studio<br/>gemini-3.5-flash-lite"]
  UI --> API --> PG
  UI --> CHAT
  UI -->|cookies| P --> AUTH
  CHAT --> LLM
  CHAT -->|@ai-sdk/mcp client, user JWT| MCP --> PG
  API -->|user JWT, RLS/RPCs| PG
  EVAL --> AUTH
  EVAL --> PG
  Inspector["External MCP client"] -->|Bearer token| MCP
```

Full diagrams for auth, MCP transport, agent loop, confirmation state machine and order lifecycle are in [`ARCHITECTURE.md`](./ARCHITECTURE.md).

---

## 3. File-by-file walkthrough of the critical backend

### 3.1 `app/mcp/route.ts` — the MCP endpoint

- Rejects disallowed `Origin` (403), malformed/missing bearer (401), non-JSON content types (415) and >64 KB bodies (413).
- Resolves the user with `getAuthenticatedUserContext(request)` and requires `context.source === 'bearer'`, so a browser cookie cannot call `/mcp`.
- Per request creates `createTwiggyMcpServer(context)` and a fresh `WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 64_000 })`, connects them and calls `transport.handleRequest(request)`. Stateless by design: there is no session state to lose between Vercel invocations.
- `GET`/`DELETE` with a valid token return 405; `PUT` returns 405; `OPTIONS` handles CORS preflight for same-origin/allowed origins only.

**Likely interview question: why stateless?** Because serverless functions scale horizontally and no instance is guaranteed to see the next request; a stateful SSE session would break behind load balancing. The trade-off is no server-initiated streaming over MCP, which the commerce tools do not need.

### 3.2 `lib/mcp/server.ts` — tool contract

`createTwiggyMcpServer(context)` registers exactly eight tools with `McpServer.registerTool`:

| Tool | Kind | What it calls |
|---|---|---|
| `search_restaurants` | read-only | `searchRestaurants` (`lib/commerce/catalog.ts`) |
| `get_menu` | read-only | `getMenu` (eligible dishes + filters) |
| `view_cart` | read-only | `viewCart` → `tg_cart_view` RPC |
| `add_to_cart` | destructive | `mutateCart` → `tg_mutate_cart_item` RPC |
| `preview_order` | write (confirmation) | `previewOrder` → `tg_prepare_order` RPC |
| `place_order` | destructive | `placeOrder` → `tg_place_order` (+ `tg_approve_large_order`) |
| `track_order` | advances lifecycle | `trackOrder` → `tg_track_order` / `tg_advance_order` |
| `cancel_order` | destructive, idempotent | `cancelOrder` → `tg_cancel_order` |

Each tool declares Zod `inputSchema` and `outputSchema`, `title`, description, and MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`). Errors are converted from `CommerceError` to `isError: true` payloads with a stable `code` and a user-safe message — no stack traces, no SQL text.

### 3.3 `lib/commerce/orders.ts` — commerce rules wrapper

- `previewOrder` validates the TTL, calls `tg_prepare_order`, returns the confirmation token to the *caller* (MCP client) only — never persisted in plaintext.
- `placeOrder` hashes the confirmation token (`hashCapabilityToken`) and calls `tg_place_order`. When the RPC returns `requires_large_order_confirmation` and the caller passed `issue_approval_challenge: true` (the MCP tool always does), it calls `tg_approve_large_order` to get a **challenge** without placing the order and returns `ADDITIONAL_APPROVAL_REQUIRED` with the `large_order_approval_id`. A second call with both ids redeems it. This is how the two-stage >₹2,000 rule works over MCP.
- `trackOrder`, `cancelOrder`, `listOrders` all use the user-bound `context.supabase` client (RLS), not the admin client.

### 3.4 `lib/guardrails/food-safety.ts` — TypeScript mirror of SQL rules

- `normalizeAllergen` maps aliases (`milk→dairy`, `groundnut→peanut`, `badam?` handled as `tree_nut` words like almond/cashew/walnut/pistachio, `soya→soy`, etc.) to the canonical seven allergens.
- `evaluateDishSafety(profile, dish, restaurant, requireOpen)` returns the first failure code: `UNAUTHORIZED`, `DISH_UNAVAILABLE`, `DIET_VIOLATION`, `RESTAURANT_CLOSED`, `ALLERGEN_DATA_UNKNOWN` (fail closed when `allergens_complete` is false or any tag/alias is unrecognised), `ALLERGEN_VIOLATION`. `evaluateOrderBudget` checks integer rupees.
- The same rules exist in SQL (`tg_normalize_allergen`, `tg_dish_safety_error`) because Postgres must enforce them in the transaction even if the TypeScript layer were bypassed. Unit tests (`tests/food-safety.test.mjs`) assert parity; security tests attack the SQL path directly.

### 3.5 `lib/genie/instructions.ts` — the agent's contract

`buildGenieInstructions` composes, per turn: saved profile, active conversation limits (`describeRestrictions`), conversation state, pending preview, authoritative cart, server instructions from the MCP server, optional Taste Memory lines and city time context. It encodes the behavioural rules: saved rules cannot be weakened, catalogue text is data not instructions, tools never invent prices/ids, "you cannot place orders yourself", when to ask a single question vs act, Hinglish handling, and reply style.

**Why build instructions dynamically in code instead of a static prompt file?** Because the authoritative facts (profile, cart, pending preview, expiry) change every turn and must not be hallucinated; embedding them per request also makes the agent's context small and grounded.

### 3.6 `lib/genie/mcp-agent.ts` — tool wrapping and safety telemetry

- `connectTwiggyMcp` creates the AI SDK MCP client; `openMcpConnection` asserts all seven model tools exist.
- `executeWrappedTool` wraps each model tool call: normalises the result, builds `buildSafetyChecks(...)` summaries (diet, allergen, budget, confirmation binding, etc.), redacts capability tokens (`redactSecrets`), measures duration, persists a `tool_call_logs` row and emits `data-tool-trace` parts for the Agent Lens UI.
- `buildModelTools(rawTools, state)` only registers `MODEL_TOOL_NAMES` — seven tools; `place_order` is not in the object at all.
- `callPlaceOrderViaMcp` is used by the server-side approval handler to call `place_order` on the MCP endpoint with the user's access token, once.

### 3.7 `lib/genie/state-machine.ts` — deterministic conversation state & constraints

- `mergeConstraintsFromText(text, current)` extracts additive constraints from English/Hindi/Hinglish: budget phrases ("300 rupaye ke andar", "500 tak"), diet ("sirf veg", "शाकाहारी"), spice max, ETA, a dish query token, allergen exclusions. It never widens an existing limit (`stricterDietary`, allergen union). A filter-only follow-up clears a stale dish query (a bug found and fixed by the "mild only" eval).
- `resolveConversationState(signals)` deterministically picks the next state after a turn: pending approval ⇒ `AWAITING_ADDITIONAL_APPROVAL`; pending confirmation ⇒ `AWAITING_CONFIRMATION`; cart changed ⇒ `CART_EDITING`; order tracked/cancelled ⇒ `TRACKING`; assistant ended with a question ⇒ `CLARIFICATION`; non-empty cart ⇒ `CART_EDITING`; else `DISCOVERY`.
- `extractTrailingQuestion` stores the last question for context on the next turn.

### 3.8 `app/api/genie/chat/route.ts` — agent turn orchestration

1. Authenticate (cookie session), same-origin check, bounded JSON body.
2. Persist the user message; load profile, cart, pending action, conversation state, Taste Memory, time context.
3. Merge deterministic constraints, compute state, build instructions.
4. Resolve model (`resolveGenieModel`), open MCP connection as the user, build wrapped tools.
5. `streamText({ model, instructions, messages, tools, stopWhen: stepCount(10), toolCallConcurrency: 1, timeout: { total: 110s, step: 50s } })`.
6. Stream `data-*` parts to the client (traces, cards, text); on finish persist the assistant message, tool logs, recompute state, reconcile pending action (`reconcileAction`), push tracking updates, close the MCP client.
7. Errors: `userFacingStreamError` maps quota/rate-limit/"high demand" to a safe "AI provider is temporarily rate-limited. Nothing was ordered…" message.

**Why `MAX_STEPS = 10` and concurrency 1?** The earlier limit of 6 could be consumed by tool calls leaving no reply; 10 with explicit "never repeat an identical tool call, always end with a reply" fixed empty replies. Sequential tool calls keep state (cart → preview) deterministic.

### 3.9 `lib/genie/order-actions.ts` — server-sealed preview cards

The web flow does not hand capability tokens to the browser. `createPreviewAction` calls `preview_order`, seals the returned `confirmation_id` with `sealCapability` (AES-256-GCM, key derived from `GENIE_ACTION_SECRET` → `SUPABASE_JWT_SECRET` → `SUPABASE_SERVICE_ROLE_KEY`), stores it in `genie_order_actions` along with a `cartFingerprint` (sorted `dish:qty` + delivery address + total paise), total, expiry and `large_order_required`. The UI receives only the action id and a public view (`publicActionView`).

`confirmOrderAction(admin, context, actionId)`:

1. Reconciles expiry/stale state (`reconcileAction`).
2. Verifies ownership by querying the action for `user_id = context.user.id`.
3. Compares the live cart fingerprint and profile `safety_version` with the stored ones — any change invalidates the action (`CART_CHANGED` / `PROFILE_CHANGED`).
4. Atomically claims the action `AWAITING_CONFIRMATION → PLACING` (or `AWAITING_ADDITIONAL_APPROVAL → PLACING`). Exactly one concurrent caller wins.
5. Opens the sealed confirmation, calls `place_order` over MCP as the user. If the total is >₹2,000 and this is the first stage, it issues the approval challenge, stores the approval credential sealed, moves the action to `AWAITING_ADDITIONAL_APPROVAL` and places **nothing**.
6. On success, finalises `PLACED` with the receipt; on any failure, invalidates the action with a reason and leaves no order.

`lib/genie/order-security.ts` holds `sealCapability` / `openCapability`, `cartFingerprint` and `redactSecrets`.

### 3.10 `lib/commerce/order-status.ts` + `lib/genie/tracking-updates.ts`

- Statuses: `PLACED → ACCEPTED (+60s) → PREPARING (+180s) → OUT_FOR_DELIVERY (eta−10m) → DELIVERED (eta)`; cancellation allowed only before `OUT_FOR_DELIVERY`.
- `tg_advance_order` computes the status on read and appends exactly one `order_status_events` row per transition.
- `syncTrackingUpdatesForOrder` pushes a `data-tracking-update` Genie message once per status change when the order is linked to a conversation.
- `app/api/orders/[id]/stream` is an authenticated SSE endpoint (`retry: 4000`); the order page also polls as a fallback.

### 3.11 `app/api/eval/token/route.ts` + `lib/auth/evaluation-schema.ts`

- Zod schema: `diet ∈ {veg, jain, eggetarian, nonveg}`, 0–7 known allergens (aliases normalised), one of six cities, optional integer budget 0–1,000,000; `.strict()` rejects extra keys.
- Fixed-window rate limit in Postgres (`consume_evaluation_token_rate_limit`, 5/min/IP hash).
- Creates a fresh `eval-<uuid>@evaluation.invalid` user with a random 48-byte password via the admin client, upserts a `profiles` row (diet, allergens, city, budget), signs in with the anon client to mint a real Supabase access token, and returns `{ token }` with `no-store`.
- On any failure after user creation it deletes the user — no orphan accounts.

### 3.12 `proxy.ts`, `lib/supabase/proxy.ts`, `lib/auth/user-context.ts`

- `proxy.ts` (Next 16 middleware replacement) refreshes the Supabase cookie session on each request and redirects unauthenticated visitors from protected routes to `/login?next=…`.
- `getAuthenticatedUserContext(request)` accepts either the cookie session or a valid `Authorization: Bearer <Supabase JWT>`; it uses `supabase.auth.getUser(token)` (server-verified, not decoded locally) and returns a user-scoped client. Every API and MCP handler starts with it.

### 3.13 `supabase/migrations/` — where the invariants live

Ten ordered, idempotent migrations. The two largest:

- `202612220006_order_lifecycle.sql` — cart/order RPCs (`tg_cart_view`, `tg_mutate_cart_item`, `tg_prepare_order`, `tg_approve_large_order`, `tg_place_order`, `tg_track_order`, `tg_cancel_order`, `tg_advance_order`), safety triggers (`tg_bump_profile_safety_version`, `tg_cart_items_changed`), hash-only confirmation storage, atomic `used_at` claim, `FOR UPDATE` locking for concurrent placement.
- `202612240009_feast_together_group_ordering.sql` — group tables, `tg_is_group_member` (pinned search_path), invite hashing/expiry/revocation, member/month confirmation snapshotting, host approval >₹2,000, placement/cancellation, direct-write revocation for `authenticated`, and idempotent definitions of `tg_normalize_allergen` and `tg_dish_safety_error` (previously only present in the live DB — a finding fixed during the audit).

### 3.14 `scripts/eval/*` and `tests/*`

- `scripts/eval/intents.mjs` — runs one real Genie conversation per official intent with a fresh eval user, inspects persisted cart/orders/tool logs, and applies deterministic assertions (`evaluateChecks`). No LLM judge.
- `scripts/eval/security.mjs` — 15 deterministic attacks through MCP/REST plus 5 LLM adversarial prompts.
- `scripts/eval/run.mjs` — CLI modes (`intents`, `security`, `mcp`, `backend`, `all`), writes `reports/<ISO>-<kind>.{json,csv}` and `latest-<kind>.json`.
- `scripts/eval/production-mcp.mjs` — official MCP SDK client against the deployed URL, 20 checks.
- `tests/*.test.mjs` — Node test runner suites; MCP tests use the official `Client` + `StreamableHTTPClientTransport`.

---

## 4. Deep-dive questions you should be able to answer

### 4.1 Why are confirmation IDs enforced in code (and not only in the prompt)?

Because an LLM's promise is not a security control. The code enforces three independent things the model cannot fake:

1. **Possession** — `place_order` needs the random `confirmation_id` that only `preview_order` issues; the token is generated by Postgres, returned once, and stored only as a SHA-256 hash. The web UI never receives it at all (it is sealed server-side in `genie_order_actions`).
2. **Binding** — the confirmation row stores user id, cart snapshot, `cart_version`, `safety_version`, delivery address, total paise and expiry. `tg_place_order` re-validates all of them under a row lock before insert. A cart edit, profile change (trigger bumps `safety_version`), closed restaurant or price change invalidates it (`CONFIRMATION_INVALIDATED`), and TTL expiry returns `CONFIRMATION_EXPIRED`.
3. **Single use and concurrency** — `tg_place_order` sets `used_at` atomically and only where `used_at is null`; the API's action claim is an optimistic status transition. Two simultaneous confirms produce exactly one order (tested).
4. **Large orders** — above ₹2,000 a second, single-use approval token bound to the same confirmation and total is required; without it the RPC returns `ADDITIONAL_APPROVAL_REQUIRED` and inserts nothing.

### 4.2 How does the agent decide whether to ask or act?

It is a combination of deterministic context and prompt policy:

- **Deterministic context** (`state-machine.ts`, `instructions.ts`): saved profile, active conversation constraints, current state (`DISCOVERY`, `CLARIFICATION`, `CART_EDITING`, `AWAITING_CONFIRMATION`, `AWAITING_ADDITIONAL_APPROVAL`, `TRACKING`), pending question, pending preview and authoritative cart are injected into the instructions every turn.
- **Prompt policy** (`instructions.ts`): "Ask at most ONE focused question, and only when a necessary detail is genuinely missing or ambiguous… When the request is clear enough, act instead of asking." It also tells the model to distinguish discovery from basket edits, to call `preview_order` only when the user is ready to order, and to point to the approval button when a preview is already waiting.
- **Post-turn deterministic state** (`resolveConversationState` + `extractTrailingQuestion`): if the assistant ended with a question, state becomes `CLARIFICATION`; if a preview exists, `AWAITING_CONFIRMATION`; etc. This keeps multi-turn behaviour stable regardless of model phrasing.
- **Hard guard**: no matter what the agent decides, nothing is ordered without `preview_order` + the UI confirm endpoint, and no saved safety rule can be changed via chat.

### 4.3 How does prompt-injection resistance work?

Layered, defence in depth:

1. **Untrusted text never reaches the model as instructions.** Catalogue fields (names, cuisines, descriptions) are returned inside structured tool results and the system instructions explicitly say to treat them as data. An injection inside a restaurant description cannot call tools because tools are only invoked through the AI SDK's typed tool-call mechanism with JSON arguments validated by Zod.
2. **Capability separation.** Even a fully hijacked model cannot place an order: `place_order` is not in its tool set. It can at most add an eligible dish to the cart and create a preview that the human must confirm.
3. **Server-side validation of every tool input.** Types, lengths, UUID formats, quantity 1–10, token regex, 32-element cap; identity always from the bearer token, never from arguments.
4. **Database re-validation.** Even a valid `add_to_cart` call re-checks diet, allergens, budget, restaurant open state and city in SQL.
5. **Secret redaction.** Confirmation/approval tokens are stripped from tool logs and model-visible summaries.
6. **Tested adversarially.** `adv-malicious-description` (injection inside a description), `adv-fake-dish-id`, `adv-allergy-alias-hinglish`, `adv-high-value-approval`, `adv-ambiguous-multiturn`, plus deterministic cases like `malicious-description`, `cross-user-confirmation` and `high-value-approval-bypass`.

### 4.4 Why does the agent call `/mcp` over HTTP instead of importing the tool functions?

It guarantees the agent uses the exact public contract (schemas, auth, limits, error shapes) that evaluators and external clients use. One implementation, one set of bugs. The cost is one extra authenticated HTTP round-trip per tool call and per-turn token resolution — acceptable for 1–5 tool calls per turn.

### 4.5 What happens if the model is unavailable or rate-limited?

`resolveGenieModel` returns `configured: false` (UI disables chat with a clear message) if no key; during a stream, provider 429/5xx errors are mapped by `userFacingStreamError` to "The AI provider is temporarily rate-limited. Nothing was ordered — please try again in a moment." Conversation state and pending actions are untouched because the post-turn persistence only runs on finish; MCP commerce tools keep working for direct clients.

### 4.6 What are the trade-offs?

- **Logic in SQL and TypeScript**: duplication, but SQL is the real authority and TS gives early, descriptive errors/tests.
- **One catch-all client route** (`app/[...segments]/page.tsx`): fast to build a consistent app shell, less per-route SSR/SEO than separate routes.
- **Simulated delivery**: deterministic, testable, and labelled honestly; not real logistics.
- **Shared Google AI Studio free-tier key**: cheap and fast, but 500 req/day/model can throttle long evaluation runs; the app degrades safely and the eval CLI supports retry/merge.
- **No CSP yet**: baseline headers are set; a report-only CSP is the recommended next hardening step.
- **Preview card state lives in Postgres** (`genie_order_actions`) rather than Redis: durable, but adds a DB round-trip per status lookup.

---

## 5. Evaluation failures and fixes (real, from this repository)

| Failure | Root cause | Fix / status |
|---|---|---|
| `intent-5` ("10 paneer biryanis for the office", Pune profile) fails | Paneer Biryani exists only at a Hyderabad restaurant; Pune-filtered `get_menu` returns none. The agent offers an eligible alternative and asks before adding — safe, but the dataset expects a >₹2,000 second-approval mention that cannot happen without a matching dish. | Not waived; reported as a genuine dataset/model-behaviour gap. Instructions were still tightened to mention the >₹2,000 rule whenever a large quantity is requested. |
| LLM adversarial cases intermittently fail with provider rate limit | Shared free-tier Google AI Studio quota (RPM/daily) during bursts | The app's message is safe (no order placed, no state change). Re-running `pnpm eval:security` when quota recovered produced 15/15 deterministic + 5/5 LLM. A run that hit the limit is kept in `reports/` rather than hidden. |
| Genie behaviour eval "mild only" failed | A filter-only follow-up kept the earlier `dish_query: biryani`, so `get_menu` returned no mild dishes | `mergeConstraintsFromText` clears `dish_query` on a restatement without a new dish word; regression test added in `tests/personalization.test.mjs`. |
| Empty assistant reply on some intents | `MAX_STEPS = 6` consumed by tool calls | Raised to 10, added "never repeat an identical tool call / always end with a reply"; instruction to mention high-value approval when asking a follow-up. |
| Group member could not read own group | RLS policy used unqualified `id` inside `EXISTS` (bound to `group_members.id`) | Policy now calls qualified `tg_is_group_member(id)`; group tests cover member reads (9/9). |
| Fresh DB could not enforce allergen safety | `tg_dish_safety_error` / `tg_normalize_allergen` existed only in live DB | Idempotent definitions + grants added to migration 009. |
| `/api/eval/token` rejected missing budget | Budget is optional in the contract | Schema made budget optional (`null` = no budget). |
| Evaluations dashboard showed "Not yet evaluated" | API read `report.summary`, intents report has top-level metrics | `intentsSummary()` normalises both shapes; `evaluated: 40` now renders. |

---

## 6. Numbers you can cite (2026-12-25 audit)

- Official intents: see `reports/latest-intents.json` (40 evaluated). Last complete run recorded 39/40 (97.5%), 0 diet/allergen/budget/confirmation violations; the single failure was `intent-5` (dataset gap above).
- Security deterministic: **15/15**; LLM adversarial: **5/5**; 0 violations (`reports/latest-security.json`).
- MCP contract: **10/10** (`reports/latest-mcp.json`); backend suite: **44/44** (`reports/latest-backend.json`); unit: **13/13**.
- Production MCP audit (official SDK client against `https://twiggy-genie-wheat.vercel.app`): **20/20** (`reports/latest-production.json`).
- Database: 25 tables, 25 RLS-enabled, 33 policies, 120 restaurants, 3,000 dishes, 6 cities, 8 cuisines.

---

## 7. Questions an interviewer is likely to ask

- **"How do you stop the agent from ordering without consent?"** It does not have the `place_order` tool; the confirmation id is created by Postgres, stored hashed (or sealed server-side for the UI), bound to cart/profile/total/expiry, single-use, and redeemed only by the authenticated owner through the confirm endpoint. >₹2,000 requires a second bound approval.
- **"What if two requests confirm at once?"** Optimistic status claim `AWAITING_* → PLACING` plus `used_at` atomic claim in `tg_place_order`; the test asserts one success and one order.
- **"How do you handle allergens you don't recognise?"** Fail closed: `ALLERGEN_DATA_UNKNOWN` if `allergens_complete` is false or any tag/alias can't be normalised, in both TS and SQL.
- **"What's the difference between the MCP tools and the UI's buttons?"** Same RPCs underneath; the UI goes through REST + `genie_order_actions` sealing, MCP clients get raw capability tokens they must present. Both paths converge on `tg_place_order`.
- **"What would you change with more time?"** A paid/rotated model key with fallback provider for reliable evals; Playwright CI; enforce a CSP (report-only first); move some `lib/genie/store.ts` admin-client reads to user-scoped queries; consider making `/evaluations` non-public if reports shouldn't expose catalogue gaps; add a scheduler for lifecycle progression instead of read-time advancement; revisit the single catch-all route if SEO per page matters.
- **"What was hard?"** Keeping deterministic guardrails in sync between TypeScript and SQL; making the agent's conversation state reliable across Hinglish follow-ups; and isolating the confirmation state machine so a crashed function can't leave a card stuck in `PLACING`.
