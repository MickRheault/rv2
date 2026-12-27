# Spec: Tours on the Shop Page

- **Date**: 2026-12-27
- **Status**: Draft for review
- **ADR**: [ADR 0023 — Tours Are a Separate Entity with Their Own Verbatim Tour Prices](../adr/0023-tours-separate-entity-verbatim-tour-prices.md)
- **Decisions Log**: [docs/grill/tours-decisions.md](../grill/tours-decisions.md)

## Problem Statement

Global Moto Rentals currently holds 315 tour rows across 61 shops in a flat `rental_shop_tours` table (`id, shop_id, name, duration_text, distance_km, price_text, currency`), rendered as a low-visibility "Tours Available" box buried below Inclusions and Rental Conditions on `/shop/[country]/[city]/[slug]` (`components/shop/ShopDetails.tsx`) with no structured pricing, no booking or quote action, and no ingestion path. Roughly half the existing rows are incomplete (196 have `price_text`, 200 have `duration_text`, 165 have both; 34 shops have ≥1 complete tour; `currency` contains junk like `'€  '`; 17 rows are duplicated across two GS Traveler records), `lib/seo/structured-data.tsx` fabricates `"motorcycle tour"` descriptions in `TouristTrip` JSON-LD, and there is no way for riders to request a tour or for admins/agents to maintain structured tour pricing.

This spec defines v1 of **Tours on the Shop Page**: promoting **Tours** to a first-class entity with verbatim **Tour Prices**, surfacing rentals and tours side-by-side in a tabbed shop layout, adding a working **Book this tour** handoff (**Tour Lead** capture + outbound booking links), and wiring admin editing, lead inbox, and agent **Change Proposal** support.

## Solution

All terminology follows `CONTEXT.md`: **Tour**, **Tour Price**, **Tour Booking Mode**, **Tour Lead**, and **Shop Type** (`rental_only` | `tour_operator` | `both`, always derived in code from active fleet + active eligible tours, never stored). Public shop visibility remains governed strictly by `business_status` via `isShopBusinessStatusActive` (`services/shops.ts`); the 19 inactive shops (7 with tours) stay hidden in v1.

---

### 1. Database Schema & RLS

Create migration `supabase/migrations/20261227000000_create_tours_and_leads.sql` following the trigger, constraint, and `public.is_admin()` RLS conventions of `20261211000000_create_shop_reviews.sql`.

#### 1.1 `public.tours`

```sql
CREATE TABLE public.tours (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id         UUID NOT NULL REFERENCES public.rental_shops(id) ON DELETE CASCADE,
  slug            TEXT NOT NULL UNIQUE
    CHECK (char_length(btrim(slug)) > 0 AND slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  name            TEXT NOT NULL CHECK (char_length(btrim(name)) > 0),
  summary         TEXT NULL,
  description     TEXT NULL,
  status          TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'unavailable')),
  source_url      TEXT NULL CHECK (source_url IS NULL OR source_url ~* '^https?://'),
  source_name     TEXT NULL,
  bike_included   BOOLEAN NULL,
  tour_type       TEXT NULL CHECK (tour_type IS NULL OR tour_type IN ('guided', 'self_guided', 'rider_training')),
  riding          TEXT NULL CHECK (riding IS NULL OR riding IN ('on_road', 'off_road', 'mixed')),
  style           TEXT NULL CHECK (style IS NULL OR style IN ('day_trip', 'multi_day', 'loop', 'enduro', 'scooter')),
  duration_days   INTEGER NULL CHECK (duration_days IS NULL OR duration_days > 0),
  duration_nights INTEGER NULL CHECK (duration_nights IS NULL OR duration_nights >= 0),
  duration_hours  INTEGER NULL CHECK (duration_hours IS NULL OR duration_hours > 0),
  duration_text   TEXT NULL,
  distance_km     NUMERIC(8,2) NULL CHECK (distance_km IS NULL OR distance_km > 0),
  group_min       INTEGER NULL CHECK (group_min IS NULL OR group_min > 0),
  group_max       INTEGER NULL CHECK (group_max IS NULL OR group_max > 0),
  difficulty      SMALLINT NULL CHECK (difficulty IS NULL OR difficulty BETWEEN 1 AND 5),
  languages       TEXT[] NOT NULL DEFAULT '{}',
  start_city_id   UUID NULL REFERENCES public.cities(id) ON DELETE SET NULL,
  end_city_id     UUID NULL REFERENCES public.cities(id) ON DELETE SET NULL,
  best_season     TEXT NULL,
  included        TEXT[] NOT NULL DEFAULT '{}',
  excluded        TEXT[] NOT NULL DEFAULT '{}',
  highlights      TEXT[] NOT NULL DEFAULT '{}',
  itinerary       JSONB NULL CHECK (itinerary IS NULL OR jsonb_typeof(itinerary) = 'array'),
  images          JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(images) = 'array'),
  booking_url     TEXT NULL CHECK (booking_url IS NULL OR booking_url ~* '^https?://'),
  booking_mode    TEXT NOT NULL DEFAULT 'request_form'
    CHECK (booking_mode IN ('request_form', 'outbound_link', 'contact_only')),
  price_note      TEXT NULL,
  last_crawled_at TIMESTAMPTZ NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT tours_group_range_check
    CHECK (group_min IS NULL OR group_max IS NULL OR group_max >= group_min),
  CONSTRAINT tours_active_duration_check
    CHECK (status <> 'active' OR duration_days IS NOT NULL OR duration_hours IS NOT NULL),
  CONSTRAINT tours_outbound_booking_url_check
    CHECK (booking_mode <> 'outbound_link' OR booking_url IS NOT NULL)
);
```

