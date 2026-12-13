-- Deduplicate legacy case/whitespace-variant rows in categories (and brands if any),
-- remap references in motorcycle_rentals and change_proposal_items, and add
-- normalized case/whitespace-insensitive unique indexes while keeping RLS enabled.
-- Issue #272: Admin brand/category creation in REST and admin-only MCP tools.

DO $$
DECLARE
  has_proposal_items boolean;
BEGIN
  SELECT to_regclass('public.change_proposal_items') IS NOT NULL
    INTO has_proposal_items;

  -- 1. Deduplicate categories (prefer Title Case, then non-null description, then most referenced, then oldest)
  CREATE TEMP TABLE _category_dedup_map ON COMMIT DROP AS
  WITH usage_counts AS (
    SELECT category_id, count(*) AS ref_count
    FROM public.motorcycle_rentals
    WHERE category_id IS NOT NULL
    GROUP BY category_id
  ),
  ranked AS (
    SELECT
      c.id,
      c.name,
      c.description,
      lower(btrim(regexp_replace(c.name, '\s+', ' ', 'g'))) AS norm_key,
      ROW_NUMBER() OVER (
        PARTITION BY lower(btrim(regexp_replace(c.name, '\s+', ' ', 'g')))
        ORDER BY
          CASE WHEN c.name = initcap(btrim(regexp_replace(c.name, '\s+', ' ', 'g'))) THEN 0 ELSE 1 END,
          CASE WHEN c.description IS NOT NULL AND btrim(c.description) <> '' THEN 0 ELSE 1 END,
          COALESCE(u.ref_count, 0) DESC,
          c.created_at ASC,
          c.id ASC
      ) AS rn
    FROM public.categories c
    LEFT JOIN usage_counts u ON u.category_id = c.id
  )
  SELECT
    loser.id AS loser_id,
    winner.id AS winner_id,
    winner.name AS winner_name
  FROM ranked loser
  JOIN ranked winner
    ON winner.norm_key = loser.norm_key
   AND winner.rn = 1
  WHERE loser.rn > 1;

  IF EXISTS (SELECT 1 FROM _category_dedup_map) THEN
    -- Preserve non-null description onto winner if winner has none
    UPDATE public.categories w
    SET description = COALESCE(
          NULLIF(btrim(w.description), ''),
          (
            SELECT NULLIF(btrim(l.description), '')
            FROM _category_dedup_map m
            JOIN public.categories l ON l.id = m.loser_id
            WHERE m.winner_id = w.id
              AND l.description IS NOT NULL
              AND btrim(l.description) <> ''
            LIMIT 1
          )
        ),
        updated_at = NOW()
    WHERE w.id IN (SELECT DISTINCT winner_id FROM _category_dedup_map)
      AND (w.description IS NULL OR btrim(w.description) = '');

    -- Reassign motorcycle_rentals foreign keys
    UPDATE public.motorcycle_rentals mr
    SET category_id = m.winner_id,
        updated_at = NOW()
    FROM _category_dedup_map m
    WHERE mr.category_id = m.loser_id;

    -- Remap categoryId / categoryName in change_proposal_items JSONB if table exists
    IF has_proposal_items THEN
      UPDATE public.change_proposal_items cpi
      SET proposed_data = CASE
            WHEN cpi.proposed_data ? 'categoryName' THEN
              jsonb_set(
                jsonb_set(cpi.proposed_data, '{categoryId}', to_jsonb(m.winner_id::text), false),
                '{categoryName}',
                to_jsonb(m.winner_name),
                false
              )
            ELSE
              jsonb_set(cpi.proposed_data, '{categoryId}', to_jsonb(m.winner_id::text), false)
          END
      FROM _category_dedup_map m
      WHERE cpi.proposed_data->>'categoryId' = m.loser_id::text;

      UPDATE public.change_proposal_items cpi
      SET original_data = CASE
            WHEN cpi.original_data ? 'categoryName' THEN
              jsonb_set(
                jsonb_set(cpi.original_data, '{categoryId}', to_jsonb(m.winner_id::text), false),
                '{categoryName}',
                to_jsonb(m.winner_name),
                false
              )
            ELSE
              jsonb_set(cpi.original_data, '{categoryId}', to_jsonb(m.winner_id::text), false)
          END
      FROM _category_dedup_map m
      WHERE cpi.original_data IS NOT NULL
        AND cpi.original_data->>'categoryId' = m.loser_id::text;
    END IF;

    -- Delete redundant duplicate category rows
    DELETE FROM public.categories c
    USING _category_dedup_map m
    WHERE c.id = m.loser_id;
  END IF;

  -- 2. Deduplicate brands (idempotent guard for any environment)
  CREATE TEMP TABLE _brand_dedup_map ON COMMIT DROP AS
  WITH usage_counts AS (
    SELECT brand_id, count(*) AS ref_count
    FROM public.motorcycle_rentals
    WHERE brand_id IS NOT NULL
    GROUP BY brand_id
  ),
  ranked AS (
    SELECT
      b.id,
      b.name,
      lower(btrim(regexp_replace(b.name, '\s+', ' ', 'g'))) AS norm_key,
      ROW_NUMBER() OVER (
        PARTITION BY lower(btrim(regexp_replace(b.name, '\s+', ' ', 'g')))
        ORDER BY
          COALESCE(u.ref_count, 0) DESC,
          b.created_at ASC,
          b.id ASC
      ) AS rn
    FROM public.brands b
    LEFT JOIN usage_counts u ON u.brand_id = b.id
  )
  SELECT
    loser.id AS loser_id,
    winner.id AS winner_id
  FROM ranked loser
  JOIN ranked winner
    ON winner.norm_key = loser.norm_key
   AND winner.rn = 1
  WHERE loser.rn > 1;

  IF EXISTS (SELECT 1 FROM _brand_dedup_map) THEN
    UPDATE public.motorcycle_rentals mr
    SET brand_id = m.winner_id,
        updated_at = NOW()
    FROM _brand_dedup_map m
    WHERE mr.brand_id = m.loser_id;

    DELETE FROM public.brands b
    USING _brand_dedup_map m
    WHERE b.id = m.loser_id;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS brands_name_normalized_unique_idx
  ON public.brands (lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))));

CREATE UNIQUE INDEX IF NOT EXISTS categories_name_normalized_unique_idx
  ON public.categories (lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))));
