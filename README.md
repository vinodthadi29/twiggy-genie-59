# Twiggy Genie

Crave it. Say it. Genie it.

## Supabase database setup

Database changes are stored as ordered SQL migrations in `supabase/migrations/`:

1. `202612220001_catalog_source_ids_and_paise.sql`
2. `202612220002_private_workflows_and_rls.sql`

Apply these files in timestamp order through the connected Supabase migration executor before running the dataset import. The current connected project has had both migrations applied. They are additive to Twiggy's existing UUID-based schema; catalog records retain assessment identifiers in unique `source_id` columns (for example `R001` and `D0001`). Restaurant address stays nullable because the supplied dataset has no address field. Source descriptions are stored verbatim as untrusted catalogue text.

The supplied package is preserved under `data/seed/`: JSON is used for seeding, CSV files are cross-checked against JSON by the validation tooling, and `intents.json` remains available for the evaluation phase. The README supplied with the dataset declares 120 restaurants, 3,000 dishes, six cities, 40 intents, diets `veg`/`egg`/`nonveg`, allergen names, spice levels 0–5, and overnight `open_hours` strings such as `18:00-02:00`. The actual seed script reports source discrepancies and never manufactures missing records.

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
