# Twiggy Genie

Crave it. Say it. Genie it.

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

Apply these files in timestamp order through the connected Supabase migration executor before running the dataset import. All eight migrations have been applied to the connected project. They are additive to Twiggy's existing UUID-based schema; catalog records retain assessment identifiers in unique `source_id` columns (for example `R001` and `D0001`). Restaurant address stays nullable because the supplied dataset has no address field. Source descriptions are stored verbatim as untrusted catalogue text.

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

## Application order API

All endpoints return `Cache-Control: no-store`, require a signed-in session cookie or bearer token, reject cross-origin mutating requests and use the same RPCs as MCP:

- `GET /api/cart` — authoritative cart view (`tg_cart_view`).
- `POST /api/cart/items` — `{ dishId, action: 'add' | 'remove' | 'set' | 'replace', quantity? }`.
- `POST /api/orders/preview` — optional `{ delivery_address }`; returns confirmation ID, expiry, itemized summary, total, ETA and approval requirement.
- `POST /api/orders/approve` — `{ confirmation_id }`; explicit second-stage approval for orders above INR 2,000; returns `approval_id` and expiry.
- `POST /api/orders/place` — `{ confirmation_id, large_order_approval_id? }`.
- `GET /api/orders` — recent orders for the current user with advanced statuses.
- `GET /api/orders/:id` — advanced order details, items and persisted events.
- `POST /api/orders/:id/cancel` — optional `{ reason }`.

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

## Evaluation tokens and connecting clients

Generate a token from the `/connect` page or with the API:

```sh
curl -s https://your-app/api/eval/token \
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
3. Set **URL** to `https://<your-deployment>/mcp`.
4. Under **Authentication**, set **Header Name** to `Authorization` and **Bearer Token** to your token (the inspector adds `Bearer `).
5. Click **Connect**, then open the **Tools** tab to list and call the eight tools.

Raw initialize request example:

```sh
curl -s https://<your-deployment>/mcp \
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
      "url": "https://<your-deployment>/mcp",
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