- **Indexes**:
  - `idx_tours_shop_status_created ON public.tours (shop_id, status, created_at ASC)`
  - `idx_tours_status ON public.tours (status)`
  - `uq_tours_shop_normalized_name` (UNIQUE): `(shop_id, lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))))`
- **Trigger** `trg_tours_before_write`: lowercases/trims `slug`, collapses/trims `name`, updates `updated_at = now()` on `UPDATE`.

#### 1.2 `public.tour_prices` (mirrors `rental_offers`, ADR 0010 / 0018 / 0023)

```sql
CREATE TABLE public.tour_prices (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tour_id        UUID NOT NULL REFERENCES public.tours(id) ON DELETE CASCADE,
  label          TEXT NOT NULL CHECK (char_length(btrim(label)) > 0),
  amount         NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  currency       CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  basis          TEXT NOT NULL DEFAULT 'unknown'
    CHECK (basis IN ('rental_included', 'own_bike', 'pillion', 'support_vehicle', 'extra', 'unknown')),
  unit           TEXT NOT NULL
    CHECK (unit IN ('per_person', 'per_rider', 'per_group', 'per_day')),
  is_from        BOOLEAN NOT NULL DEFAULT false,
  bike_model     TEXT NULL,
  riders_min     INTEGER NULL CHECK (riders_min IS NULL OR riders_min > 0),
  riders_max     INTEGER NULL CHECK (riders_max IS NULL OR riders_max > 0),
  room           TEXT NOT NULL DEFAULT 'na'
    CHECK (room IN ('single_shared', 'single_private', 'twin_shared', 'na')),
  supplier_label TEXT NULL,
  source_text    TEXT NULL,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT tour_prices_riders_range_check
    CHECK (riders_min IS NULL OR riders_max IS NULL OR riders_max >= riders_min)
);
```

- **Indexes**:
  - `idx_tour_prices_tour_sort ON public.tour_prices (tour_id, sort_order ASC, amount ASC)`
  - Partial unique index: `uq_tour_prices_single_from_rental_included ON public.tour_prices (tour_id) WHERE is_from = true AND basis = 'rental_included'`

#### 1.3 `public.tour_extras`

