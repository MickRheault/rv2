-- Migration: Idempotent backfill of legacy public.rental_shop_tours -> public.tours + public.tour_prices
-- Spec: docs/specs/2026-12-27-tours-on-shop-page-spec.md (Section 2)
-- Retains public.rental_shop_tours read-only for a 14-day soak before follow-up cleanup.

DO $$
DECLARE
  v_gs_shop_count INT := 0;
  v_gs_fleet_count INT := 0;
  v_gs_accounting_count INT := 0;
  v_gs_canonical_shop_id UUID;
  v_gs_dup_shop_id UUID;
  v_gs_conflict_count INT := 0;
  v_gs_exact_match_count INT := 0;
  v_gs_rehomed_count INT := 0;
  v_gs_remaining_count INT := 0;
  v_gs_deduped_count INT := 0;
  v_source_count INT := 0;
  v_inserted_tours INT := 0;
  v_active_tours INT := 0;
  v_draft_tours INT := 0;
  v_inserted_prices INT := 0;
  v_skipped_existing INT := 0;

  rec RECORD;
  v_norm_name TEXT;
  v_base_slug TEXT;
  v_candidate_slug TEXT;
  v_suffix INT;

  v_duration_text TEXT;
  v_duration_days INT;
  v_duration_nights INT;
  v_duration_hours INT;
  v_duration_ambiguous BOOLEAN;
  v_days_matches INT;
  v_nights_matches INT;
  v_hours_matches INT;
  v_match TEXT[];

  v_price_text TEXT;
  v_norm_currency CHAR(3);
  v_text_currency CHAR(3);
  v_currency_tokens TEXT[];
  v_unit_match_count INT;
  v_price_amount NUMERIC(12,2);
  v_price_unit TEXT;
  v_price_is_from BOOLEAN;
  v_price_note TEXT;
  v_has_structured_price BOOLEAN;
  v_status TEXT;
  v_new_tour_id UUID;
  v_numbers TEXT[];
  v_raw_number TEXT;
  v_cleaned_price TEXT;
