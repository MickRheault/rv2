-- Migration: Create Tours, Tour Prices, Tour Extras, Tour Leads, RLS, and save_tour_with_pricing RPC
-- Spec: docs/specs/2026-12-27-tours-on-shop-page-spec.md
-- ADR: docs/adr/0023-tours-separate-entity-verbatim-tour-prices.md

-- ============================================================================
-- 1. public.tours
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.tours (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id         UUID NOT NULL REFERENCES public.rental_shops(id) ON DELETE CASCADE,
  slug            TEXT NOT NULL UNIQUE
    CHECK (char_length(btrim(slug)) > 0 AND slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  name            TEXT NOT NULL CHECK (char_length(btrim(name)) > 0),
  summary         TEXT NULL,
  description     TEXT NULL,
  status          TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'unavailable')),
  source_url      TEXT NULL CHECK (source_url IS NULL OR source_url ~* '^https?://'),
  source_name     TEXT NULL,
  bike_included   BOOLEAN NULL,
  tour_type       TEXT NULL CHECK (tour_type IS NULL OR tour_type IN ('guided', 'self_guided', 'rider_training')),
  riding          TEXT NULL CHECK (riding IS NULL OR riding IN ('on_road', 'off_road', 'mixed')),
  style           TEXT NULL CHECK (style IS NULL OR style IN ('day_trip', 'multi_day', 'loop', 'enduro', 'scooter')),
  duration_days   INTEGER NULL CHECK (duration_days IS NULL OR duration_days > 0),
  duration_nights INTEGER NULL CHECK (duration_nights IS NULL OR duration_nights >= 0),
  duration_hours  INTEGER NULL CHECK (duration_hours IS NULL OR duration_hours > 0),
  duration_text   TEXT NULL,
  distance_km     NUMERIC(8,2) NULL CHECK (distance_km IS NULL OR distance_km > 0),
  group_min       INTEGER NULL CHECK (group_min IS NULL OR group_min > 0),
  group_max       INTEGER NULL CHECK (group_max IS NULL OR group_max > 0),
  difficulty      SMALLINT NULL CHECK (difficulty IS NULL OR difficulty BETWEEN 1 AND 5),
  languages       TEXT[] NOT NULL DEFAULT '{}',
  start_city_id   UUID NULL REFERENCES public.cities(id) ON DELETE SET NULL,
  end_city_id     UUID NULL REFERENCES public.cities(id) ON DELETE SET NULL,
  best_season     TEXT NULL,
  included        TEXT[] NOT NULL DEFAULT '{}',
  excluded        TEXT[] NOT NULL DEFAULT '{}',
  highlights      TEXT[] NOT NULL DEFAULT '{}',
  itinerary       JSONB NULL CHECK (itinerary IS NULL OR jsonb_typeof(itinerary) = 'array'),
  images          JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(images) = 'array'),
  booking_url     TEXT NULL CHECK (booking_url IS NULL OR booking_url ~* '^https?://'),
  booking_mode    TEXT NOT NULL DEFAULT 'request_form'
    CHECK (booking_mode IN ('request_form', 'outbound_link', 'contact_only')),
  price_note      TEXT NULL,
  last_crawled_at TIMESTAMPTZ NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT tours_group_range_check
    CHECK (group_min IS NULL OR group_max IS NULL OR group_max >= group_min),
  CONSTRAINT tours_active_duration_check
    CHECK (status <> 'active' OR duration_days IS NOT NULL OR duration_hours IS NOT NULL),
  CONSTRAINT tours_outbound_booking_url_check
    CHECK (booking_mode <> 'outbound_link' OR booking_url IS NOT NULL)
);

COMMENT ON TABLE public.tours IS 'First-class Tour entity sold by a Rental Shop (ADR 0023).';

CREATE INDEX IF NOT EXISTS idx_tours_shop_status_created
  ON public.tours (shop_id, status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_tours_status
  ON public.tours (status);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tours_shop_normalized_name
  ON public.tours (shop_id, lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))));

CREATE OR REPLACE FUNCTION public.tours_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.slug := lower(btrim(NEW.slug));
  NEW.name := btrim(regexp_replace(NEW.name, '\s+', ' ', 'g'));

  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tours_before_write ON public.tours;
CREATE TRIGGER trg_tours_before_write
  BEFORE INSERT OR UPDATE ON public.tours
  FOR EACH ROW
  EXECUTE FUNCTION public.tours_before_write();