```sql
CREATE TABLE public.tour_extras (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tour_id    UUID NOT NULL REFERENCES public.tours(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (char_length(btrim(name)) > 0),
  amount     NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  currency   CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  unit       TEXT NOT NULL CHECK (unit IN ('per_day', 'total', 'per_person')),
  note       TEXT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

- **Index**: `idx_tour_extras_tour_sort ON public.tour_extras (tour_id, sort_order ASC)`.

#### 1.4 `public.tour_leads`

```sql
CREATE TABLE public.tour_leads (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tour_id             UUID NULL REFERENCES public.tours(id) ON DELETE SET NULL,
  shop_id             UUID NOT NULL REFERENCES public.rental_shops(id) ON DELETE CASCADE,
  tour_name_snapshot  TEXT NOT NULL CHECK (char_length(btrim(tour_name_snapshot)) > 0),
  requested_date      DATE NOT NULL,
  riders              SMALLINT NOT NULL CHECK (riders BETWEEN 1 AND 20),
  name                TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  email               TEXT NOT NULL CHECK (char_length(btrim(email)) <= 254 AND email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone               TEXT NULL CHECK (phone IS NULL OR char_length(phone) <= 40),
  message             TEXT NULL CHECK (message IS NULL OR char_length(message) <= 2000),
  status              TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'contacted', 'quoted', 'won', 'lost')),
  source_page         TEXT NOT NULL,
  consented           BOOLEAN NOT NULL CHECK (consented = true),
  ip_hash             TEXT NOT NULL,
  user_agent          TEXT NULL,
  admin_notes         TEXT NULL,
  notification_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (notification_status IN ('pending', 'sent', 'failed', 'skipped')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

- **Indexes**: `idx_tour_leads_shop_created (shop_id, created_at DESC)`, `idx_tour_leads_status_created (status, created_at DESC)`, `idx_tour_leads_tour_created (tour_id, created_at DESC)`.
- **Atomic write RPC**: `public.save_tour_with_pricing(p_tour jsonb, p_prices jsonb, p_extras jsonb)` (`SECURITY INVOKER` + admin check, or service-role only) upserts the `tours` row and replaces its `tour_prices` and `tour_extras` in a single transaction so partial writes cannot leave a tour active without pricing.

#### 1.5 Row Level Security & Grants

- **`tours`**, **`tour_prices`**, **`tour_extras`**: `REVOKE ALL` from `PUBLIC, anon, authenticated`; `GRANT SELECT` to `anon, authenticated`; `GRANT INSERT, UPDATE, DELETE` to `authenticated`; `GRANT ALL` to `service_role`.
  - Public `SELECT` policy on `tours` enforces the Display Gate directly in SQL:
    ```sql
    status = 'active'
    AND (duration_days IS NOT NULL OR duration_hours IS NOT NULL)
    AND (
      EXISTS (SELECT 1 FROM public.tour_prices tp WHERE tp.tour_id = tours.id)
      OR (price_note IS NOT NULL AND char_length(btrim(price_note)) > 0)
      OR booking_mode = 'contact_only'
    )
    ```
  - Public `SELECT` on `tour_prices` and `tour_extras` requires `EXISTS (SELECT 1 FROM public.tours t WHERE t.id = tour_id AND /* same gate */)`.
  - Admin `SELECT / INSERT / UPDATE / DELETE` policies require `public.is_admin()`.
- **`tour_leads`**: `REVOKE ALL` from `PUBLIC, anon, authenticated`; `GRANT SELECT, UPDATE` to `authenticated`; `GRANT ALL` to `service_role`. Zero `anon` access (public submissions go through `POST /api/tours/leads` using `lib/supabase/admin.ts`). Admin `SELECT / UPDATE` policies require `public.is_admin()`.

---

### 2. Migration Plan (`rental_shop_tours` → `tours` + `tour_prices`)

Run in `supabase/migrations/20261227010000_migrate_rental_shop_tours.sql` (idempotent, logged counts):

1. **Dedupe GS Traveler**: Merge the duplicate GS Traveler `FLEET SITE` / `ACCOUNTING` shop pair sharing 17 identical tours into the canonical active shop record and remove the 17 duplicate tour rows before migrating (315 → 298 source rows).
2. **Currency normalization**: Trim whitespace and map symbols before `CHAR(3)` checks: `€` / `'€  '` → `EUR`, `$` / `US$` → `USD`, `฿` → `THB`, `£` → `GBP`, `₫` → `VND`. Uppercase 3-letter ISO codes; coerce anything else to `NULL`.
3. **Name & slug normalization**: Trim and collapse internal whitespace on `name`. When a shop has case-insensitive duplicate names, keep the row with more populated fields (`price_text`, `duration_text`, `distance_km`). Generate deterministic `slug = slugify(shop.slug || '-' || tour.name)` with `-2`, `-3` collision suffixes.
4. **Duration parsing** (never invent numbers):
   - Always copy trimmed `duration_text` into `tours.duration_text`.
   - Extract `duration_days` from `(\d+)\s*days?` (and `"full day"` → `1` only when literal `"full day"` or `"1 day"` appears), `duration_nights` from `(\d+)\s*nights?`, and `duration_hours` from `(\d+)\s*(?:hours?|hrs?)`.
   - Unparseable strings (e.g. `"Half day"`, `"Varies"`, `NULL`) leave `duration_days` and `duration_hours` `NULL` → row lands in `draft`.
5. **Price parsing** (never invent currency, amount, unit, or `bike_included`):
   - Insert 1 `tour_prices` row **only** when `price_text` contains a single unambiguous positive number, an unambiguous ISO-3 currency (from normalized `currency` or symbol in `price_text`), and an explicit unit (`per person`/`pp` → `per_person`, `per rider` → `per_rider`, `per group` → `per_group`, `per day`/`/day` → `per_day`). Set `is_from = true` if prefixed with `from` / `starting from` / `desde`; set `basis = 'unknown'`; set `label = btrim(price_text)` and `source_text = price_text`.
   - All ranges (`"From $575 to $770"`), multi-band strings (`"€ 120 – 3 pers. € 165"`), un-united amounts, and non-numeric notes (`"Contact for pricing"`, `"Included in rental"`) leave `tour_prices` empty and copy verbatim `price_text` into `tours.price_note`.
6. **Status assignment**: Set `status = 'active'` iff the row satisfies the Display Gate (`duration_days IS NOT NULL OR duration_hours IS NOT NULL`, AND either ≥1 `tour_prices` row OR non-empty `price_note`); all other rows land in `status = 'draft'` (hidden from public, flagged in admin).
7. **Read-path cutover & soak**: In the same PR, remove every public read of `rental_shop_tours` (`services/shops.ts`, `components/shop/ShopDetails.tsx`, `components/shop/ShopCard.tsx`, `app/shop/[country]/[city]/[slug]/page.tsx`) and mark `services/rental-shop-tours.ts` deprecated. Retain `rental_shop_tours` read-only for a 14-day soak before dropping it in a follow-up migration.

---

### 3. Display Gate, Shop Type & Verbatim Price Helpers (`lib/tours.ts`)

Create `lib/tours.ts` as the single client/server source of truth (mirroring `lib/rental-offers.ts`):

- **`isTourPubliclyEligible(tour: TourGateInput): boolean`**:
  Returns `true` iff:
  1. `tour.status === 'active'`
  2. `tour.name.trim().length > 0` and `Boolean(tour.shop_id)`
  3. `(tour.duration_days != null && tour.duration_days > 0) || (tour.duration_hours != null && tour.duration_hours > 0)`
  4. At least one valid `tour_prices` row (`amount > 0 && /^[A-Z]{3}$/.test(currency)`), OR `Boolean(tour.price_note?.trim())`, OR `tour.booking_mode === 'contact_only'`.
- **`deriveShopType(fleetCount: number, activeTourCount: number): 'rental_only' | 'tour_operator' | 'both'`**:
  - `fleetCount > 0 && activeTourCount > 0` → `'both'`
  - `fleetCount === 0 && activeTourCount > 0` → `'tour_operator'`
  - otherwise → `'rental_only'`
- **`selectCardDisplayPrice(prices: TourPriceRow[], priceNote: string | null): TourCardPriceDisplay`**:
  1. Filter to valid rows (`amount > 0`, ISO-3 `currency`).
  2. If empty, return `{ kind: 'on_request', displayText: 'Price on request', note: priceNote?.trim() || null }`.
  3. Pool priority: `basis === 'rental_included'` rows → else rows where `basis` is `'own_bike'` or `'unknown'` → else all remaining rows.
  4. Pick the row with the lowest `amount` (tie-break: `sort_order ASC`, then `is_from === true`).
  5. Format `amount` using `new Intl.NumberFormat('en-US', { style: 'currency', currency: chosen.currency, maximumFractionDigits: Number.isInteger(chosen.amount) ? 0 : 2 })` — no currency conversion, no daily division.
  6. Prefix `"From "` when `chosen.is_from === true` OR `validPrices.length > 1`.
  7. Append unit phrase (`per person`, `per rider`, `per group`, `per day`). Example: `From $1,480 per person`.
- **`formatTourDuration(tour)`**:
  - `duration_days && duration_nights` → `"{d} days · {n} nights"` (singularized when `1`)
  - `duration_days` → `"{d} day(s)"`
  - `duration_hours` → `"{h} hour(s)"`
  - Never fabricates nights or hours from days.
- **`resolveTourBookingAction(tour, shop)`**:
  - `'outbound_link'` + valid `normalizeOutboundUrl(tour.booking_url)` → `{ mode: 'outbound_link', href }`
  - `'contact_only'` → `{ mode: 'contact_only', actions: resolveShopContactActions({ phone: shop.phone, website: shop.website }) }`
  - `'request_form'` (or invalid `outbound_link` fallback) → `{ mode: 'request_form' }`

---

### 4. Server Service Layer, Query Shape & Cache Invalidation

- **New `services/tours.ts` (`tourService`)**:
  - `getPublicToursForShop(shopId: string)` (capped at `MAX_PUBLIC_TOURS_PER_SHOP = 50`), `getAdminToursForShop(shopId: string)`, `getAdminTourById(tourId: string)`, `saveTourWithPricing(input)`, `deleteTour(tourId: string)`.
- **Extend `services/shops.ts`**:
  - Replace `rental_shop_tours: RentalShopTour[]` on `ShopWithDetails` / `ShopWithMotorcycles` with `tours: PublicShopTour[]`.
  - In `getShopByLocationAndSlug`, `getShopBySlug`, and `getShopById`, replace `rental_shop_tours (*)` with a single nested select (zero N+1 queries, bounded to 50 rows, omitting heavy v2 fields `description`, `itinerary`, `images`, `included`, `excluded`, `highlights`, `tour_extras` to keep extra SSR JSON ≤ ~30 KB):
    ```ts
    tours (
      id, shop_id, slug, name, summary, status, bike_included, tour_type, riding, style,
      duration_days, duration_nights, duration_hours, duration_text, distance_km,
      group_min, group_max, difficulty, booking_url, booking_mode, price_note, created_at,
      tour_prices (id, label, amount, currency, basis, unit, is_from, bike_model, riders_min, riders_max, room, sort_order)
    )
    ```
  - Filter `shop.tours` through `isTourPubliclyEligible` and slice to `50` in `services/shops.ts`.
  - Update `searchShops` (`hasTours` filter around line 797) and `ShopCard.tsx` (lines 68, 338) to count display-gated `tours` instead of `rental_shop_tours`.
- **Cache invalidation (`lib/cache/revalidateTours.ts`)**:
  - Mirrors `lib/cache/revalidateShopReviews.ts`: calls `clearAllTtlCaches()`, `revalidateTag('tours', { expire: 0 })`, `revalidateTag(\`tours:shop:${shopId}\`, { expire: 0 })`, and `revalidatePath(shopUrl)` (resolved via `getShopUrl(shop)`) on every admin tour create/update/delete or applied change proposal.

---

### 5. Shop Page UI

Update `components/shop/ShopDetails.tsx` and add `components/shop/ShopProductTabs.tsx` and `components/shop/TourCard.tsx`. Remove the legacy `rental_shop_tours` card (formerly at `ShopDetails.tsx:277`).

- **Header Badges** (inline under `<h1>`, alongside any Premium badge):
  - `Rentals · {fleetCount}` when `fleetCount > 0`.
  - `Guided tours · {tourCount}` when `tourCount > 0` and every active tour has `tour_type === 'guided'`, else `Tours · {tourCount}` when `tourCount > 0`.
  - Tour-only shop (`shopType === 'tour_operator'`) displays only the tours badge.
- **Header CTA**:
  - Alongside existing `contactActions` (`Visit Website`, `Call Shop`), render a `Book a tour` button (`href="#tours"`) when `tourCount > 0`. Clicking activates the Tours tab and smooth-scrolls to `#tours`.
- **Product Tab Switcher (`ShopProductTabs.tsx`, `id="tours"`)**:
  - Placed inside the main top card directly beneath the shop header (and below `ShopReviewTeaser` when present), before `What's Included`, `Rental Conditions`, `Pickup & Drop-off Locations`, and `Contact Information`.
  - Tabs: `Motorcycles {fleetCount}` | `Tours {tourCount}` (`role="tablist"`, `role="tab"`, `aria-selected`, `role="tabpanel"`).
  - **Default tab**: `'motorcycles'` when `fleetCount > 0`; `'tours'` when `fleetCount === 0 && tourCount > 0`.
  - **URL state**: Synced via `?view=tours` / `?view=motorcycles` (and `#tours` hash on initial mount) using `router.replace(..., { scroll: false })` so URLs are shareable and browser back/forward switches tabs without refetching.
  - **Edge states**:
    - `tourCount === 0`: Omit tab switcher; render `MotorcycleTable` unchanged.
    - `fleetCount === 0 && tourCount > 0`: Default to Tours tab with a concise `"Tours-only operator"` notice; do not render an empty `"0 motorcycles"` table.
- **Cross-links**:
  - Footer of Motorcycles panel (when `tourCount > 0`): button `"Guided tours available at this shop →"` switching to the Tours tab.
  - Footer of Tours panel (when `fleetCount > 0`): button `"See all rentals at this shop →"` switching to the Motorcycles tab.
- **Tour Card (`components/shop/TourCard.tsx`)**:
  - Responsive grid: `grid-cols-1 md:grid-cols-2 gap-4`.
  - Renders strictly populated fields (omitting any `null` field; no image block or placeholder in v1; no `Details` button in v1 until detail pages ship):
    1. `name` (`<h3>`)
    2. Meta line: `formatTourDuration(tour)` + `"{distance_km.toLocaleString()} km"` (when present)
    3. Price line from `selectCardDisplayPrice` (e.g. `From $1,480 per person` or `Price on request`)
    4. Tag pills: `tour_type` (`Guided` / `Self-guided` / `Rider training`), `riding` (`On-road` / `Off-road` / `Mixed`), group size (`{min}–{max} riders` / `Min {min} riders` / `Up to {max} riders`), `bike_included` (`Bike included` if `true`, `Bike extra` if `false`, omitted if `null`)
    5. 1-line `summary` (`line-clamp-2`, omitted if null)
    6. Primary CTA (`min-h-[44px]`): `Book this tour` (`request_form`), `Book on {shop.provider_name} site ↗` (`outbound_link`), or `Contact shop to book` (`contact_only`).
- **Accessibility & Mobile**:
  - Cards stack single-column on `< md`; all buttons/tabs have `min-h-[44px]` tap targets and `focus-visible:ring-2` outlines; modal implements focus trap, `role="dialog"`, `aria-modal="true"`, Escape-to-close, and focus restoration to the triggering button.

---

### 6. "Book This Tour" Flow, Lead Capture & Discord Notification

- **Booking Mode Routing**:
  - `outbound_link`: Renders `<a href={href} target="_blank" rel="noopener noreferrer">` opening the shop's tour page; fires `tour_outbound_click` plus `trackClassifiedShopAction` on click and middle-click (`isMiddleClickActivation`).
  - `request_form` (default): Fires `tour_book_click` and opens `components/shop/TourLeadModal.tsx`.
  - `contact_only`: Fires `tour_book_click` and opens a compact contact modal (or scrolls to `#shop-contact`) rendering `resolveShopContactActions({ phone, website })` with tracked clicks.
- **Lead Modal (`components/shop/TourLeadModal.tsx`)**:
  - Read-only context: tour name, shop name, formatted duration, formatted card price.
  - **Required fields**: `requested_date` (`type="date"`, `min` = today), `riders` (integer `1..20`, default `1`), `name` (1–120 chars), `email` (valid email, ≤254 chars), `consented` checkbox (explicitly states GMR stores the request and forwards it to `{shop.provider_name}`).
  - **Optional fields**: `phone` (Phone / WhatsApp, ≤40 chars), `message` (textarea, ≤2000 chars with character counter).
  - **Anti-abuse & UX**: Hidden honeypot input `company_website` (`tabIndex={-1}`, `autoComplete="off"`, `aria-hidden="true"`); submit disabled while pending; duplicate-submit guard; success screen (`"{shop.provider_name} — we've received your request for {tour.name}. Expect a reply within 24 hours."`); inline field errors and retryable error alert.
- **Lead Submission Endpoint (`app/api/tours/leads/route.ts` — `POST /api/tours/leads`)**:
  - `export const dynamic = 'force-dynamic'`; `Cache-Control: no-store, max-age=0`.
  - Rate limit via `rateLimit(request, 5, 60 * 1000)` (`lib/api/rate-limit.ts`), returning `429` + `getRateLimitHeaders` when exceeded.
  - Validate body with `tourLeadSubmissionSchema` (`lib/validation/tour-leads.ts`): `tour_id` UUID, `shop_id` UUID, `requested_date` valid ISO date `>= today` (allowing UTC-12 client timezone offset so riders west of UTC are never falsely rejected), `riders` int `1..20`, `name` 1..120, `email` valid, `phone` optional ≤40, `message` optional ≤2000, `source_page` non-empty relative path, `consented === true`.
  - **Honeypot**: If `company_website` is non-empty, return `201 { accepted: true }` without DB insert or notification.
  - **Eligibility check**: Query via `getSupabaseAdmin()` to confirm the shop is active and the tour belongs to `shop_id` and passes `isTourPubliclyEligible`. Return `404` otherwise.
  - **IP hash**: `HMAC-SHA256(TOUR_LEAD_IP_HASH_SECRET, getClientIdentifier(request))` (never stores raw IP).
  - **Duplicate guard**: If an identical `(tour_id, lower(email), requested_date)` lead exists within the last 10 minutes, return `200 { accepted: true, duplicate: true }` without inserting or re-notifying.
  - **Insert & Notify (fail-open)**: Insert into `public.tour_leads` (`status = 'new'`, `tour_name_snapshot = tour.name`). Then invoke `notifyDiscordTourLead` (`lib/notifications/discord-tour-lead.ts`) posting a JSON embed to `process.env.DISCORD_TOUR_LEADS_WEBHOOK_URL` (new env var — `rv2` currently has no Discord webhook or mail transport) with a 5s timeout (`AbortSignal.timeout(5000)`), containing shop name, tour name, requested date, riders, rider name/email/phone, message excerpt (≤400 chars), and deep link `${NEXT_PUBLIC_SITE_URL}/admin/tours/leads?lead=${lead.id}`. Update `notification_status` to `'sent'`, `'failed'`, or `'skipped'` (when env var unset). Never fail the `201` HTTP response if Discord fails.

---

### 7. Analytics (`lib/analytics/gtag.ts`)

Add tour methods under `trackEvents` in `lib/analytics/gtag.ts` (consent-gated via existing `event`/`gtag` wrapper; zero PII in payloads):

| Event | Trigger | Custom Parameters |
|---|---|---|
| `tour_view` | Once per page visit when `#tours` enters viewport (`IntersectionObserver`, threshold `0.25`) or Tours tab activates | `shop_id`, `tour_count`, `placement: 'shop_tours_tab'` |
| `tour_card_click` | Click on a tour card container/title | `tour_id`, `shop_id`, `placement: 'shop_tour_card'` |
| `tour_book_click` | Click on `Book this tour` or `Contact shop to book` | `tour_id`, `shop_id`, `booking_mode`, `placement: 'shop_tour_card'` |
| `tour_lead_submit` | Successful `201` response from `POST /api/tours/leads` | `tour_id`, `shop_id`, `riders`, `placement: 'tour_lead_modal'` |
| `tour_outbound_click` | Click or middle-click on `outbound_link` CTA (`transport_type: 'beacon'`) | `tour_id`, `shop_id`, `placement: 'shop_tour_card'` (also fires `trackClassifiedShopAction`) |

---

### 8. Admin Tour Editor & Leads Inbox

Add narrow auth helper `lib/auth/tour-auth.ts` (`isAuthorizedTourEditor`, delegating to `isAuthorizedAdmin` just like `lib/auth/review-auth.ts`) and shared Zod validator `lib/validation/tours.ts`.

- **Tour Editor (replaces `components/admin/RentalShopToursModal.tsx`)**:
  - In `app/admin/shops/page.tsx`, replace the modal trigger with a **Tours ({active}/{total})** link to `/admin/shops/[shopId]/tours`.
  - **Routes**:
    - `/admin/shops/[shopId]/tours`: Lists all tours for the shop (all statuses) with warning badges (`draft — missing price`, `missing duration`, `no booking target`), display-gate pass/fail indicator, and **New Tour** button.
    - `/admin/shops/[shopId]/tours/new` and `/admin/shops/[shopId]/tours/[tourId]`: Full-page structured editor covering all `tours` fields, `booking_mode` + `booking_url`, `price_note`, an interactive **`tour_prices` grid** (add/remove/reorder rows: `label`, `amount`, `currency` dropdown defaulting to shop country currency, `basis`, `unit`, `is_from`, `bike_model`, `riders_min/max`, `room`), and a **`tour_extras` grid** (`name`, `amount`, `currency`, `unit`, `note`).
  - **API Endpoints**:
    - `GET / POST /api/admin/shops/[shopId]/tours`
    - `GET / PATCH / DELETE /api/admin/tours/[tourId]`
    - All guarded by `isAuthorizedTourEditor(req)` (`401` on failure), validated via `lib/validation/tours.ts`, persisted via `save_tour_with_pricing`, and followed by `revalidateTourCaches`.
- **Tour Leads Inbox (`/admin/tours/leads`)**:
  - Top-level **Tour Leads** card on `app/admin/page.tsx` displaying `new` lead count; per-shop shortcut link from `/admin/shops`.
  - Filterable by `status` (`new | contacted | quoted | won | lost`), `shopId`, `tourId`, and `from`/`to` date range.
  - Lead detail panel showing full submission, `notification_status`, `source_page`, editable `admin_notes`, and status transition control (`PATCH /api/admin/tours/leads/[leadId]`).
  - CSV export at `GET /api/admin/tours/leads/export` (same query filters; escapes leading `=`, `+`, `-`, `@` to prevent spreadsheet formula injection).

---

### 9. Change Proposals, Agent Pipeline & MCP Tools (v1)

- **Schema & Types**:
  - Migration `supabase/migrations/20261227020000_add_tour_proposal_entity_type.sql`:
    ```sql
    ALTER TYPE public.proposal_entity_type ADD VALUE IF NOT EXISTS 'tour';
    ```
  - Regenerate `lib/supabase/database.types.ts` via `npx supabase gen types typescript` after applying migrations.
- **Proposal Pipeline (`services/change-proposals.ts`)**:
  - Accept `entity_type: 'tour'` with `action: 'add' | 'update' | 'delist'` (`entity_id = tour.id` on `update`/`delist`, `null` on `add`).
  - `proposed_data` holds normalized tour fields plus optional `prices: TourPriceInput[]` and `extras: TourExtraInput[]`.
  - **Validator rules** (reusing `lib/validation/tours.ts`): reject unknown `shop_id`, blank `name`, non-ISO-3 `currency`, `amount <= 0` or non-numeric amount, missing `duration_days`/`duration_hours` when `status === 'active'`, `booking_mode === 'outbound_link'` without valid `http(s)://` `booking_url`, duplicate normalized tour name within the same shop, and more than one `is_from = true` row with `basis = 'rental_included'`. Agents must record `source_url` and place ambiguous supplier pricing text into `price_note` with empty `prices`.
  - **Apply semantics**: `add` calls `save_tour_with_pricing`; `update` patches tour fields and replaces `tour_prices`/`tour_extras` when included; `delist` sets `status = 'unavailable'` (soft delist preserving `tour_leads`). Every applied tour item calls `revalidateTourCaches`.
- **Review UI (`components/admin/ChangeProposalDiffViewer.tsx`)**:
  - Add a **Tours** diff section (`items.filter((i) => i.entity_type === 'tour')`) showing side-by-side field changes plus structured table diffs for `tour_prices` and `tour_extras`.
- **Agent Tasks (`app/api/agent/tasks/route.ts`)**:
  - Include the shop's existing `tours` (id, slug, name, status, duration, prices summary, `source_url`) in the shop crawl task payload so ingestion agents can diff and propose `entity_type: 'tour'` items.
- **MCP Tools (`app/api/mcp/[transport]/route.ts` + `/api/v1/tours` REST endpoints)**:
  - Read-only key: `list_tours` (`shopId`, `status`), `get_tour` (`id` or `slug`).
  - Admin key (enforcing `lib/validation/tours.ts`): `create_tour`, `update_tour`, `delete_tour`, `set_tour_prices`, `set_tour_extras`.

---

### 10. SEO & Structured Data

- **`generateTourSchema` (`lib/seo/structured-data.tsx`)**:
  - Update signature to accept `PublicShopTour[]` plus `{ shopName, shopUrl }`.
  - **Never invent `description`**: include `description` only when `tour.summary?.trim()` is non-empty; omit the key otherwise (removes the legacy `"${tour.name} motorcycle tour"` string).
  - Format `duration` as ISO 8601 (`P${duration_days}D` or `PT${duration_hours}H`).
  - Emit `distance: "${distance_km} km"` only when `distance_km != null`.
  - Emit `offers` (`@type: 'Offer'`) **only** when `tour.tour_prices.length > 0`, populated from `selectCardDisplayPrice` (`price`, `priceCurrency`, `url: booking_mode === 'outbound_link' ? booking_url : "${SITE_CONFIG.url}${shopUrl}#tours"`). Do **not** emit `availability` (GMR has no live seat availability). Omit `offers` entirely for `Price on request` tours.
  - Set `provider` to `{ '@type': 'LocalBusiness', name: shopName, url: "${SITE_CONFIG.url}${shopUrl}" }` (fixing the legacy attribution to `SITE_CONFIG.name`).
- **Shop Page Metadata (`app/shop/[country]/[city]/[slug]/page.tsx` & `lib/seo/config.ts`)**:
  - Pass `shopType` and `tourCount` to `generateShopSEO`: when `shopType === 'both'` and no custom `business_description` exists, include guided tours in the default meta description; when `shopType === 'tour_operator'`, use tour-focused fallback title/description instead of `"motorcycle rentals"`.

## Out of Scope

- Standalone tour detail pages (`/tour/[country]/[city]/[slug]`), `/tours` browse index, `/tours/[country]` pages, and tour sitemap entries (v2).
- Public search/browse UI filter for `hasTours` or `shop_type` (v2; backend `hasTours` filter is updated to query `tours` for backwards compatibility).
- Currency conversion or synthetic per-day price division (prohibited by ADR 0023).
- Real-time availability calendars, seat inventory, deposits, or online checkout/payments.
- Automated direct lead delivery to rental shops via email or WhatsApp (v1 delivers to Admin Inbox + Discord for manual forwarding).
- Reactivating the 7 inactive shops with tours (tracked as a separate data-hygiene task).
- Rendering tour `images`, day-by-day `itinerary`, `included`/`excluded` lists, or full multi-row price ladders on shop page cards (stored in DB and editable in admin, rendered on v2 detail pages).
- Dropping the legacy `public.rental_shop_tours` table in the initial release (retained read-only for 14 days).

## Open Items & Dependencies

1. **Shop contact channels (post-v1)**: Add nullable `email` and `whatsapp` columns on `rental_shops` plus per-shop opt-in before enabling direct automated lead forwarding.
2. **Incomplete tour backfill**: Re-crawl the 61 existing tour shops (and active shops in TH/VN/KH/GR/ES/IT/NP) via the new `entity_type: 'tour'` proposal flow to populate duration/pricing on migrated `draft` rows.
3. **Inactive tour suppliers**: Separately review the 7 inactive shops with tours (including Himalayan Motorbike Tour, Ride Asia, Angie & Deme Dreams, and Vespa Tour of Rome) to decide on reactivation policy.
4. **Deployment env vars**: Provision `DISCORD_TOUR_LEADS_WEBHOOK_URL` and `TOUR_LEAD_IP_HASH_SECRET` before enabling lead capture in production.
5. **Post-soak cleanup**: After 14 days with zero reads on `rental_shop_tours`, ship a follow-up migration to drop `public.rental_shop_tours` and delete `services/rental-shop-tours.ts`.

## Testing Decisions

Verify observable behavior at public and service boundaries using Jest (`__tests__/`):

1. **Domain Helpers, Display Gate & Migration Parsers (`__tests__/lib/tours.test.ts`)**:
   - `isTourPubliclyEligible`: enforces `status === 'active'`, duration requirement, and priced / `price_note` / `contact_only` branches; rejects incomplete drafts and zero/negative amounts.
   - `deriveShopType`: `rental_only`, `tour_operator`, and `both` transitions.
   - `selectCardDisplayPrice`: prefers lowest `rental_included` row over `own_bike`/`pillion`/`extra`, applies `"From "` on `is_from` or multi-band tours, formats USD/EUR/THB/VND via `Intl.NumberFormat` without conversion, returns `"Price on request"` when unpriced.
   - Migration parsing utilities: currency cleanup (`'€  '` → `'EUR'`, `'฿'` → `'THB'`), duration extraction without inventing numbers, unambiguous single-price extraction vs. routing ranges/multi-band strings to `price_note`.
2. **Lead Submission API & Notification Seams (`__tests__/api/tour-leads.test.ts`)**:
   - Happy path `POST /api/tours/leads` inserts `tour_leads`, hashes IP (no raw IP stored), sends Discord webhook embed, returns `201`.
   - Fail-open resilience: Discord 500/timeout marks `notification_status = 'failed'` while still returning `201`.
   - Anti-abuse & validation: honeypot silent `201` with zero DB write, rate limit `429` on 6th request/min, 10-minute duplicate suppression, rejection of past dates, `riders` outside `1..20`, invalid email, missing consent, >2000 char message, draft tours, and inactive shops.
3. **Admin Tour & Leads APIs (`__tests__/api/admin-tours.test.ts`)**:
   - `401` on unauthenticated calls across all `/api/admin/shops/[shopId]/tours`, `/api/admin/tours/[tourId]`, and `/api/admin/tours/leads` routes.
   - Atomic save of `tours` + `tour_prices` + `tour_extras`, validation parity with proposal validator, `revalidateTourCaches` (`revalidateTag` + `revalidatePath`) calls, lead status updates, and CSV export formula-injection escaping.
4. **Change Proposals for Tours (`__tests__/services/change-proposals-tours.test.ts`)**:
   - Staging and applying `entity_type: 'tour'` `add` / `update` / `delist` items; validator rejections (missing duration on active, non-ISO currency, duplicate shop tour name, outbound without URL); soft delist to `unavailable` preserving `tour_leads`.
5. **Shop Page UI & Booking Flows (`__tests__/components/shop-tours.test.tsx`)**:
   - Header badges (`Rentals · 52`, `Guided tours · 9`), `"Book a tour"` CTA anchor, tab switcher defaults (`motorcycles` when fleet > 0; `tours` with tours-only notice when fleet = 0), URL `?view=tours` / `#tours` state, and unchanged layout when a shop has zero eligible tours.
   - `TourCard` renders verbatim price and populated tags only, omits null distance/summary/image block, renders no `Details` button, and hides incomplete tours.
   - Booking mode routing: `outbound_link` external anchor + `tour_outbound_click`; `request_form` modal validation, Esc-to-close, submit lifecycle, and `tour_lead_submit`; `contact_only` fallback.
6. **Structured Data (`__tests__/lib/seo-tours.test.ts`)**:
   - `generateTourSchema` omits `description` when `summary` is null (never emits `"motorcycle tour"`), emits `Offer` only when `tour_prices` exist, attributes `provider` to the shop, and emits ISO 8601 duration.
