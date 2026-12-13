# Google Analytics 4 Setup Guide

This guide explains how to set up Google Analytics 4 tracking for the RideVault platform.

## 🚀 Quick Setup

1. **Create Google Analytics 4 Property**
   - Go to [Google Analytics](https://analytics.google.com)
   - Create a new GA4 property for your website
   - Note down your Measurement ID (format: `G-XXXXXXXXXX`)

2. **Update Environment Variables**
   ```bash
   # In your .env.local file
   NEXT_PUBLIC_GA4_TRACKING_ID=G-YOUR-ACTUAL-ID
   NEXT_PUBLIC_SITE_URL=https://your-domain.com
   ```

3. **Deploy and Test**
   - Deploy your application
   - Visit your website and accept cookies
   - Check Google Analytics Real-time reports to verify tracking

## 📊 What's Already Implemented

### Automatic Tracking
- ✅ **Page views** - Tracked automatically for all pages
- ✅ **Cookie consent** - GDPR-compliant consent banner
- ✅ **Privacy controls** - Users can opt-out of analytics

### Curated Shop Referral & Map Events (#258)

Outbound shop contact actions on bike listings (`MotorcycleDetails`), shop pages (`ShopDetails`), and shop cards (`ShopCard` across search, country, and city grids) are measured with two explicit, consent-gated custom events:

| Event | When Emitted | Custom Parameters |
|-------|--------------|-------------------|
| `shop_referral_click` | Opted-in click / keyboard `Enter` / middle-click on an outbound contact link (`phone`, `website`, `messaging`, `social`, `email`) | `shop_id`, `referral_channel`, `destination_platform`, `surface`, `placement`, `listing_id` (bike listings only) |
| `shop_map_click` | Opted-in activation of Google Maps / Apple Maps or Directions links (kept separate from Referral Clicks) | `shop_id`, `map_action` (`open_map` \| `directions`), `destination_platform`, `surface`, `placement`, `listing_id` (if applicable) |

**Privacy & attribution rules:**
- **Stable shop attribution:** Every event credits the `shop_id` of the rental shop listing represented by the link — even when multiple branches share a phone number or domain.
- **Destination-based classification:** Channels (`phone`, `website`, `messaging`, `social`, `email`) and map links are classified by actual destination URL/scheme (e.g. `wa.me` → `messaging`/`whatsapp`, `facebook.com` → `social`/`facebook`, `maps.app.goo.gl` → `shop_map_click`), never by database column name or button label.
- **No raw contact details:** Custom event parameters never include raw phone numbers, email addresses, chat text, addresses, coordinates, or raw destination URLs.
- **Internal links excluded:** Opening `View Shop Details`, `View Details`, or `Browse Bikes` navigates internally and never emits a referral event.
- **Consent & resilience:** No event is emitted before opt-in, after decline, or after mid-session revocation (re-open via **Cookie Preferences** in the footer, which sets `window['ga-disable-<ID>'] = true` and sends `gtag('consent', 'update', { analytics_storage: 'denied' })`). Decline, revocation, blocked scripts, or `gtag` errors never block native navigation, dialers, or keyboard activation.

#### Required GA4 Custom Dimensions
Register these event-scoped custom dimensions in **GA4 Admin → Data display → Custom definitions**:
- `shop_id`
- `referral_channel`
- `destination_platform`
- `surface`
- `placement`
- `listing_id`
- `map_action`

#### Enhanced Measurement Verification
Before relying on GA4 privacy guarantees, check **GA4 Admin → Data streams → Web stream → Enhanced measurement → Outbound clicks**:
- Generic GA4 `click` events can capture `link_url` values (which may contain `tel:` numbers or WhatsApp links) and include non-referral outbound links.
- Either disable automatic **Outbound clicks** or ensure all referral reports filter strictly to `Event name = shop_referral_click` and never mix generic `click` or `shop_map_click` events into curated referral totals.

#### Reporting Referral Clicks & Referring Sessions
Refer to these metrics as **Referral Clicks** and **Referring Sessions** (not leads, bookings, or revenue):
1. Create a GA4 **Free-form Exploration** filtered to `Event name` **exactly matches** `shop_referral_click`.
2. Add Metrics:
   - `Event count` → **Referral Clicks** (raw volume)
   - `Sessions` → **Referring Sessions** (distinct GA4 sessions — GA4-derived only, no local session ID)
3. Add Row dimension `shop_id` (and optionally `referral_channel` or `surface`).
4. **Sitewide vs per-shop Referring Sessions:** Read the GA4 **Summary/Total** row (or run a sitewide unfiltered-by-shop card) for sitewide Referring Sessions. **Never sum per-shop Referring Sessions into the sitewide total**: a single session clicking Shop A (Website + Phone) and Shop B (Website) produces **3** Referral Clicks, **1** sitewide Referring Session, **1** Referring Session for Shop A, and **1** Referring Session for Shop B.
5. If GA4 standard/Exploration reporting encounters thresholding or high-cardinality `(other)` rows for per-shop grouping, evaluate a GA4 BigQuery export (using `lib/analytics/referral-metrics.ts` semantics) rather than approximating via summed shop totals.

#### Staging & DebugView Validation Checklist
1. **Opted-in activation:** Accept cookies in staging with GA4 DebugView enabled; activate Phone, Website, WhatsApp/messaging, Facebook/social, and Maps/Directions across bike listing, shop page, and shop cards (mouse click, keyboard `Enter`, middle-click, and mobile click-to-call).
2. **Verify payload:** Confirm exactly one `shop_referral_click` per contact activation with expected `shop_id`, `referral_channel`, `destination_platform`, `surface`, `placement`, and `listing_id` (bike listing only), and zero raw phone/URL/email values. Confirm Maps/Directions emit `shop_map_click` only.
3. **Shared contact branches:** Trigger links on two shop listings sharing a phone or website and verify each credits its own `shop_id`.
4. **Internal navigation:** Click `View Shop Details` / `Browse Bikes` and confirm no `shop_referral_click` is emitted.
5. **Decline & revocation:** Decline cookies, or accept then revoke via footer **Cookie Preferences**; confirm native links still open normally and zero new GA4 referral events appear in DebugView.
6. **Collector failure:** Block `googletagmanager.com` in DevTools Network; confirm all links still open normally.

### Independent GMR Referral Tally & Private Admin CSV (#259)

Every qualifying outbound contact or map activation feeds both GA4 (when opted in) and an independent GMR aggregate tally (`POST /api/referrals/tally` → `public.referral_daily_tallies`):

- **Schema & privacy invariant:** Stores daily aggregate counts only, keyed by `(reporting_day, shop_id, event_kind, channel)` with `total_clicks` and `ga4_eligible_clicks`. Contains **no** rider IDs, session IDs, IP addresses, raw contact details, or click-by-click history. Maps and Directions (`event_kind = 'map'`, `channel IN ('open_map', 'directions')`) remain strictly separated from Referral Clicks (`event_kind = 'referral'`).
- **Independence from GA4:** `ga4_eligible_clicks` records whether analytics consent permitted the GA4 event at click time — not whether Google received it. The GMR tally continues incrementing even when `googletagmanager.com` is blocked or `window.gtag` fails.
- **Counting coverage mode:**
  - Defaults to **`consent_only`** (`GMR_REFERRAL_TALLY_MODE=consent_only`, `NEXT_PUBLIC_GMR_REFERRAL_TALLY_MODE=consent_only`), which tallies analytics opted-in clicks only and explicitly labels that coverage.
  - Broader counting (`all_traffic`, which also increments `total_clicks` for GA4-declined clicks with `ga4_eligible = false`) must **only** be enabled after completing a privacy and hosting-log review and confirming the cookie banner and privacy notice accurately describe independent aggregate counting. Declined clicks are **never** sent to GA4 in either mode.

#### Private Admin CSV Export
Authorized GMR admins (active admin session cookie or Bearer token) can download the private CSV:

```text
GET /api/admin/referrals/export?from=2026-12-01&to=2026-12-10&includeMaps=true
```

- Query params: `from` (`YYYY-MM-DD`, default 30-day window), `to` (`YYYY-MM-DD`, default today in reporting timezone), optional `shopId` (UUID), optional `includeMaps` (`true` | `false`, default `true`).
- Columns: `reporting_day,reporting_timezone,coverage_mode,shop_id,shop_name,event_kind,channel,total_clicks,ga4_eligible_clicks`.
- Headers include `Cache-Control: private, no-store, max-age=0`, `X-GMR-Referral-Coverage-Mode`, `X-GMR-Referral-Coverage-Label`, and `X-GMR-Reporting-Timezone`.
- Unauthenticated or non-admin requests receive `401 Unauthorized`.

#### Manual Comparison: GMR Tally vs. GA4 (v1)
Keep reconciliation manual in v1 (no discrepancy dashboard or automated alerts):
1. **Wait for settlement:** Allow **24–48 hours** for GA4 processing to settle ([GA4 data freshness](https://support.google.com/analytics/answer/11198161)) before comparing a reporting day.
2. **Align dates and reporting time zone:** Confirm the GMR CSV `reporting_timezone` (`GMR_REFERRAL_REPORTING_TIMEZONE`, default `Asia/Bangkok`) matches your GA4 property reporting time zone and use the exact same inclusive `from`..`to` calendar dates.
3. **Align event scope:**
   - In the GMR CSV, filter to `event_kind = referral` (exclude `map` rows).
   - In GA4 Exploration, filter strictly to `Event name = shop_referral_click` (exclude generic Enhanced Measurement `click` and `shop_map_click`).
4. **Compare `ga4_eligible_clicks` against GA4 `Event count`:** Group both sides by `reporting_day`, `shop_id`, and `channel` / `referral_channel`. Compare GMR's **`ga4_eligible_clicks`** (not `total_clicks` when running in `all_traffic` mode) to GA4's raw `Event count`. When `all_traffic` mode is active, `total_clicks` includes declined clicks and answers a different question (overall volume vs. GA4 delivery), so a gap between `total_clicks` and GA4 is not proof of GA4 delivery failure.

### Daily Discord Referral Recap via Hermes Agent (#260)

Once the GMR tally is live, Hermes pulls the daily summary from RV2's existing Agent API (`/api/agent/referrals/recap`, authenticated with `Bearer AGENT_API_KEY`) and posts it to the configured GMR Discord channel — without relying on GA4 availability, the broader counting mode, or any new Vercel cron/webhook infrastructure:

- **Endpoint:** `GET /api/agent/referrals/recap` (optional `?day=YYYY-MM-DD`; defaults to the previous `Asia/Bangkok` calendar day `00:00–23:59 Asia/Bangkok`).
- **Schedule (Hermes):** Run daily at **10:00 `Asia/Bangkok`** (`03:00 UTC`).
- **Response:** Returns `{ success: true, recap }` with structured `totals` (`referralClicks`, `ga4EligibleClicks`, `byChannel`, separate `mapActions`) and a pre-formatted Discord `recap.message` that labels coverage (`Consent-only` while applicable), distinguishes a **genuine zero** from an **unavailable source**, keeps Maps & Directions separate, and excludes next-morning GA4 actuals.
- **Failure handling:** If the tally database is unreachable, the endpoint returns HTTP `503` with `{ success: false, error, recap }` containing the formatted unavailable-source `recap.message` (do not report `0`). If the HTTP call from Hermes fails or times out, Hermes should post an unavailable-source notice rather than `0`.
- **Verification:**
  ```bash
  curl -H "Authorization: Bearer $AGENT_API_KEY" \
    "https://your-domain.com/api/agent/referrals/recap"
  ```
  Verify the returned `recap.message` against known totals, then verify live delivery to the target Discord channel from Hermes once scheduled.

### Legacy Predefined Events
Other predefined helpers remain available in `lib/analytics/gtag.ts`:

| Event | Description | Custom Parameters |
|-------|-------------|-------------------|
| `search` | User searches for motorcycles | `search_term`, `filters_applied` |
| `view_item` | User views motorcycle/shop details | `item_id`, `item_name`, `item_category` |
| `filter_applied` | User applies search filters | `filter_type`, `filter_value` |
| `location_search` | User searches by location | `search_location` |
| `add_to_favorites` | User adds item to favorites | `content_type`, `item_id` |
| `compare_items` | User compares motorcycles | `item_count`, `item_ids` |
| `share` | User shares content | `content_type`, `item_id`, `method` |

### Privacy Features
- **Cookie consent banner** with granular controls
- **Opt-out functionality** for analytics tracking
- **Privacy policy** with cookie information
- **LocalStorage-based** consent management

## 🔧 Adding Custom Tracking

To add custom event tracking in your components:

```tsx
import { trackEvents } from '@/lib/analytics';

// Track a search
trackEvents.search('honda motorcycle', { location: 'tokyo' });

// Track motorcycle view
trackEvents.viewMotorcycle('123', 'Honda', 'CBR600RR');

// Track shop contact
trackEvents.contactShop('shop-456', 'phone');
```

### Using the Analytics Hook

```tsx
import { useAnalytics } from '@/components/analytics/GoogleAnalytics';

function MyComponent() {
  const { canTrack } = useAnalytics();
  
  const handleAction = () => {
    if (canTrack) {
      // Only track if user has consented
      trackEvents.search('custom search');
    }
  };
}
```

## 🛡️ Privacy Compliance

The implementation includes:

- **Consent banner** shown to all new users
- **Granular controls** for different cookie types
- **Opt-out functionality** that stops all tracking
- **No tracking before consent** - GA4 only loads after user accepts
- **LocalStorage consent** - remembers user preferences

### Cookie Categories

1. **Functional** (Always enabled)
   - Essential site functionality
   - User authentication
   - Basic preferences

2. **Analytics** (Optional)
   - Google Analytics tracking
   - Usage statistics
   - Performance monitoring

3. **Marketing** (Optional)
   - Advertising cookies
   - Cross-site tracking
   - Personalized ads

## 🧪 Testing

### Local Testing
```bash
# Use placeholder ID for development
NEXT_PUBLIC_GA4_TRACKING_ID=G-PLACEHOLDER123
```

### Production Testing
1. Set real GA4 tracking ID
2. Visit website and accept cookies
3. Check Google Analytics Real-time reports
4. Verify custom events in GA4 Events report

## 📈 Recommended GA4 Setup

### Enhanced Ecommerce (Future)
When you're ready to track conversions:
- Set up conversion events in GA4
- Configure enhanced ecommerce for rental bookings
- Track revenue and booking funnel

### Audiences
Create audiences for:
- Motorcycle enthusiasts (frequent motorcycle viewers)
- Location-specific users
- Returning visitors
- High-engagement users

### Custom Dimensions
Consider adding custom dimensions for:
- User type (guest/registered)
- Preferred motorcycle categories
- Geographic regions
- Device preferences

## 🔗 Useful Links

- [Google Analytics 4 Documentation](https://developers.google.com/analytics/devguides/collection/ga4)
- [Next.js Third Parties Documentation](https://nextjs.org/docs/app/building-your-application/optimizing/third-party-libraries)
- [GA4 Events Reference](https://developers.google.com/analytics/devguides/collection/ga4/reference/events)