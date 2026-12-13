-- Migration: Independent GMR daily referral & map aggregate tally
-- Spec: Parent #257, Sub-issue #259
-- Privacy invariant: Stores daily aggregate counts ONLY (reporting_day, shop_id, event_kind, channel).
-- No rider IDs, no session IDs, no IP addresses, no raw contact details, and no per-click history.

CREATE TABLE IF NOT EXISTS public.referral_daily_tallies (
  reporting_day DATE NOT NULL,
  shop_id UUID NOT NULL REFERENCES public.rental_shops(id) ON DELETE CASCADE,
  event_kind TEXT NOT NULL
    CHECK (event_kind IN ('referral', 'map')),
  channel TEXT NOT NULL,
  total_clicks INTEGER NOT NULL DEFAULT 0
    CHECK (total_clicks >= 0),
  ga4_eligible_clicks INTEGER NOT NULL DEFAULT 0
    CHECK (ga4_eligible_clicks >= 0 AND ga4_eligible_clicks <= total_clicks),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (reporting_day, shop_id, event_kind, channel),

  CONSTRAINT referral_daily_tallies_kind_channel_check
    CHECK (
      (event_kind = 'referral' AND channel IN ('phone', 'website', 'messaging', 'social', 'email'))
      OR (event_kind = 'map' AND channel IN ('open_map', 'directions'))
    )
);

COMMENT ON TABLE public.referral_daily_tallies IS
  'Privacy-preserving daily aggregate tally of outbound shop referral clicks and separate map/directions clicks. Contains no rider IDs, session IDs, or click-by-click history.';

CREATE INDEX IF NOT EXISTS idx_referral_daily_tallies_day_kind_shop
  ON public.referral_daily_tallies (reporting_day DESC, event_kind, shop_id);

-- Atomic aggregate increment function (callable only by service_role via validated API route)
CREATE OR REPLACE FUNCTION public.increment_referral_daily_tally(
  p_reporting_day DATE,
  p_shop_id UUID,
  p_event_kind TEXT,
  p_channel TEXT,
  p_ga4_eligible BOOLEAN DEFAULT false
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_reporting_day IS NULL OR p_shop_id IS NULL THEN
    RAISE EXCEPTION 'reporting_day and shop_id are required'
      USING ERRCODE = '22023';
  END IF;

  IF NOT (
    (p_event_kind = 'referral' AND p_channel IN ('phone', 'website', 'messaging', 'social', 'email'))
    OR (p_event_kind = 'map' AND p_channel IN ('open_map', 'directions'))
  ) THEN
    RAISE EXCEPTION 'Invalid event_kind/channel combination: % / %', p_event_kind, p_channel
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.referral_daily_tallies (
    reporting_day,
    shop_id,
    event_kind,
    channel,
    total_clicks,
    ga4_eligible_clicks,
    updated_at
  )
  VALUES (
    p_reporting_day,
    p_shop_id,
    p_event_kind,
    p_channel,
    1,
    CASE WHEN COALESCE(p_ga4_eligible, false) THEN 1 ELSE 0 END,
    now()
  )
  ON CONFLICT (reporting_day, shop_id, event_kind, channel)
  DO UPDATE SET
    total_clicks = public.referral_daily_tallies.total_clicks + 1,
    ga4_eligible_clicks = public.referral_daily_tallies.ga4_eligible_clicks
      + CASE WHEN COALESCE(p_ga4_eligible, false) THEN 1 ELSE 0 END,
    updated_at = now();
END;
$$;

-- Row Level Security & least-privilege grants
ALTER TABLE public.referral_daily_tallies ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.referral_daily_tallies FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.referral_daily_tallies TO authenticated;
GRANT ALL ON public.referral_daily_tallies TO service_role;

DROP POLICY IF EXISTS "Admins can read referral daily tallies" ON public.referral_daily_tallies;
CREATE POLICY "Admins can read referral daily tallies"
  ON public.referral_daily_tallies
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

REVOKE ALL ON FUNCTION public.increment_referral_daily_tally(DATE, UUID, TEXT, TEXT, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_referral_daily_tally(DATE, UUID, TEXT, TEXT, BOOLEAN)
  TO service_role;
