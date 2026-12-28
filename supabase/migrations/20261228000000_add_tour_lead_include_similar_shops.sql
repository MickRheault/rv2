-- Migration: Add include_similar_shops opt-in to public.tour_leads and submit_tour_lead RPC
-- Issue: #294 (TourLeadModal UX overhaul + multi-shop comparison opt-in)

ALTER TABLE public.tour_leads
  ADD COLUMN IF NOT EXISTS include_similar_shops BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.tour_leads.include_similar_shops IS
  'Whether the rider opted in to have Global Moto Rentals also check similar tour shops in the area for comparison.';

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
    include_similar_shops,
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
    COALESCE((p_lead->>'include_similar_shops')::BOOLEAN, false),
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
