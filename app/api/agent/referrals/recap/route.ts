export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { validateAgentApiKey } from '@/lib/auth/agent-auth';
import {
  DISCORD_RECAP_TIMEZONE,
  buildDailyReferralRecap,
  type ReferralRecapSource,
} from '@/lib/analytics/referral-recap';
import {
  getPreviousReportingDay,
  getServerReferralTallyMode,
  isValidReportingDay,
} from '@/lib/analytics/referral-tally';
import { referralTallyService } from '@/services/referral-tallies';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
};

/**
 * GET /api/agent/referrals/recap
 *
 * Agent-authenticated daily GMR referral recap pulled by Hermes at 10:00 Asia/Bangkok
 * for the previous Bangkok calendar day (or an explicit `?day=YYYY-MM-DD`).
 * Authenticated via Bearer AGENT_API_KEY (reuses the existing /api/agent/* auth pattern).
 */
export async function GET(request: NextRequest) {
  const isAuthorized = validateAgentApiKey(request.headers.get('authorization'));
  if (!isAuthorized) {
    return NextResponse.json(
      { error: 'Unauthorized. Valid Bearer AGENT_API_KEY required.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const { searchParams } = new URL(request.url);
  const dayParam = searchParams.get('day')?.trim();

  const reportingDay =
    dayParam || getPreviousReportingDay(new Date(), DISCORD_RECAP_TIMEZONE);

  if (!isValidReportingDay(reportingDay)) {
    return NextResponse.json(
      { error: 'Invalid `day` parameter. Expected YYYY-MM-DD.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const coverageMode = getServerReferralTallyMode();
  let source: ReferralRecapSource;

  try {
    const rows = await referralTallyService.listDailyReferralTallies({
      from: reportingDay,
      to: reportingDay,
      includeMaps: true,
    });
    source = { status: 'ok', rows };
  } catch (error) {
    console.error('Error fetching daily referral tallies for recap:', error);
    source = {
      status: 'unavailable',
      reason: error instanceof Error ? error.message : 'Unable to query referral tallies',
    };
  }

  const recap = buildDailyReferralRecap({
    reportingDay,
    coverageMode,
    source,
  });

  if (source.status === 'unavailable') {
    return NextResponse.json(
      {
        success: false,
        error: 'GMR tally source unavailable',
        recap,
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      success: true,
      recap,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
