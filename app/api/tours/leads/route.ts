export const dynamic = 'force-dynamic';

import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import {
  getClientIdentifier,
  getRateLimitHeaders,
  rateLimit,
} from '@/lib/api/rate-limit';
import { isShopBusinessStatusActive } from '@/services/shops';
import { isTourPubliclyEligible, resolveTourBookingAction } from '@/lib/tours';
import { tourLeadSubmissionSchema } from '@/lib/validation/tour-leads';
import { notifyDiscordTourLead } from '@/lib/notifications/discord-tour-lead';

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const DUPLICATE_WINDOW_SECONDS = 10 * 60;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
};

function getTourLeadIpHashSecret(): string {
  const secret = process.env.TOUR_LEAD_IP_HASH_SECRET?.trim();
  if (secret) {
    return secret;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'TOUR_LEAD_IP_HASH_SECRET environment variable must be configured in production'
    );
  }
  return 'dev-only-gmr-tour-lead-ip-hash-secret';
}

function hashClientIp(clientIdentifier: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(clientIdentifier).digest('hex');
}

export async function POST(request: NextRequest) {
  const rateLimitResult = rateLimit(request, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  const rlHeaders = getRateLimitHeaders(
    rateLimitResult.remaining,
    rateLimitResult.resetAt,
    RATE_LIMIT_MAX
  );

  if (!rateLimitResult.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a minute before trying again.' },
      {
        status: 429,
        headers: { ...NO_STORE_HEADERS, ...rlHeaders },
      }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Invalid request payload' },
        { status: 400, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
      );
    }
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body' },
      { status: 400, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
    );
  }

  // Honeypot: silently accept with 201 and perform zero DB writes or notifications
  if (typeof body.company_website === 'string' && body.company_website.trim().length > 0) {
    return NextResponse.json(
      { accepted: true },
      { status: 201, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
    );
  }

  const parsed = tourLeadSubmissionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || 'Validation failed',
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
    );
  }

  const input = parsed.data;

  // Fail fast in production if TOUR_LEAD_IP_HASH_SECRET is not configured
  let ipHashSecret: string;
  try {
    ipHashSecret = getTourLeadIpHashSecret();
  } catch (configError) {
    console.error('Tour lead capture misconfiguration:', configError);
    return NextResponse.json(
      { error: 'Tour lead capture is temporarily unavailable' },
      { status: 500, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
    );
  }

  const admin = getSupabaseAdmin();

  try {
    // 1. Confirm shop exists and is active
    const { data: shop, error: shopError } = await (admin.from('rental_shops') as any)
      .select('id, provider_name, phone, website, business_status_id, business_statuses ( id, status_code )')
      .eq('id', input.shop_id)
      .maybeSingle();

    if (shopError || !shop || !isShopBusinessStatusActive(shop)) {
      return NextResponse.json(
        { error: 'Tour or shop not found' },
        { status: 404, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
      );
    }

    // 2. Confirm tour exists, belongs to shop_id, passes public display gate,
    //    and resolves to the request_form booking mode.
    const { data: tour, error: tourError } = await (admin.from('tours') as any)
      .select(`
        id, shop_id, name, status, duration_days, duration_hours, price_note, booking_mode, booking_url,
        tour_prices ( amount, currency )
      `)
      .eq('id', input.tour_id)
      .eq('shop_id', input.shop_id)
      .maybeSingle();

    if (tourError || !tour || !isTourPubliclyEligible(tour)) {
      return NextResponse.json(
        { error: 'Tour not found or unavailable' },
        { status: 404, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
      );
    }

    const effectiveBookingAction = resolveTourBookingAction(tour, {
      phone: shop.phone ?? null,
      website: shop.website ?? null,
    });
    if (effectiveBookingAction.mode !== 'request_form') {
      return NextResponse.json(
        {
          error:
            effectiveBookingAction.mode === 'outbound_link'
              ? 'This tour is booked directly on the operator website'
              : 'This tour requires contacting the shop directly',
        },
        { status: 400, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
      );
    }

    // 3. Hash IP (never store raw IP) and atomically check-and-insert via DB RPC
    //    so concurrent submissions are serialized and lookup errors fail closed (500).
    const clientIp = getClientIdentifier(request);
    const ipHash = hashClientIp(clientIp, ipHashSecret);
    const userAgent = request.headers.get('user-agent')?.slice(0, 500) || null;

    const { data: submitResult, error: submitError } = await (admin as any).rpc(
      'submit_tour_lead',
      {
        p_lead: {
          tour_id: tour.id,
          shop_id: shop.id,
          tour_name_snapshot: tour.name,
          requested_date: input.requested_date,
          riders: input.riders,
          name: input.name,
          email: input.email,
          phone: input.phone ?? null,
          message: input.message ?? null,
          status: 'new',
          source_page: input.source_page,
          consented: true,
          include_similar_shops: input.include_similar_shops,
          ip_hash: ipHash,
          user_agent: userAgent,
          notification_status: 'pending',
        },
        p_dedupe_window_seconds: DUPLICATE_WINDOW_SECONDS,
      }
    );

    if (submitError || !submitResult || typeof submitResult !== 'object') {
      console.error('Error submitting tour lead via submit_tour_lead RPC:', submitError);
      return NextResponse.json(
        { error: 'Failed to submit tour request' },
        { status: 500, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
      );
    }

    if (submitResult.duplicate === true || submitResult.inserted === false) {
      return NextResponse.json(
        { accepted: true, duplicate: true },
        { status: 200, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
      );
    }

    const insertedLeadId = typeof submitResult.id === 'string' ? submitResult.id : null;
    if (!insertedLeadId) {
      console.error('submit_tour_lead RPC returned inserted=true without lead id:', submitResult);
      return NextResponse.json(
        { error: 'Failed to submit tour request' },
        { status: 500, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
      );
    }

    // 4. Fail-open Discord webhook notification (only for newly inserted rows)
    const notificationStatus = await notifyDiscordTourLead({
      leadId: insertedLeadId,
      shopName: shop.provider_name,
      tourName: tour.name,
      requestedDate: input.requested_date,
      riders: input.riders,
      name: input.name,
      email: input.email,
      phone: input.phone ?? null,
      message: input.message ?? null,
      includeSimilarShops: input.include_similar_shops,
    });

    try {
      const { error: statusUpdateError } = await (admin.from('tour_leads') as any)
        .update({ notification_status: notificationStatus })
        .eq('id', insertedLeadId);
      if (statusUpdateError) {
        console.error(
          'Failed to update tour lead notification_status:',
          insertedLeadId,
          statusUpdateError
        );
      }
    } catch (updateErr) {
      console.error('Failed to update tour lead notification_status:', updateErr);
    }

    return NextResponse.json(
      { accepted: true, id: insertedLeadId },
      { status: 201, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
    );
  } catch (error) {
    console.error('Unexpected error in POST /api/tours/leads:', error);
    return NextResponse.json(
      { error: 'Failed to submit tour request' },
      { status: 500, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
    );
  }
}
