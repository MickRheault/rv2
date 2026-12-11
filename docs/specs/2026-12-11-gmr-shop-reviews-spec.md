# Spec: GMR Shop Reviews (`/reviews/[slug]`)

- **Issue**: #256
- **Date**: 2026-12-11
- **Status**: Approved for Implementation

## Problem Statement

Global Moto Rentals currently displays aggregated shop profiles, motorcycle fleets, and third-party Google ratings, but has no way for the GMR team to write and publish signed, first-hand editorial reviews of motorcycle rental shops (whether from a shop visit, a self-guided motorcycle rental, or a guided tour with the shop).

## Solution

Add a native **GMR Shop Reviews** publishing workflow directly inside `rv2` backed by Supabase Postgres, Supabase Storage, Next.js App Router ISR with immediate cache invalidation, and a dynamic review sitemap:

1. **Supabase Schema & Storage**:
   - New `public.shop_reviews` table linked to `public.rental_shops(id)` (`ON DELETE CASCADE`), allowing multiple reviews per shop branch (e.g., a self-guided rental review and a guided tour review for the same shop).
   - Independent `slug` (`UNIQUE`), auto-seeded from the shop slug, editable while in draft, and locked once first published (`slug_locked_at` / `first_published_at`) so public URLs survive shop slug renames.
   - Only `title`, `slug`, and `body_markdown` are required to publish; all editorial metadata fields (`review_type`, `verdict`, `author_name`, `author_title`, `visit_date`, `disclosure_type`, `disclosure_note`, `photos`) are optional and rendered only when present.
   - Strict RLS: anonymous/public reads can ONLY select `status = 'published'` rows; all draft reads and writes require authorized admin (`public.is_admin()`).
   - Dedicated Supabase Storage bucket `shop-review-photos` (public read, admin-only write/delete) with browser-side resize/WebP compression (stripping phone EXIF/GPS metadata) and immutable cache headers to protect Supabase Free-tier storage and egress.

2. **Admin Authoring & Preview (`/admin/reviews`, `/admin/shops/[shopId]/reviews`)**:
   - Reuse the existing `admin` role via a dedicated `isAuthorizedReviewEditor()` helper (`lib/auth/review-auth.ts`) so a narrower `editor` role can be introduced later without refactoring routes.
   - Add a **Reviews** action button (with count/status indicator) per shop row in `/admin/shops`, plus a top-level **Shop Reviews** card on `/admin` linking to `/admin/reviews`.
   - Full-page editor (`/admin/shops/[shopId]/reviews/new` and `/admin/shops/[shopId]/reviews/[reviewId]`) supporting:
     - Save Draft, Publish, Unpublish, Delete.
     - Optional structured fields: `review_type` (`visited`, `rented`, `guided_tour`), short `verdict`, `author_name`, `author_title`, `visit_date`, `disclosure_type` (`independent`, `discounted`, `comped`, `shop_arranged`, `sponsored`), `disclosure_note`, and ordered original `photos` (with alt text, captions, cover toggle, and one-click Markdown insertion).
     - Blank Markdown editor by default with an optional manual **"Insert outline"** button (booking, bike/gear condition, pickup/return, fees/deposit, what worked, what didn't, who the shop suits) and live side-by-side/tabbed preview.
     - Admin-only **Full-page Preview** (`/admin/shops/[shopId]/reviews/[reviewId]/preview`) using the exact public article renderer; public `/reviews/[slug]` always returns `404` for drafts/unpublished reviews.

3. **Public Article, Shop Teaser & Dynamic Review Sitemap**:
   - Standalone article at `/reviews/[slug]` (`revalidate = 86400`) rendering:
     - Optional review-type badge (**Rented & ridden by GMR**, **Guided tour with GMR**, or **Visited by GMR — no rental**), title, short verdict, author byline, visit date, disclosure callout (when provided), cover/gallery photos, sanitized Markdown (`react-markdown` + `rehype-sanitize`), automatic dated-pricing observation disclaimer, and a live link back to the exact linked shop branch via `shop_id` (always resolving the shop's current canonical URL even if its slug changes).
     - `Article` JSON-LD (no star ratings) and OpenGraph/canonical metadata.
   - Compact **GMR Review** teaser card near the top of `/shop/[country]/[city]/[slug]` (below the shop header/summary, above the motorcycle table) when the shop has one or more published reviews; shops with zero published reviews render unchanged.
   - Dynamic review sitemap at `/reviews/sitemap.xml` (registered in `next-sitemap.config.js` `additionalSitemaps` and `public/robots.txt`).

4. **Immediate Warm-Cache Invalidation**:
   - Publishing, updating, unpublishing, or deleting a review immediately invalidates:
     - `/reviews/[slug]` (and prior slug if changed)
     - `/reviews/sitemap.xml`
     - The linked shop page `/shop/[country]/[city]/[slug]` (plus in-memory TTL caches)
     - Tagged cache keys (`shop-reviews`, `shop-review:<slug>`, `shop-reviews:shop:<shopId>`, `shop-reviews-sitemap`) via `revalidateTag(..., { expire: 0 })` and `revalidatePath(...)`.

## Out of Scope

- Public user submissions, star ratings, comments, or dedicated public reviews hub index page.
- Multi-step editorial approval workflows.
- Receipt or rental contract storage.
- Foreign keys to `rental_shop_tours` or `motorcycle_rentals` (reviews link to `shop_id` only).
- AI Chat / MCP tool integration.
- Authoring the live pilot review article (left for the GMR team in `/admin` post-deploy).

## Testing Decisions

Verify observable behavior at public boundaries:
1. **Validation, Slug, & Helpers (`__tests__/lib/shop-reviews.test.ts`)**: Slug normalization/generation, publish validation (only title/slug/body required; optional metadata tolerated), slug lock enforcement after first publish, photo metadata validation, and HTML/Markdown sanitization safety.
2. **Admin & Public API Seams (`__tests__/api/admin-shop-reviews.test.ts`, `__tests__/api/reviews-sitemap.test.ts`)**: Unauthorized (`401`) blocking on all admin read/write/upload endpoints, draft creation/editing/publishing/unpublishing/deleting, slug immutability once published, warm-cache invalidation calls (`revalidatePath` + `revalidateTag` for article, shop page, and sitemap), and dynamic `/reviews/sitemap.xml` inclusion/exclusion across publish and unpublish transitions.
3. **Public Article & Shop Teaser UI (`__tests__/components/shop-reviews.test.tsx`)**: Article rendering with and without optional fields, rental vs. guided-tour vs. visit-only badges, disclosure callout, dated-pricing notice, link back to live shop URL after shop slug change, and shop teaser rendering vs. completely unchanged shop view when no published reviews exist.
