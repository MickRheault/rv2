-- Migration: GMR Shop Reviews (/reviews/[slug]) and Photo Storage Bucket
-- Spec: docs/specs/2026-12-11-gmr-shop-reviews-spec.md (#256)

-- 1. Create public.shop_reviews table
CREATE TABLE IF NOT EXISTS public.shop_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL REFERENCES public.rental_shops(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE
    CHECK (char_length(btrim(slug)) > 0 AND slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published')),
  title TEXT NOT NULL DEFAULT '',
  verdict TEXT NULL,
  body_markdown TEXT NOT NULL DEFAULT '',
  review_type TEXT NULL
    CHECK (review_type IS NULL OR review_type IN ('visited', 'rented', 'guided_tour')),
  author_name TEXT NULL,
  author_title TEXT NULL,
  visit_date DATE NULL,
  disclosure_type TEXT NULL
    CHECK (
      disclosure_type IS NULL
      OR disclosure_type IN ('independent', 'discounted', 'comped', 'shop_arranged', 'sponsored')
    ),
  disclosure_note TEXT NULL,
  photos JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(photos) = 'array'),
  published_at TIMESTAMPTZ NULL,
  first_published_at TIMESTAMPTZ NULL,
  created_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT shop_reviews_published_requirements_check
    CHECK (
      status <> 'published'
      OR (char_length(btrim(title)) > 0 AND char_length(btrim(body_markdown)) > 0)
    )
);

COMMENT ON TABLE public.shop_reviews IS 'First-hand signed GMR editorial reviews linked to rental_shops by shop_id.';

-- 2. Indexes for shop teaser lookup, sitemap generation, and admin listing
CREATE INDEX IF NOT EXISTS idx_shop_reviews_shop_status_visit
  ON public.shop_reviews (shop_id, status, visit_date DESC NULLS LAST, published_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_shop_reviews_status_updated
  ON public.shop_reviews (status, updated_at DESC);

-- 3. Trigger to maintain timestamps, publish dates, and post-publish slug immutability
CREATE OR REPLACE FUNCTION public.shop_reviews_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.slug := lower(btrim(NEW.slug));

  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();

    IF OLD.first_published_at IS NOT NULL AND NEW.slug IS DISTINCT FROM OLD.slug THEN
      RAISE EXCEPTION 'Review slug cannot be changed after first publish'
        USING ERRCODE = '22023';
    END IF;

    IF OLD.first_published_at IS NOT NULL THEN
      NEW.first_published_at := OLD.first_published_at;
    END IF;
  END IF;

  IF NEW.status = 'published' THEN
    IF NEW.published_at IS NULL THEN
      NEW.published_at := now();
    END IF;
    IF NEW.first_published_at IS NULL THEN
      NEW.first_published_at := NEW.published_at;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_shop_reviews_before_write ON public.shop_reviews;
CREATE TRIGGER trg_shop_reviews_before_write
  BEFORE INSERT OR UPDATE ON public.shop_reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.shop_reviews_before_write();

-- 4. Row Level Security & explicit grants
ALTER TABLE public.shop_reviews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.shop_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.shop_reviews TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.shop_reviews TO authenticated;
GRANT ALL ON public.shop_reviews TO service_role;

DROP POLICY IF EXISTS "Public can read published shop reviews" ON public.shop_reviews;
CREATE POLICY "Public can read published shop reviews"
  ON public.shop_reviews
  FOR SELECT
  TO anon, authenticated
  USING (status = 'published');

DROP POLICY IF EXISTS "Admins can read all shop reviews" ON public.shop_reviews;
CREATE POLICY "Admins can read all shop reviews"
  ON public.shop_reviews
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins can insert shop reviews" ON public.shop_reviews;
CREATE POLICY "Admins can insert shop reviews"
  ON public.shop_reviews
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update shop reviews" ON public.shop_reviews;
CREATE POLICY "Admins can update shop reviews"
  ON public.shop_reviews
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete shop reviews" ON public.shop_reviews;
CREATE POLICY "Admins can delete shop reviews"
  ON public.shop_reviews
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- 5. Supabase Storage bucket for compressed original review photos
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'shop-review-photos',
  'shop-review-photos',
  true,
  5242880,
  ARRAY['image/webp', 'image/jpeg', 'image/png', 'image/avif']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Public can read shop review photos" ON storage.objects;
CREATE POLICY "Public can read shop review photos"
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'shop-review-photos');

DROP POLICY IF EXISTS "Admins can upload shop review photos" ON storage.objects;
CREATE POLICY "Admins can upload shop review photos"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'shop-review-photos' AND public.is_admin());

DROP POLICY IF EXISTS "Admins can update shop review photos" ON storage.objects;
CREATE POLICY "Admins can update shop review photos"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (bucket_id = 'shop-review-photos' AND public.is_admin())
  WITH CHECK (bucket_id = 'shop-review-photos' AND public.is_admin());

DROP POLICY IF EXISTS "Admins can delete shop review photos" ON storage.objects;
CREATE POLICY "Admins can delete shop review photos"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (bucket_id = 'shop-review-photos' AND public.is_admin());
