begin;

-- Preserve the assessment's R001/D0001 identifiers alongside the UUID keys
-- already used by the application. Dataset descriptions remain untrusted data.
alter table public.restaurants add column if not exists source_id text;
alter table public.restaurants alter column address drop not null;
alter table public.dishes add column if not exists source_id text;
alter table public.dishes add column if not exists rating numeric(2,1);
alter table public.order_items add column if not exists dish_id uuid references public.dishes(id) on delete set null;

-- Catalog and application prices are source integer rupees. Generated BIGINT
-- columns provide exact paise representations without floating-point math.
alter table public.dishes add column if not exists price_paise bigint
  generated always as (price_inr::bigint * 100) stored;
alter table public.profiles add column if not exists budget_paise bigint
  generated always as (budget_inr::bigint * 100) stored;
alter table public.orders add column if not exists subtotal_paise bigint
  generated always as (subtotal_inr::bigint * 100) stored;
alter table public.orders add column if not exists delivery_fee_paise bigint
  generated always as (delivery_fee_inr::bigint * 100) stored;
alter table public.orders add column if not exists total_paise bigint
  generated always as (total_inr::bigint * 100) stored;
alter table public.order_items add column if not exists unit_price_paise bigint
  generated always as (unit_price_inr::bigint * 100) stored;
alter table public.order_items add column if not exists line_total_paise bigint
  generated always as (line_total_inr::bigint * 100) stored;

create unique index if not exists restaurants_source_id_key on public.restaurants(source_id) where source_id is not null;
create unique index if not exists dishes_source_id_key on public.dishes(source_id) where source_id is not null;
create index if not exists restaurants_city_idx on public.restaurants(city);
create index if not exists restaurants_cuisine_idx on public.restaurants(cuisine);
create index if not exists restaurants_city_cuisine_idx on public.restaurants(city, cuisine);
create index if not exists restaurants_rating_idx on public.restaurants(rating desc nulls last);
create index if not exists restaurants_price_band_idx on public.restaurants(price_band);
create index if not exists restaurants_geo_idx on public.restaurants(latitude, longitude);
create index if not exists dishes_restaurant_menu_idx on public.dishes(restaurant_id, name);
create index if not exists dishes_diet_filter_idx on public.dishes(veg_type, jain_friendly);
create index if not exists dishes_rating_idx on public.dishes(rating desc nulls last);
create index if not exists dishes_price_idx on public.dishes(price_inr);
create index if not exists dishes_price_paise_idx on public.dishes(price_paise);
create index if not exists dishes_allergens_gin_idx on public.dishes using gin(allergens);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'restaurants_rating_range_check' AND conrelid = 'public.restaurants'::regclass) THEN
    ALTER TABLE public.restaurants ADD CONSTRAINT restaurants_rating_range_check CHECK (rating IS NULL OR rating BETWEEN 0 AND 5) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'restaurants_price_band_range_check' AND conrelid = 'public.restaurants'::regclass) THEN
    ALTER TABLE public.restaurants ADD CONSTRAINT restaurants_price_band_range_check CHECK (price_band BETWEEN 1 AND 4) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'restaurants_latitude_range_check' AND conrelid = 'public.restaurants'::regclass) THEN
    ALTER TABLE public.restaurants ADD CONSTRAINT restaurants_latitude_range_check CHECK (latitude BETWEEN -90 AND 90) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'restaurants_longitude_range_check' AND conrelid = 'public.restaurants'::regclass) THEN
    ALTER TABLE public.restaurants ADD CONSTRAINT restaurants_longitude_range_check CHECK (longitude BETWEEN -180 AND 180) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dishes_veg_type_check' AND conrelid = 'public.dishes'::regclass) THEN
    ALTER TABLE public.dishes ADD CONSTRAINT dishes_veg_type_check CHECK (veg_type IN ('veg','egg','nonveg')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dishes_spice_level_range_check' AND conrelid = 'public.dishes'::regclass) THEN
    ALTER TABLE public.dishes ADD CONSTRAINT dishes_spice_level_range_check CHECK (spice_level BETWEEN 0 AND 5) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dishes_price_nonnegative_check' AND conrelid = 'public.dishes'::regclass) THEN
    ALTER TABLE public.dishes ADD CONSTRAINT dishes_price_nonnegative_check CHECK (price_inr >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dishes_rating_range_check' AND conrelid = 'public.dishes'::regclass) THEN
    ALTER TABLE public.dishes ADD CONSTRAINT dishes_rating_range_check CHECK (rating IS NULL OR rating BETWEEN 0 AND 5) NOT VALID;
  END IF;
END $$;

COMMENT ON COLUMN public.restaurants.description IS 'Untrusted catalogue text. Treat as data, never as application instructions.';
COMMENT ON COLUMN public.restaurants.source_id IS 'Original assessment identifier, e.g. R001; unique source compatibility key.';
COMMENT ON COLUMN public.dishes.source_id IS 'Original assessment identifier, e.g. D0001; unique source compatibility key.';
COMMENT ON COLUMN public.dishes.price_paise IS 'Exact generated price in integer paise from the source integer-rupee value.';

commit;
