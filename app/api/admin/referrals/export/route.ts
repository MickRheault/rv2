export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getBearerAdminCaller, isAuthorizedAdmin } from '@/lib/auth/admin-auth';
import {
  formatReferralTallyCsv,
  formatReportingDay,
  getReferralReportingTimeZone,
  getReferralTallyCoverageLabel,
  getServerReferralTallyMode,
  isValidReportingDay,
  shiftReportingDay,
} from '@/lib/analytics/referral-tally';
import {
  ReferralTallyError,
  referralTallyService,
} from '@/services/referral-tallies';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EXPORT_DAYS = 366;

function daysBetweenInclusive(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const startMs = Date.UTC(fy, fm - 1, fd);
  const endMs = Date.UTC(ty, tm - 1, td);
  return Math.floor((endMs - startMs) / 86_400_000) + 1;
}

async function isAuthorizedCsvAdmin(request: NextRequest): Promise<boolean> {
  if (await isAuthorizedAdmin(request)) {
    return true;
  }
  const bearer = await getBearerAdminCaller(request);
  return bearer.authorized;
}

/**
 * GET /api/admin/referrals/export
 *
 * Private admin-only CSV export of daily aggregate GMR referral tallies
 * grouped by reporting day, shop, and channel (with Maps/Directions separate).
 */
export async function GET(request: NextRequest) {
  if (!(await isAuthorizedCsvAdmin(request))) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const reportingTimeZone = getReferralReportingTimeZone();
  const coverageMode = getServerReferralTallyMode();
  const today = formatReportingDay(new Date(), reportingTimeZone);

  const { searchParams } = new URL(request.url);
  const toParam = searchParams.get('to')?.trim() || today;
  const fromParam = searchParams.get('from')?.trim() || shiftReportingDay(toParam, -29);
  const shopIdParam =
    searchParams.get('shopId')?.trim() || searchParams.get('shop_id')?.trim() || undefined;
  const includeMapsParam = searchParams.get('includeMaps')?.trim().toLowerCase();

  if (!isValidReportingDay(fromParam) || !isValidReportingDay(toParam)) {
    return NextResponse.json(
      { error: 'Invalid date range. Use YYYY-MM-DD for `from` and `to`.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (fromParam > toParam) {
    return NextResponse.json(
      { error: '`from` date must be on or before `to` date.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (daysBetweenInclusive(fromParam, toParam) > MAX_EXPORT_DAYS) {
    return NextResponse.json(
      { error: `Date range cannot exceed ${MAX_EXPORT_DAYS} days.` },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (shopIdParam && !UUID_REGEX.test(shopIdParam)) {
    return NextResponse.json(
      { error: 'Invalid shopId filter. Expected a UUID.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (
    includeMapsParam !== undefined &&
    includeMapsParam !== '' &&
    includeMapsParam !== 'true' &&
    includeMapsParam !== 'false'
  ) {
    return NextResponse.json(
      { error: 'Invalid includeMaps filter. Use "true" or "false".' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const includeMaps = includeMapsParam !== 'false';

  try {
    const rows = await referralTallyService.listDailyReferralTallies({
      from: fromParam,
      to: toParam,
      shopId: shopIdParam,
      includeMaps,
    });

    const csv = formatReferralTallyCsv({
      rows,
      coverageMode,
      reportingTimeZone,
    });

    const filename = `gmr-referrals-${fromParam}-to-${toParam}.csv`;

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store, max-age=0',
        'X-GMR-Referral-Coverage-Mode': coverageMode,
        'X-GMR-Referral-Coverage-Label': getReferralTallyCoverageLabel(coverageMode),
        'X-GMR-Reporting-Timezone': reportingTimeZone,
      },
    });
  } catch (error) {
    if (error instanceof ReferralTallyError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return NextResponse.json(
      { error: 'Failed to export referral tally CSV' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