BEGIN
  -- --------------------------------------------------------------------------
  -- 1. Dedupe GS Traveler (FLEET SITE / ACCOUNTING shop pair)
  --    Verify exact shop counts, compare source fields (name, duration_text,
  --    price_text, distance_km, currency), and abort before deleting on any
  --    unexpected difference or count.
  -- --------------------------------------------------------------------------
  SELECT
    count(*),
    count(*) FILTER (WHERE rs.provider_name ILIKE '%FLEET SITE%'),
    count(*) FILTER (WHERE rs.provider_name ILIKE '%ACCOUNTING%')
    INTO v_gs_shop_count, v_gs_fleet_count, v_gs_accounting_count
    FROM public.rental_shops rs
   WHERE rs.provider_name ILIKE '%GS Traveler%'
     AND (rs.provider_name ILIKE '%FLEET SITE%' OR rs.provider_name ILIKE '%ACCOUNTING%');

  IF v_gs_shop_count > 2 OR v_gs_fleet_count > 1 OR v_gs_accounting_count > 1 THEN
    RAISE EXCEPTION 'Aborting GS Traveler dedupe: unexpected shop counts (total=%, fleet=%, accounting=%)',
      v_gs_shop_count, v_gs_fleet_count, v_gs_accounting_count;
  END IF;

  IF v_gs_fleet_count = 1 AND v_gs_accounting_count = 1 THEN
    SELECT rs.id
      INTO v_gs_canonical_shop_id
      FROM public.rental_shops rs
      JOIN public.business_statuses bs ON bs.id = rs.business_status_id
     WHERE rs.provider_name ILIKE '%GS Traveler%'
       AND rs.provider_name ILIKE '%FLEET SITE%'
       AND lower(btrim(COALESCE(bs.status_code, ''))) IN ('operational', 'active');

    IF v_gs_canonical_shop_id IS NULL THEN
      RAISE EXCEPTION 'Aborting GS Traveler dedupe: canonical FLEET SITE shop is not active';
    END IF;

    SELECT rs.id
      INTO v_gs_dup_shop_id
      FROM public.rental_shops rs
     WHERE rs.provider_name ILIKE '%GS Traveler%'
       AND rs.provider_name ILIKE '%ACCOUNTING%'
       AND rs.id <> v_gs_canonical_shop_id;

    IF v_gs_dup_shop_id IS NULL THEN
      RAISE EXCEPTION 'Aborting GS Traveler dedupe: could not resolve distinct ACCOUNTING shop';
    END IF;

    -- Guard 1: Abort if any same-named tour differs in duration_text, price_text, distance_km, or currency
    SELECT count(*)
      INTO v_gs_conflict_count
      FROM public.rental_shop_tours dup
      JOIN public.rental_shop_tours canon
        ON canon.shop_id = v_gs_canonical_shop_id
       AND lower(btrim(regexp_replace(canon.name, '\s+', ' ', 'g'))) =
           lower(btrim(regexp_replace(dup.name, '\s+', ' ', 'g')))
     WHERE dup.shop_id = v_gs_dup_shop_id
       AND (
         NULLIF(btrim(COALESCE(canon.duration_text, '')), '') IS DISTINCT FROM
           NULLIF(btrim(COALESCE(dup.duration_text, '')), '')
         OR NULLIF(btrim(COALESCE(canon.price_text, '')), '') IS DISTINCT FROM
           NULLIF(btrim(COALESCE(dup.price_text, '')), '')
         OR canon.distance_km IS DISTINCT FROM dup.distance_km
         OR (CASE upper(btrim(COALESCE(canon.currency, '')))
               WHEN '€' THEN 'EUR'
               WHEN '$' THEN 'USD'
               WHEN 'US$' THEN 'USD'
               WHEN '฿' THEN 'THB'
               WHEN '£' THEN 'GBP'
               WHEN '₫' THEN 'VND'
               ELSE NULLIF(upper(btrim(COALESCE(canon.currency, ''))), '')
             END) IS DISTINCT FROM
            (CASE upper(btrim(COALESCE(dup.currency, '')))
               WHEN '€' THEN 'EUR'
               WHEN '$' THEN 'USD'
               WHEN 'US$' THEN 'USD'
               WHEN '฿' THEN 'THB'
               WHEN '£' THEN 'GBP'
               WHEN '₫' THEN 'VND'
               ELSE NULLIF(upper(btrim(COALESCE(dup.currency, ''))), '')
             END)
       );

    IF v_gs_conflict_count > 0 THEN
      RAISE EXCEPTION 'Aborting GS Traveler dedupe: % same-named tour(s) differ in duration_text, price_text, distance_km, or currency between duplicate shop % and canonical shop %',
        v_gs_conflict_count, v_gs_dup_shop_id, v_gs_canonical_shop_id;
    END IF;

    -- Guard 2: Verify exact-match duplicate count is within expected bounds before deleting anything
    SELECT count(*)
      INTO v_gs_exact_match_count
      FROM public.rental_shop_tours dup
     WHERE dup.shop_id = v_gs_dup_shop_id
       AND EXISTS (
         SELECT 1
           FROM public.rental_shop_tours canon
          WHERE canon.shop_id = v_gs_canonical_shop_id
            AND lower(btrim(regexp_replace(canon.name, '\s+', ' ', 'g'))) =
                lower(btrim(regexp_replace(dup.name, '\s+', ' ', 'g')))
            AND NULLIF(btrim(COALESCE(canon.duration_text, '')), '') IS NOT DISTINCT FROM
                NULLIF(btrim(COALESCE(dup.duration_text, '')), '')
            AND NULLIF(btrim(COALESCE(canon.price_text, '')), '') IS NOT DISTINCT FROM
                NULLIF(btrim(COALESCE(dup.price_text, '')), '')
            AND canon.distance_km IS NOT DISTINCT FROM dup.distance_km
            AND (CASE upper(btrim(COALESCE(canon.currency, '')))
                   WHEN '€' THEN 'EUR'
                   WHEN '$' THEN 'USD'
                   WHEN 'US$' THEN 'USD'
                   WHEN '฿' THEN 'THB'
                   WHEN '£' THEN 'GBP'
                   WHEN '₫' THEN 'VND'
                   ELSE NULLIF(upper(btrim(COALESCE(canon.currency, ''))), '')
                 END) IS NOT DISTINCT FROM
                (CASE upper(btrim(COALESCE(dup.currency, '')))
                   WHEN '€' THEN 'EUR'
                   WHEN '$' THEN 'USD'
                   WHEN 'US$' THEN 'USD'
                   WHEN '฿' THEN 'THB'
                   WHEN '£' THEN 'GBP'
                   WHEN '₫' THEN 'VND'
                   ELSE NULLIF(upper(btrim(COALESCE(dup.currency, ''))), '')
                 END)
       );

    IF v_gs_exact_match_count > 50 THEN
      RAISE EXCEPTION 'Aborting GS Traveler dedupe: unexpected duplicate row count (%) exceeds safety threshold',
        v_gs_exact_match_count;
    END IF;

    -- Re-home any truly unique tours (name not present on canonical shop)
    UPDATE public.rental_shop_tours dup
       SET shop_id = v_gs_canonical_shop_id
     WHERE dup.shop_id = v_gs_dup_shop_id
       AND NOT EXISTS (
         SELECT 1
           FROM public.rental_shop_tours canon
          WHERE canon.shop_id = v_gs_canonical_shop_id
            AND lower(btrim(regexp_replace(canon.name, '\s+', ' ', 'g'))) =
                lower(btrim(regexp_replace(dup.name, '\s+', ' ', 'g')))
       );
    GET DIAGNOSTICS v_gs_rehomed_count = ROW_COUNT;

    -- Delete ONLY verified field-for-field duplicates on the duplicate shop
    DELETE FROM public.rental_shop_tours dup
     WHERE dup.shop_id = v_gs_dup_shop_id
       AND EXISTS (
         SELECT 1
           FROM public.rental_shop_tours canon
          WHERE canon.shop_id = v_gs_canonical_shop_id
            AND lower(btrim(regexp_replace(canon.name, '\s+', ' ', 'g'))) =
                lower(btrim(regexp_replace(dup.name, '\s+', ' ', 'g')))
            AND NULLIF(btrim(COALESCE(canon.duration_text, '')), '') IS NOT DISTINCT FROM
                NULLIF(btrim(COALESCE(dup.duration_text, '')), '')
            AND NULLIF(btrim(COALESCE(canon.price_text, '')), '') IS NOT DISTINCT FROM
                NULLIF(btrim(COALESCE(dup.price_text, '')), '')
            AND canon.distance_km IS NOT DISTINCT FROM dup.distance_km
            AND (CASE upper(btrim(COALESCE(canon.currency, '')))
                   WHEN '€' THEN 'EUR'
                   WHEN '$' THEN 'USD'
                   WHEN 'US$' THEN 'USD'
                   WHEN '฿' THEN 'THB'
                   WHEN '£' THEN 'GBP'
                   WHEN '₫' THEN 'VND'
                   ELSE NULLIF(upper(btrim(COALESCE(canon.currency, ''))), '')
                 END) IS NOT DISTINCT FROM
                (CASE upper(btrim(COALESCE(dup.currency, '')))
                   WHEN '€' THEN 'EUR'
                   WHEN '$' THEN 'USD'
                   WHEN 'US$' THEN 'USD'
                   WHEN '฿' THEN 'THB'
                   WHEN '£' THEN 'GBP'
                   WHEN '₫' THEN 'VND'
                   ELSE NULLIF(upper(btrim(COALESCE(dup.currency, ''))), '')
                 END)
       );
    GET DIAGNOSTICS v_gs_deduped_count = ROW_COUNT;

    -- Post-check: ensure no unexpected rows remain on duplicate shop
    SELECT count(*)
      INTO v_gs_remaining_count
      FROM public.rental_shop_tours
     WHERE shop_id = v_gs_dup_shop_id;

    IF v_gs_remaining_count > 0 THEN
      RAISE EXCEPTION 'Aborting GS Traveler dedupe: % unexpected row(s) remained on duplicate shop %',
        v_gs_remaining_count, v_gs_dup_shop_id;
    END IF;
  END IF;

  RAISE NOTICE 'GS Traveler dedupe complete: rehomed=%, exact_duplicates_removed=%',
    v_gs_rehomed_count, v_gs_deduped_count;

  -- --------------------------------------------------------------------------
  -- 2-6. Normalize, dedupe per shop, parse duration & price, insert tours/prices
  -- --------------------------------------------------------------------------
  FOR rec IN
    WITH ranked_source AS (
      SELECT
        rst.id,
        rst.shop_id,
        btrim(regexp_replace(rst.name, '\s+', ' ', 'g')) AS norm_name,
        NULLIF(btrim(COALESCE(rst.duration_text, '')), '') AS duration_text,
        rst.distance_km,
        NULLIF(btrim(COALESCE(rst.price_text, '')), '') AS price_text,
        NULLIF(btrim(COALESCE(rst.currency, '')), '') AS raw_currency,
        rst.created_at,
        rs.slug AS shop_slug,
        ROW_NUMBER() OVER (
          PARTITION BY rst.shop_id, lower(btrim(regexp_replace(rst.name, '\s+', ' ', 'g')))
          ORDER BY
            (
              CASE WHEN NULLIF(btrim(COALESCE(rst.price_text, '')), '') IS NOT NULL THEN 1 ELSE 0 END +
              CASE WHEN NULLIF(btrim(COALESCE(rst.duration_text, '')), '') IS NOT NULL THEN 1 ELSE 0 END +
              CASE WHEN rst.distance_km IS NOT NULL AND rst.distance_km > 0 THEN 1 ELSE 0 END
            ) DESC,
            rst.created_at ASC,
            rst.id ASC
        ) AS rn
      FROM public.rental_shop_tours rst
      JOIN public.rental_shops rs ON rs.id = rst.shop_id
      WHERE char_length(btrim(COALESCE(rst.name, ''))) > 0
    )
    SELECT *
      FROM ranked_source
     WHERE rn = 1
     ORDER BY shop_id, created_at ASC, id ASC
  LOOP
    v_source_count := v_source_count + 1;
    v_norm_name := rec.norm_name;

    -- Idempotency: skip if this (shop_id, normalized_name) already migrated
    IF EXISTS (
      SELECT 1
        FROM public.tours t
       WHERE t.shop_id = rec.shop_id
         AND lower(btrim(regexp_replace(t.name, '\s+', ' ', 'g'))) = lower(v_norm_name)
    ) THEN
      v_skipped_existing := v_skipped_existing + 1;
      CONTINUE;
    END IF;

    -- Deterministic slug with -2, -3 collision suffixes
    v_base_slug := lower(regexp_replace(
      regexp_replace(COALESCE(rec.shop_slug, 'shop') || '-' || v_norm_name, '[^a-zA-Z0-9]+', '-', 'g'),
      '(^-+|-+$)',
      '',
      'g'
    ));
    IF v_base_slug = '' THEN
      v_base_slug := 'tour-' || substr(rec.id::TEXT, 1, 8);
    END IF;

    v_candidate_slug := v_base_slug;
    v_suffix := 2;
    WHILE EXISTS (SELECT 1 FROM public.tours WHERE slug = v_candidate_slug) LOOP
      v_candidate_slug := v_base_slug || '-' || v_suffix::TEXT;
      v_suffix := v_suffix + 1;
    END LOOP;

    -- Duration parsing (never invent numbers; reject ranges, fractions, and ambiguous durations)
    v_duration_text := rec.duration_text;
    v_duration_days := NULL;
    v_duration_nights := NULL;
    v_duration_hours := NULL;
    v_duration_ambiguous := false;

    IF v_duration_text IS NOT NULL THEN
      -- Reject fractional numbers (e.g. "1.5 days", "2,5 hours"), numeric ranges
      -- (e.g. "3-5 days", "3–5 days", "3 to 5 days", "3 or 5 days", "1/2 day"),
      -- open-ended durations (e.g. "3+ days"), and multi-option strings (e.g. "3 days or 5 days").
      IF v_duration_text ~ '\d+[.,]\d+'
         OR v_duration_text ~* '\d+\s*(?:[-–—/]|\mto\M|\mor\M)\s*\d+'
         OR v_duration_text ~ '\d+\s*\+'
         OR v_duration_text ~* '\m(?:days?|nights?|hours?|hrs?)\M.*\m(?:to|or)\M.*\m(?:days?|nights?|hours?|hrs?)\M'
      THEN
        v_duration_ambiguous := true;
      END IF;

      IF NOT v_duration_ambiguous THEN
        SELECT count(*)
          INTO v_days_matches
          FROM regexp_matches(v_duration_text, '\m(\d+)\s*days?\M', 'gi');
        SELECT count(*)
          INTO v_nights_matches
          FROM regexp_matches(v_duration_text, '\m(\d+)\s*nights?\M', 'gi');
        SELECT count(*)
          INTO v_hours_matches
          FROM regexp_matches(v_duration_text, '\m(\d+)\s*(?:hours?|hrs?)\M', 'gi');

        IF v_days_matches <= 1 AND v_nights_matches <= 1 AND v_hours_matches <= 1 THEN
          IF v_days_matches = 1 THEN
            v_match := regexp_match(v_duration_text, '\m(\d+)\s*days?\M', 'i');
            IF v_match IS NOT NULL AND (v_match[1])::INT > 0 THEN
              v_duration_days := (v_match[1])::INT;
            END IF;
          ELSIF v_duration_text ~* '(^|[^a-z])full\s+day([^a-z]|$)' THEN
            v_duration_days := 1;
          END IF;

          IF v_nights_matches = 1 THEN
            v_match := regexp_match(v_duration_text, '\m(\d+)\s*nights?\M', 'i');
            IF v_match IS NOT NULL AND (v_match[1])::INT >= 0 THEN
              v_duration_nights := (v_match[1])::INT;
            END IF;
          END IF;

          IF v_hours_matches = 1 THEN
            v_match := regexp_match(v_duration_text, '\m(\d+)\s*(?:hours?|hrs?)\M', 'i');
            IF v_match IS NOT NULL AND (v_match[1])::INT > 0 THEN
              v_duration_hours := (v_match[1])::INT;
            END IF;
          END IF;
        END IF;
      END IF;
    END IF;

    -- Currency normalization
    v_norm_currency := NULL;
    IF rec.raw_currency IS NOT NULL THEN
      CASE upper(btrim(rec.raw_currency))
        WHEN '€' THEN v_norm_currency := 'EUR';
        WHEN '$' THEN v_norm_currency := 'USD';
        WHEN 'US$' THEN v_norm_currency := 'USD';
        WHEN '฿' THEN v_norm_currency := 'THB';
        WHEN '£' THEN v_norm_currency := 'GBP';
        WHEN '₫' THEN v_norm_currency := 'VND';
        ELSE
          IF upper(btrim(rec.raw_currency)) ~ '^[A-Z]{3}$' THEN
            v_norm_currency := upper(btrim(rec.raw_currency))::CHAR(3);
          END IF;
      END CASE;
    END IF;

    -- Price parsing (never invent currency, amount, unit, or bike_included)
    v_price_text := rec.price_text;
    v_text_currency := NULL;
    v_currency_tokens := NULL;
    v_unit_match_count := 0;
    v_price_amount := NULL;
    v_price_unit := NULL;
    v_price_is_from := false;
    v_price_note := NULL;
    v_has_structured_price := false;

    IF v_price_text IS NOT NULL THEN
      -- Collect all currency symbols/ISO codes in price_text to reject multi-currency strings
      SELECT array_agg(m[1])
        INTO v_currency_tokens
        FROM regexp_matches(
          v_price_text,
          '(US\$|[\$€£฿₫]|\m(?:USD|EUR|GBP|THB|VND|AUD|CAD|JPY|NZD|CHF|IDR|MYR|PHP|INR|MXN|MAD|ZAR|TRY|NPR)\M)',
          'gi'
        ) AS m;

      IF COALESCE(array_length(v_currency_tokens, 1), 0) = 1 THEN
        CASE upper(btrim(v_currency_tokens[1]))
          WHEN '€' THEN v_text_currency := 'EUR';
          WHEN '$' THEN v_text_currency := 'USD';
          WHEN 'US$' THEN v_text_currency := 'USD';
          WHEN '฿' THEN v_text_currency := 'THB';
          WHEN '£' THEN v_text_currency := 'GBP';
          WHEN '₫' THEN v_text_currency := 'VND';
          ELSE
            v_text_currency := upper(btrim(v_currency_tokens[1]))::CHAR(3);
        END CASE;
      END IF;

      -- Reject if multiple currency tokens appear or if column currency conflicts with text currency
      IF COALESCE(array_length(v_currency_tokens, 1), 0) > 1
         OR (v_norm_currency IS NOT NULL AND v_text_currency IS NOT NULL AND v_norm_currency <> v_text_currency)
      THEN
        v_norm_currency := NULL;
      ELSIF v_norm_currency IS NULL THEN
        v_norm_currency := v_text_currency;
      END IF;

      -- Detect explicit unit (using Postgres word boundaries \m / \M; reject conflicting units)
      IF v_price_text ~* '(per\s+person|/\s*person\M|\mpp\M)' THEN
        v_price_unit := 'per_person';
        v_unit_match_count := v_unit_match_count + 1;
      END IF;
      IF v_price_text ~* '(per\s+rider|/\s*rider\M)' THEN
        v_price_unit := 'per_rider';
        v_unit_match_count := v_unit_match_count + 1;
      END IF;
      IF v_price_text ~* '(per\s+group|/\s*group\M)' THEN
        v_price_unit := 'per_group';
        v_unit_match_count := v_unit_match_count + 1;
      END IF;
      IF v_price_text ~* '(per\s+day|/\s*day\M)' THEN
        v_price_unit := 'per_day';
        v_unit_match_count := v_unit_match_count + 1;
      END IF;

      IF v_unit_match_count <> 1 THEN
        v_price_unit := NULL;
      END IF;

      -- Extract numeric tokens; reject ranges, multi-band strings, and ambiguous separator grouping
      -- (e.g. European decimal comma "12,50" or dot thousands "1.250" stay in price_note).
      SELECT array_agg(m[1])
        INTO v_numbers
        FROM regexp_matches(v_price_text, '(\d+(?:[.,]\d+)*)', 'g') AS m;

      IF array_length(v_numbers, 1) = 1
         AND v_norm_currency IS NOT NULL
         AND v_price_unit IS NOT NULL
         AND v_price_text !~* '(\mto\M|[–—-])\s*(?:US\$|[\$€£฿₫])?\s*\d'
      THEN
        v_raw_number := v_numbers[1];
        -- Accept ONLY:
        --   1) Plain integer or dot-decimal with 1-2 fractional digits: 120, 12.5, 12.50
        --   2) Standard comma-grouped thousands (3 digits per group), optional 1-2 dot decimals: 1,480, 1,480.50
        IF v_raw_number ~ '^(?:\d+(?:\.\d{1,2})?|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?)$' THEN
          v_cleaned_price := replace(v_raw_number, ',', '');
          IF v_cleaned_price::NUMERIC > 0 THEN
            v_price_amount := v_cleaned_price::NUMERIC(12,2);
            v_price_is_from := (v_price_text ~* '^\s*(starting\s+from|starting\s+at|from|desde)\M');
            v_has_structured_price := true;
          END IF;
        END IF;
      END IF;

      IF NOT v_has_structured_price THEN
        v_price_note := v_price_text;
      END IF;
    END IF;

    -- Display gate determines active vs draft
    IF (v_duration_days IS NOT NULL OR v_duration_hours IS NOT NULL)
       AND (v_has_structured_price OR (v_price_note IS NOT NULL AND char_length(btrim(v_price_note)) > 0))
    THEN
      v_status := 'active';
      v_active_tours := v_active_tours + 1;
    ELSE
      v_status := 'draft';
      v_draft_tours := v_draft_tours + 1;
    END IF;

    INSERT INTO public.tours (
      shop_id,
      slug,
      name,
      status,
      duration_days,
      duration_nights,
      duration_hours,
      duration_text,
      distance_km,
      booking_mode,
      price_note,
      created_at
    )
    VALUES (
      rec.shop_id,
      v_candidate_slug,
      v_norm_name,
      v_status,
      v_duration_days,
      v_duration_nights,
      v_duration_hours,
      v_duration_text,
      CASE WHEN rec.distance_km IS NOT NULL AND rec.distance_km > 0 THEN rec.distance_km ELSE NULL END,
      'request_form',
      v_price_note,
      COALESCE(rec.created_at, now())
    )
    RETURNING id INTO v_new_tour_id;

    v_inserted_tours := v_inserted_tours + 1;

    IF v_has_structured_price THEN
      INSERT INTO public.tour_prices (
        tour_id,
        label,
        amount,
        currency,
        basis,
        unit,
        is_from,
        room,
        source_text,
        sort_order
      )
      VALUES (
        v_new_tour_id,
        v_price_text,
        v_price_amount,
        v_norm_currency,
        'unknown',
        v_price_unit,
        v_price_is_from,
        'na',
        v_price_text,
        0
      );
      v_inserted_prices := v_inserted_prices + 1;
    END IF;
  END LOOP;

  RAISE NOTICE 'rental_shop_tours migration complete: processed=%, inserted=%, active=%, draft=%, prices_inserted=%, skipped_existing=%',
    v_source_count, v_inserted_tours, v_active_tours, v_draft_tours, v_inserted_prices, v_skipped_existing;
END;
$$;

-- Enforce read-only soak on legacy public.rental_shop_tours (retained for 14 days before drop)
REVOKE INSERT, UPDATE, DELETE ON public.rental_shop_tours FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Allow admins to create rental shop tours" ON public.rental_shop_tours;
DROP POLICY IF EXISTS "Allow admins to update rental shop tours" ON public.rental_shop_tours;
DROP POLICY IF EXISTS "Allow admins to delete rental shop tours" ON public.rental_shop_tours;