-- ============================================================================
-- 2. public.tour_prices
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.tour_prices (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tour_id        UUID NOT NULL REFERENCES public.tours(id) ON DELETE CASCADE,
  label          TEXT NOT NULL CHECK (char_length(btrim(label)) > 0),
  amount         NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  currency       CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  basis          TEXT NOT NULL DEFAULT 'unknown'
    CHECK (basis IN ('rental_included', 'own_bike', 'pillion', 'support_vehicle', 'extra', 'unknown')),
  unit           TEXT NOT NULL
    CHECK (unit IN ('per_person', 'per_rider', 'per_group', 'per_day')),
  is_from        BOOLEAN NOT NULL DEFAULT false,
  bike_model     TEXT NULL,
  riders_min     INTEGER NULL CHECK (riders_min IS NULL OR riders_min > 0),
  riders_max     INTEGER NULL CHECK (riders_max IS NULL OR riders_max > 0),
  room           TEXT NOT NULL DEFAULT 'na'
    CHECK (room IN ('single_shared', 'single_private', 'twin_shared', 'na')),
  supplier_label TEXT NULL,
  source_text    TEXT NULL,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT tour_prices_riders_range_check
    CHECK (riders_min IS NULL OR riders_max IS NULL OR riders_max >= riders_min)
);

COMMENT ON TABLE public.tour_prices IS 'Verbatim Tour Price rows for a Tour (ADR 0023).';

