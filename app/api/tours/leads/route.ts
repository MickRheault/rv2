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
import { isTourPubliclyEligible } from '@/lib/tours';
import { tourLeadSubmissionSchema } from '@/lib/validation/tour-leads';
import { notifyDiscordTourLead } from '@/lib/notifications/discord-tour-lead';

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
};

function hashClientIp(clientIdentifier: string): string {
  const secret =
    process.env.TOUR_LEAD_IP_HASH_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    'gmr-tour-lead-ip-hash-secret';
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
  const admin = getSupabaseAdmin();

  try {
    // 1. Confirm shop exists and is active
    const { data: shop, error: shopError } = await (admin.from('rental_shops') as any)
      .select('id, provider_name, business_status_id, business_statuses ( id, status_code )')
      .eq('id', input.shop_id)
      .maybeSingle();

    if (shopError || !shop || !isShopBusinessStatusActive(shop)) {
      return NextResponse.json(
        { error: 'Tour or shop not found' },
        { status: 404, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
      );
    }

    // 2. Confirm tour exists, belongs to shop_id, and passes public display gate
    const { data: tour, error: tourError } = await (admin.from('tours') as any)
      .select(`
        id, shop_id, name, status, duration_days, duration_hours, price_note, booking_mode,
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

    // 3. 10-minute duplicate suppression for (tour_id, lower(email), requested_date)
    const cutoffIso = new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString();
    const { data: recentLeads } = await (admin.from('tour_leads') as any)
      .select('id, email')
      .eq('tour_id', input.tour_id)
      .eq('requested_date', input.requested_date)
      .gte('created_at', cutoffIso);

    const normalizedEmail = input.email.toLowerCase();
    const isDuplicate =
      Array.isArray(recentLeads) &&
      recentLeads.some(
        (lead: any) => typeof lead?.email === 'string' && lead.email.trim().toLowerCase() === normalizedEmail
      );

    if (isDuplicate) {
      return NextResponse.json(
        { accepted: true, duplicate: true },
        { status: 200, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
      );
    }

    // 4. Hash IP (never store raw IP) and insert tour_leads row
    const clientIp = getClientIdentifier(request);
    const ipHash = hashClientIp(clientIp);
    const userAgent = request.headers.get('user-agent')?.slice(0, 500) || null;

    const { data: insertedLead, error: insertError } = await (admin.from('tour_leads') as any)
      .insert({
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
        ip_hash: ipHash,
        user_agent: userAgent,
        notification_status: 'pending',
      })
      .select('id')
      .single();

    if (insertError || !insertedLead) {
      console.error('Error inserting tour lead:', insertError);
      return NextResponse.json(
        { error: 'Failed to submit tour request' },
        { status: 500, headers: { ...NO_STORE_HEADERS, ...rlHeaders } }
      );
    }

    // 5. Fail-open Discord webhook notification
    const notificationStatus = await notifyDiscordTourLead({
      leadId: insertedLead.id,
      shopName: shop.provider_name,
      tourName: tour.name,
      requestedDate: input.requested_date,
      riders: input.riders,
      name: input.name,
      email: input.email,
      phone: input.phone ?? null,
      message: input.message ?? null,
    });

    try {
      await (admin.from('tour_leads') as any)
        .update({ notification_status: notificationStatus })
        .eq('id', insertedLead.id);
    } catch (updateErr) {
      console.error('Failed to update tour lead notification_status:', updateErr);
    }

    return NextResponse.json(
      { accepted: true, id: insertedLead.id },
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
