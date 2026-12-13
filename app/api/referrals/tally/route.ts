export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import {
  getServerReferralTallyMode,
  referralTallyRequestSchema,
  shouldRecordReferralTally,
} from '@/lib/analytics/referral-tally';
import {
  ReferralTallyError,
  referralTallyService,
} from '@/services/referral-tallies';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
};

/**
 * POST /api/referrals/tally
 *
 * Privacy-preserving aggregate increment endpoint for GMR's independent referral tally.
 * - Accepts only { shopId, eventKind, channel, ga4Eligible }.
 * - Retains no rider IDs, session IDs, IP addresses, or per-click history.
 * - Operates independently of GA4 availability.
 * - Enforces server-side counting mode (defaults to `consent_only`).
 */
export async function POST(request: NextRequest) {
  let rawBody: unknown;
  try {
    const text = await request.text();
    if (!text.trim()) {
      return NextResponse.json(
        { error: 'Request body is required' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    rawBody = JSON.parse(text);
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON payload' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = referralTallyRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid referral tally payload' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const mode = getServerReferralTallyMode();
  if (!shouldRecordReferralTally(mode, parsed.data.ga4Eligible)) {
    return NextResponse.json(
      {
        accepted: false,
        mode,
        reason: 'consent_only_mode',
      },
      { status: 202, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const { reportingDay } = await referralTallyService.recordReferralTally({
      shopId: parsed.data.shopId,
      eventKind: parsed.data.eventKind,
      channel: parsed.data.channel,
      ga4Eligible: parsed.data.ga4Eligible,
    });

    return NextResponse.json(
      {
        accepted: true,
        reportingDay,
        mode,
      },
      { status: 202, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    if (error instanceof ReferralTallyError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      { error: 'Failed to record referral tally' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