CREATE INDEX IF NOT EXISTS idx_tour_prices_tour_sort
  ON public.tour_prices (tour_id, sort_order ASC, amount ASC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tour_prices_single_from_rental_included
  ON public.tour_prices (tour_id)
  WHERE is_from = true AND basis = 'rental_included';

CREATE OR REPLACE FUNCTION public.tour_child_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tour_prices_updated_at ON public.tour_prices;
CREATE TRIGGER trg_tour_prices_updated_at
  BEFORE UPDATE ON public.tour_prices
  FOR EACH ROW
  EXECUTE FUNCTION public.tour_child_set_updated_at();

-- ============================================================================
-- 3. public.tour_extras
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.tour_extras (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tour_id    UUID NOT NULL REFERENCES public.tours(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (char_length(btrim(name)) > 0),
  amount     NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  currency   CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  unit       TEXT NOT NULL CHECK (unit IN ('per_day', 'total', 'per_person')),
  note       TEXT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.tour_extras IS 'Optional add-ons/extras for a Tour.';

CREATE INDEX IF NOT EXISTS idx_tour_extras_tour_sort
  ON public.tour_extras (tour_id, sort_order ASC);

DROP TRIGGER IF EXISTS trg_tour_extras_updated_at ON public.tour_extras;
CREATE TRIGGER trg_tour_extras_updated_at
  BEFORE UPDATE ON public.tour_extras
  FOR EACH ROW
  EXECUTE FUNCTION public.tour_child_set_updated_at();

-- ============================================================================
-- 4. public.tour_leads
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.tour_leads (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tour_id             UUID NULL REFERENCES public.tours(id) ON DELETE SET NULL,
  shop_id             UUID NOT NULL REFERENCES public.rental_shops(id) ON DELETE CASCADE,
  tour_name_snapshot  TEXT NOT NULL CHECK (char_length(btrim(tour_name_snapshot)) > 0),
  requested_date      DATE NOT NULL,
  riders              SMALLINT NOT NULL CHECK (riders BETWEEN 1 AND 20),
  name                TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  email               TEXT NOT NULL CHECK (char_length(btrim(email)) <= 254 AND email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone               TEXT NULL CHECK (phone IS NULL OR char_length(phone) <= 40),
  message             TEXT NULL CHECK (message IS NULL OR char_length(message) <= 2000),
  status              TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'contacted', 'quoted', 'won', 'lost')),
  source_page         TEXT NOT NULL,
  consented           BOOLEAN NOT NULL CHECK (consented = true),
  ip_hash             TEXT NOT NULL,
  user_agent          TEXT NULL,
  admin_notes         TEXT NULL,
  notification_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (notification_status IN ('pending', 'sent', 'failed', 'skipped')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.tour_leads IS 'Dated rider booking/quote requests (Tour Leads) submitted through GMR.';

CREATE INDEX IF NOT EXISTS idx_tour_leads_shop_created
  ON public.tour_leads (shop_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tour_leads_status_created
  ON public.tour_leads (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tour_leads_tour_created
  ON public.tour_leads (tour_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tour_leads_dedupe_lookup
  ON public.tour_leads (tour_id, lower(btrim(email)), requested_date, created_at DESC);

DROP TRIGGER IF EXISTS trg_tour_leads_updated_at ON public.tour_leads;
CREATE TRIGGER trg_tour_leads_updated_at
  BEFORE UPDATE ON public.tour_leads
  FOR EACH ROW
  EXECUTE FUNCTION public.tour_child_set_updated_at();

-- ============================================================================
-- 4.1 Atomic Tour Lead Submission & Duplicate Suppression RPC
--     Serializes concurrent submissions for the same (tour_id, email, requested_date)
--     using a transaction-scoped advisory lock so simultaneous submits cannot both
--     insert and double-notify Discord.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.submit_tour_lead(
  p_lead JSONB,
  p_dedupe_window_seconds INTEGER DEFAULT 600
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tour_id UUID;
  v_shop_id UUID;
  v_requested_date DATE;
  v_email TEXT;
  v_normalized_email TEXT;
  v_dedupe_key TEXT;
  v_existing_id UUID;
  v_inserted_id UUID;
  v_window_secs INTEGER := GREATEST(COALESCE(p_dedupe_window_seconds, 600), 1);
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Unauthorized: service_role required';
  END IF;

  IF p_lead IS NULL OR jsonb_typeof(p_lead) <> 'object' THEN
    RAISE EXCEPTION 'p_lead must be a JSON object';
  END IF;

  v_tour_id := (p_lead->>'tour_id')::UUID;
  v_shop_id := (p_lead->>'shop_id')::UUID;
  v_requested_date := (p_lead->>'requested_date')::DATE;
  v_email := btrim(COALESCE(p_lead->>'email', ''));
  v_normalized_email := lower(v_email);

  IF v_tour_id IS NULL OR v_shop_id IS NULL OR v_requested_date IS NULL OR v_normalized_email = '' THEN
    RAISE EXCEPTION 'tour_id, shop_id, requested_date, and email are required';
  END IF;

  -- Serialize concurrent requests for the same (tour_id, normalized_email, requested_date)
  v_dedupe_key := v_tour_id::TEXT || '|' || v_normalized_email || '|' || v_requested_date::TEXT;
  PERFORM pg_advisory_xact_lock(hashtext(v_dedupe_key));

  SELECT tl.id
    INTO v_existing_id
    FROM public.tour_leads tl
   WHERE tl.tour_id = v_tour_id
     AND lower(btrim(tl.email)) = v_normalized_email
     AND tl.requested_date = v_requested_date
     AND tl.created_at >= now() - make_interval(secs => v_window_secs)
   ORDER BY tl.created_at DESC
   LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'inserted', false,
      'duplicate', true,
      'id', v_existing_id
    );
  END IF;

  INSERT INTO public.tour_leads (
    tour_id,
    shop_id,
    tour_name_snapshot,
    requested_date,
    riders,
    name,
    email,
    phone,
    message,
    status,
    source_page,
    consented,
    ip_hash,
    user_agent,
    notification_status
  )
  VALUES (
    v_tour_id,
    v_shop_id,
    btrim(p_lead->>'tour_name_snapshot'),
    v_requested_date,
    (p_lead->>'riders')::SMALLINT,
    btrim(p_lead->>'name'),
    v_email,
    NULLIF(btrim(COALESCE(p_lead->>'phone', '')), ''),
    NULLIF(btrim(COALESCE(p_lead->>'message', '')), ''),
    COALESCE(NULLIF(p_lead->>'status', ''), 'new'),
    btrim(p_lead->>'source_page'),
    COALESCE((p_lead->>'consented')::BOOLEAN, false),
    btrim(p_lead->>'ip_hash'),
    NULLIF(p_lead->>'user_agent', ''),
    COALESCE(NULLIF(p_lead->>'notification_status', ''), 'pending')
  )
  RETURNING id INTO v_inserted_id;

  RETURN jsonb_build_object(
    'inserted', true,
    'duplicate', false,
    'id', v_inserted_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_tour_lead(JSONB, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_tour_lead(JSONB, INTEGER) TO service_role;

-- ============================================================================
-- 5. Atomic Write RPC: public.save_tour_with_pricing
-- ============================================================================
CREATE OR REPLACE FUNCTION public.save_tour_with_pricing(
  p_tour JSONB,
  p_prices JSONB DEFAULT NULL,
  p_extras JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_tour_id UUID;
  v_shop_id UUID;
  v_expected_updated_at TIMESTAMPTZ;
  v_is_update BOOLEAN := false;
  v_existing_row public.tours%ROWTYPE;
  v_price JSONB;
  v_extra JSONB;
  v_idx INT;
  v_tour_row public.tours%ROWTYPE;
  v_prices_json JSONB;
  v_extras_json JSONB;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin or service_role required';
  END IF;

  IF p_tour IS NULL OR jsonb_typeof(p_tour) <> 'object' THEN
    RAISE EXCEPTION 'p_tour must be a JSON object';
  END IF;

  v_tour_id := CASE
    WHEN p_tour ? 'id' AND NULLIF(btrim(COALESCE(p_tour->>'id', '')), '') IS NOT NULL
      THEN (p_tour->>'id')::UUID
    ELSE NULL
  END;

  v_shop_id := CASE
    WHEN p_tour ? 'shop_id' AND NULLIF(btrim(COALESCE(p_tour->>'shop_id', '')), '') IS NOT NULL
      THEN (p_tour->>'shop_id')::UUID
    ELSE NULL
  END;

  v_expected_updated_at := CASE
    WHEN p_tour ? 'expected_updated_at' AND NULLIF(btrim(COALESCE(p_tour->>'expected_updated_at', '')), '') IS NOT NULL
      THEN (p_tour->>'expected_updated_at')::TIMESTAMPTZ
    ELSE NULL
  END;

  -- When an id is provided, require a matching existing row (and matching shop_id when supplied)
  -- so a missing update target can never silently become an insert or cross-shop write.
  IF v_tour_id IS NOT NULL THEN
    SELECT *
      INTO v_existing_row
      FROM public.tours
     WHERE id = v_tour_id
     FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Tour % not found for update', v_tour_id
        USING ERRCODE = 'P0002';
    END IF;

    IF v_shop_id IS NOT NULL AND v_existing_row.shop_id <> v_shop_id THEN
      RAISE EXCEPTION 'Tour % does not belong to shop %', v_tour_id, v_shop_id
        USING ERRCODE = '42501';
    END IF;

    IF v_expected_updated_at IS NOT NULL AND v_existing_row.updated_at IS DISTINCT FROM v_expected_updated_at THEN
      RAISE EXCEPTION 'Stale tour write for %: expected updated_at %, found %',
        v_tour_id, v_expected_updated_at, v_existing_row.updated_at
        USING ERRCODE = '40001';
    END IF;

    v_is_update := true;
  END IF;

  IF NOT v_is_update THEN
    IF v_shop_id IS NULL THEN
      RAISE EXCEPTION 'shop_id is required when creating a tour';
    END IF;

    INSERT INTO public.tours (
      id,
      shop_id,
      slug,
      name,
      summary,
      description,
      status,
      source_url,
      source_name,
      bike_included,
      tour_type,
      riding,
      style,
      duration_days,
      duration_nights,
      duration_hours,
      duration_text,
      distance_km,
      group_min,
      group_max,
      difficulty,
      languages,
      start_city_id,
      end_city_id,
      best_season,
      included,
      excluded,
      highlights,
      itinerary,
      images,
      booking_url,
      booking_mode,
      price_note,
      last_crawled_at
    )
    VALUES (
      COALESCE(v_tour_id, gen_random_uuid()),
      v_shop_id,
      p_tour->>'slug',
      p_tour->>'name',
      NULLIF(p_tour->>'summary', ''),
      NULLIF(p_tour->>'description', ''),
      COALESCE(NULLIF(p_tour->>'status', ''), 'draft'),
      NULLIF(p_tour->>'source_url', ''),
      NULLIF(p_tour->>'source_name', ''),
      CASE WHEN p_tour ? 'bike_included' AND jsonb_typeof(p_tour->'bike_included') = 'boolean'
        THEN (p_tour->>'bike_included')::BOOLEAN ELSE NULL END,
      NULLIF(p_tour->>'tour_type', ''),
      NULLIF(p_tour->>'riding', ''),
      NULLIF(p_tour->>'style', ''),
      CASE WHEN p_tour ? 'duration_days' AND jsonb_typeof(p_tour->'duration_days') = 'number'
        THEN (p_tour->>'duration_days')::INTEGER ELSE NULL END,
      CASE WHEN p_tour ? 'duration_nights' AND jsonb_typeof(p_tour->'duration_nights') = 'number'
        THEN (p_tour->>'duration_nights')::INTEGER ELSE NULL END,
      CASE WHEN p_tour ? 'duration_hours' AND jsonb_typeof(p_tour->'duration_hours') = 'number'
        THEN (p_tour->>'duration_hours')::INTEGER ELSE NULL END,
      NULLIF(p_tour->>'duration_text', ''),
      CASE WHEN p_tour ? 'distance_km' AND jsonb_typeof(p_tour->'distance_km') = 'number'
        THEN (p_tour->>'distance_km')::NUMERIC(8,2) ELSE NULL END,
      CASE WHEN p_tour ? 'group_min' AND jsonb_typeof(p_tour->'group_min') = 'number'
        THEN (p_tour->>'group_min')::INTEGER ELSE NULL END,
      CASE WHEN p_tour ? 'group_max' AND jsonb_typeof(p_tour->'group_max') = 'number'
        THEN (p_tour->>'group_max')::INTEGER ELSE NULL END,
      CASE WHEN p_tour ? 'difficulty' AND jsonb_typeof(p_tour->'difficulty') = 'number'
        THEN (p_tour->>'difficulty')::SMALLINT ELSE NULL END,
      CASE WHEN p_tour ? 'languages' AND jsonb_typeof(p_tour->'languages') = 'array'
        THEN ARRAY(SELECT jsonb_array_elements_text(p_tour->'languages')) ELSE '{}'::TEXT[] END,
      CASE WHEN p_tour ? 'start_city_id' AND NULLIF(p_tour->>'start_city_id', '') IS NOT NULL
        THEN (p_tour->>'start_city_id')::UUID ELSE NULL END,
      CASE WHEN p_tour ? 'end_city_id' AND NULLIF(p_tour->>'end_city_id', '') IS NOT NULL
        THEN (p_tour->>'end_city_id')::UUID ELSE NULL END,
      NULLIF(p_tour->>'best_season', ''),
      CASE WHEN p_tour ? 'included' AND jsonb_typeof(p_tour->'included') = 'array'
        THEN ARRAY(SELECT jsonb_array_elements_text(p_tour->'included')) ELSE '{}'::TEXT[] END,
      CASE WHEN p_tour ? 'excluded' AND jsonb_typeof(p_tour->'excluded') = 'array'
        THEN ARRAY(SELECT jsonb_array_elements_text(p_tour->'excluded')) ELSE '{}'::TEXT[] END,
      CASE WHEN p_tour ? 'highlights' AND jsonb_typeof(p_tour->'highlights') = 'array'
        THEN ARRAY(SELECT jsonb_array_elements_text(p_tour->'highlights')) ELSE '{}'::TEXT[] END,
      CASE WHEN p_tour ? 'itinerary' AND jsonb_typeof(p_tour->'itinerary') = 'array'
        THEN p_tour->'itinerary' ELSE NULL END,
      CASE WHEN p_tour ? 'images' AND jsonb_typeof(p_tour->'images') = 'array'
        THEN p_tour->'images' ELSE '[]'::JSONB END,
      NULLIF(p_tour->>'booking_url', ''),
      COALESCE(NULLIF(p_tour->>'booking_mode', ''), 'request_form'),
      NULLIF(p_tour->>'price_note', ''),
      CASE WHEN p_tour ? 'last_crawled_at' AND NULLIF(p_tour->>'last_crawled_at', '') IS NOT NULL
        THEN (p_tour->>'last_crawled_at')::TIMESTAMPTZ ELSE NULL END
    )
    RETURNING * INTO v_tour_row;

    v_tour_id := v_tour_row.id;
  ELSE
    UPDATE public.tours
    SET
      slug = CASE WHEN p_tour ? 'slug' AND NULLIF(p_tour->>'slug', '') IS NOT NULL THEN p_tour->>'slug' ELSE slug END,
      name = CASE WHEN p_tour ? 'name' AND NULLIF(p_tour->>'name', '') IS NOT NULL THEN p_tour->>'name' ELSE name END,
      summary = CASE WHEN p_tour ? 'summary' THEN NULLIF(p_tour->>'summary', '') ELSE summary END,
      description = CASE WHEN p_tour ? 'description' THEN NULLIF(p_tour->>'description', '') ELSE description END,
      status = CASE WHEN p_tour ? 'status' AND NULLIF(p_tour->>'status', '') IS NOT NULL THEN p_tour->>'status' ELSE status END,
      source_url = CASE WHEN p_tour ? 'source_url' THEN NULLIF(p_tour->>'source_url', '') ELSE source_url END,
      source_name = CASE WHEN p_tour ? 'source_name' THEN NULLIF(p_tour->>'source_name', '') ELSE source_name END,
      bike_included = CASE
        WHEN NOT (p_tour ? 'bike_included') THEN bike_included
        WHEN jsonb_typeof(p_tour->'bike_included') = 'boolean' THEN (p_tour->>'bike_included')::BOOLEAN
        ELSE NULL
      END,
      tour_type = CASE WHEN p_tour ? 'tour_type' THEN NULLIF(p_tour->>'tour_type', '') ELSE tour_type END,
      riding = CASE WHEN p_tour ? 'riding' THEN NULLIF(p_tour->>'riding', '') ELSE riding END,
      style = CASE WHEN p_tour ? 'style' THEN NULLIF(p_tour->>'style', '') ELSE style END,
      duration_days = CASE
        WHEN NOT (p_tour ? 'duration_days') THEN duration_days
        WHEN jsonb_typeof(p_tour->'duration_days') = 'number' THEN (p_tour->>'duration_days')::INTEGER
        ELSE NULL
      END,
      duration_nights = CASE
        WHEN NOT (p_tour ? 'duration_nights') THEN duration_nights
        WHEN jsonb_typeof(p_tour->'duration_nights') = 'number' THEN (p_tour->>'duration_nights')::INTEGER
        ELSE NULL
      END,
      duration_hours = CASE
        WHEN NOT (p_tour ? 'duration_hours') THEN duration_hours
        WHEN jsonb_typeof(p_tour->'duration_hours') = 'number' THEN (p_tour->>'duration_hours')::INTEGER
        ELSE NULL
      END,
      duration_text = CASE WHEN p_tour ? 'duration_text' THEN NULLIF(p_tour->>'duration_text', '') ELSE duration_text END,
      distance_km = CASE
        WHEN NOT (p_tour ? 'distance_km') THEN distance_km
        WHEN jsonb_typeof(p_tour->'distance_km') = 'number' THEN (p_tour->>'distance_km')::NUMERIC(8,2)
        ELSE NULL
      END,
      group_min = CASE
        WHEN NOT (p_tour ? 'group_min') THEN group_min
        WHEN jsonb_typeof(p_tour->'group_min') = 'number' THEN (p_tour->>'group_min')::INTEGER
        ELSE NULL
      END,
      group_max = CASE
        WHEN NOT (p_tour ? 'group_max') THEN group_max
        WHEN jsonb_typeof(p_tour->'group_max') = 'number' THEN (p_tour->>'group_max')::INTEGER
        ELSE NULL
      END,
      difficulty = CASE
        WHEN NOT (p_tour ? 'difficulty') THEN difficulty
        WHEN jsonb_typeof(p_tour->'difficulty') = 'number' THEN (p_tour->>'difficulty')::SMALLINT
        ELSE NULL
      END,
      languages = CASE
        WHEN NOT (p_tour ? 'languages') THEN languages
        WHEN jsonb_typeof(p_tour->'languages') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_tour->'languages'))
        ELSE '{}'::TEXT[]
      END,
      start_city_id = CASE
        WHEN NOT (p_tour ? 'start_city_id') THEN start_city_id
        WHEN NULLIF(p_tour->>'start_city_id', '') IS NOT NULL THEN (p_tour->>'start_city_id')::UUID
        ELSE NULL
      END,
      end_city_id = CASE
        WHEN NOT (p_tour ? 'end_city_id') THEN end_city_id
        WHEN NULLIF(p_tour->>'end_city_id', '') IS NOT NULL THEN (p_tour->>'end_city_id')::UUID
        ELSE NULL
      END,
      best_season = CASE WHEN p_tour ? 'best_season' THEN NULLIF(p_tour->>'best_season', '') ELSE best_season END,
      included = CASE
        WHEN NOT (p_tour ? 'included') THEN included
        WHEN jsonb_typeof(p_tour->'included') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_tour->'included'))
        ELSE '{}'::TEXT[]
      END,
      excluded = CASE
        WHEN NOT (p_tour ? 'excluded') THEN excluded
        WHEN jsonb_typeof(p_tour->'excluded') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_tour->'excluded'))
        ELSE '{}'::TEXT[]
      END,
      highlights = CASE
        WHEN NOT (p_tour ? 'highlights') THEN highlights
        WHEN jsonb_typeof(p_tour->'highlights') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p_tour->'highlights'))
        ELSE '{}'::TEXT[]
      END,
      itinerary = CASE
        WHEN NOT (p_tour ? 'itinerary') THEN itinerary
        WHEN jsonb_typeof(p_tour->'itinerary') = 'array' THEN p_tour->'itinerary'
        ELSE NULL
      END,
      images = CASE
        WHEN NOT (p_tour ? 'images') THEN images
        WHEN jsonb_typeof(p_tour->'images') = 'array' THEN p_tour->'images'
        ELSE '[]'::JSONB
      END,
      booking_url = CASE WHEN p_tour ? 'booking_url' THEN NULLIF(p_tour->>'booking_url', '') ELSE booking_url END,
      booking_mode = CASE WHEN p_tour ? 'booking_mode' AND NULLIF(p_tour->>'booking_mode', '') IS NOT NULL THEN p_tour->>'booking_mode' ELSE booking_mode END,
      price_note = CASE WHEN p_tour ? 'price_note' THEN NULLIF(p_tour->>'price_note', '') ELSE price_note END,
      last_crawled_at = CASE
        WHEN NOT (p_tour ? 'last_crawled_at') THEN last_crawled_at
        WHEN NULLIF(p_tour->>'last_crawled_at', '') IS NOT NULL THEN (p_tour->>'last_crawled_at')::TIMESTAMPTZ
        ELSE NULL
      END
    WHERE id = v_tour_id
      AND (v_shop_id IS NULL OR shop_id = v_shop_id)
    RETURNING * INTO v_tour_row;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Tour % not found for shop %', v_tour_id, v_shop_id
        USING ERRCODE = 'P0002';
    END IF;
  END IF;

  IF p_prices IS NOT NULL THEN
    IF jsonb_typeof(p_prices) <> 'array' THEN
      RAISE EXCEPTION 'p_prices must be a JSON array when provided';
    END IF;

    DELETE FROM public.tour_prices WHERE tour_id = v_tour_id;

    v_idx := 0;
    FOR v_price IN SELECT * FROM jsonb_array_elements(p_prices)
    LOOP
      INSERT INTO public.tour_prices (
        tour_id,
        label,
        amount,
        currency,
        basis,
        unit,
        is_from,
        bike_model,
        riders_min,
        riders_max,
        room,
        supplier_label,
        source_text,
        sort_order
      )
      VALUES (
        v_tour_id,
        btrim(v_price->>'label'),
        (v_price->>'amount')::NUMERIC(12,2),
        UPPER(btrim(v_price->>'currency')),
        COALESCE(NULLIF(v_price->>'basis', ''), 'unknown'),
        v_price->>'unit',
        COALESCE((v_price->>'is_from')::BOOLEAN, false),
        NULLIF(v_price->>'bike_model', ''),
        CASE WHEN v_price ? 'riders_min' AND jsonb_typeof(v_price->'riders_min') = 'number'
          THEN (v_price->>'riders_min')::INTEGER ELSE NULL END,
        CASE WHEN v_price ? 'riders_max' AND jsonb_typeof(v_price->'riders_max') = 'number'
          THEN (v_price->>'riders_max')::INTEGER ELSE NULL END,
        COALESCE(NULLIF(v_price->>'room', ''), 'na'),
        NULLIF(v_price->>'supplier_label', ''),
        NULLIF(v_price->>'source_text', ''),
        COALESCE(
          CASE WHEN v_price ? 'sort_order' AND jsonb_typeof(v_price->'sort_order') = 'number'
            THEN (v_price->>'sort_order')::INTEGER ELSE NULL END,
          v_idx
        )
      );
      v_idx := v_idx + 1;
    END LOOP;
  END IF;

  IF p_extras IS NOT NULL THEN
    IF jsonb_typeof(p_extras) <> 'array' THEN
      RAISE EXCEPTION 'p_extras must be a JSON array when provided';
    END IF;

    DELETE FROM public.tour_extras WHERE tour_id = v_tour_id;

    v_idx := 0;
    FOR v_extra IN SELECT * FROM jsonb_array_elements(p_extras)
    LOOP
      INSERT INTO public.tour_extras (
        tour_id,
        name,
        amount,
        currency,
        unit,
        note,
        sort_order
      )
      VALUES (
        v_tour_id,
        btrim(v_extra->>'name'),
        (v_extra->>'amount')::NUMERIC(12,2),
        UPPER(btrim(v_extra->>'currency')),
        v_extra->>'unit',
        NULLIF(v_extra->>'note', ''),
        COALESCE(
          CASE WHEN v_extra ? 'sort_order' AND jsonb_typeof(v_extra->'sort_order') = 'number'
            THEN (v_extra->>'sort_order')::INTEGER ELSE NULL END,
          v_idx
        )
      );
      v_idx := v_idx + 1;
    END LOOP;
  END IF;

  SELECT COALESCE(jsonb_agg(tp ORDER BY tp.sort_order ASC, tp.amount ASC), '[]'::JSONB)
    INTO v_prices_json
    FROM public.tour_prices tp
   WHERE tp.tour_id = v_tour_id;

  SELECT COALESCE(jsonb_agg(te ORDER BY te.sort_order ASC), '[]'::JSONB)
    INTO v_extras_json
    FROM public.tour_extras te
   WHERE te.tour_id = v_tour_id;

  RETURN to_jsonb(v_tour_row) || jsonb_build_object(
    'tour_prices', v_prices_json,
    'tour_extras', v_extras_json
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_tour_with_pricing(JSONB, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_tour_with_pricing(JSONB, JSONB, JSONB) TO authenticated, service_role;

-- ============================================================================
-- 6. Row Level Security & Grants
-- ============================================================================

-- Single non-recursive public visibility predicate shared by tours, tour_prices,
-- and tour_extras policies. Runs SECURITY DEFINER with search_path pinned so
-- PostgreSQL never triggers cyclic RLS policy expansion between parent and child
-- tables, and enforces the active-shop business_status rule in SQL.
CREATE OR REPLACE FUNCTION public.is_tour_publicly_visible(p_tour_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.tours t
      JOIN public.rental_shops rs ON rs.id = t.shop_id
      JOIN public.business_statuses bs ON bs.id = rs.business_status_id
     WHERE t.id = p_tour_id
       AND lower(btrim(COALESCE(bs.status_code, ''))) IN ('operational', 'active')
       AND t.status = 'active'
       AND (t.duration_days IS NOT NULL OR t.duration_hours IS NOT NULL)
       AND (
         EXISTS (
           SELECT 1
             FROM public.tour_prices tp
            WHERE tp.tour_id = t.id
              AND tp.amount > 0
              AND tp.currency ~ '^[A-Z]{3}$'
         )
         OR (t.price_note IS NOT NULL AND char_length(btrim(t.price_note)) > 0)
         OR t.booking_mode = 'contact_only'
       )
  );
$$;

REVOKE ALL ON FUNCTION public.is_tour_publicly_visible(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_tour_publicly_visible(UUID) TO anon, authenticated, service_role;

-- 6.1 public.tours
ALTER TABLE public.tours ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.tours FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tours TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.tours TO authenticated;
GRANT ALL ON public.tours TO service_role;

DROP POLICY IF EXISTS "Public can read display-eligible tours" ON public.tours;
CREATE POLICY "Public can read display-eligible tours"
  ON public.tours
  FOR SELECT
  TO anon, authenticated
  USING (public.is_tour_publicly_visible(id));

DROP POLICY IF EXISTS "Admins can read all tours" ON public.tours;
CREATE POLICY "Admins can read all tours"
  ON public.tours
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins can insert tours" ON public.tours;
CREATE POLICY "Admins can insert tours"
  ON public.tours
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update tours" ON public.tours;
CREATE POLICY "Admins can update tours"
  ON public.tours
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete tours" ON public.tours;
CREATE POLICY "Admins can delete tours"
  ON public.tours
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- 6.2 public.tour_prices
ALTER TABLE public.tour_prices ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.tour_prices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tour_prices TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.tour_prices TO authenticated;
GRANT ALL ON public.tour_prices TO service_role;

DROP POLICY IF EXISTS "Public can read prices for display-eligible tours" ON public.tour_prices;
CREATE POLICY "Public can read prices for display-eligible tours"
  ON public.tour_prices
  FOR SELECT
  TO anon, authenticated
  USING (public.is_tour_publicly_visible(tour_id));

DROP POLICY IF EXISTS "Admins can read all tour prices" ON public.tour_prices;
CREATE POLICY "Admins can read all tour prices"
  ON public.tour_prices
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins can insert tour prices" ON public.tour_prices;
CREATE POLICY "Admins can insert tour prices"
  ON public.tour_prices
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update tour prices" ON public.tour_prices;
CREATE POLICY "Admins can update tour prices"
  ON public.tour_prices
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete tour prices" ON public.tour_prices;
CREATE POLICY "Admins can delete tour prices"
  ON public.tour_prices
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- 6.3 public.tour_extras
ALTER TABLE public.tour_extras ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.tour_extras FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tour_extras TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.tour_extras TO authenticated;
GRANT ALL ON public.tour_extras TO service_role;

DROP POLICY IF EXISTS "Public can read extras for display-eligible tours" ON public.tour_extras;
CREATE POLICY "Public can read extras for display-eligible tours"
  ON public.tour_extras
  FOR SELECT
  TO anon, authenticated
  USING (public.is_tour_publicly_visible(tour_id));

DROP POLICY IF EXISTS "Admins can read all tour extras" ON public.tour_extras;
CREATE POLICY "Admins can read all tour extras"
  ON public.tour_extras
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins can insert tour extras" ON public.tour_extras;
CREATE POLICY "Admins can insert tour extras"
  ON public.tour_extras
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update tour extras" ON public.tour_extras;
CREATE POLICY "Admins can update tour extras"
  ON public.tour_extras
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete tour extras" ON public.tour_extras;
CREATE POLICY "Admins can delete tour extras"
  ON public.tour_extras
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- 6.4 public.tour_leads (Zero anon access; admin SELECT/UPDATE; service_role ALL)
ALTER TABLE public.tour_leads ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.tour_leads FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.tour_leads TO authenticated;
GRANT ALL ON public.tour_leads TO service_role;

DROP POLICY IF EXISTS "Admins can read all tour leads" ON public.tour_leads;
CREATE POLICY "Admins can read all tour leads"
  ON public.tour_leads
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins can update tour leads" ON public.tour_leads;
CREATE POLICY "Admins can update tour leads"
  ON public.tour_leads
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
