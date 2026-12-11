import Link from 'next/link';
import {
  ArrowRightIcon,
  CalendarDaysIcon,
  DocumentTextIcon,
  ShieldCheckIcon,
} from '@heroicons/react/24/outline';
import {
  DISCLOSURE_TYPE_SHORT_LABELS,
  formatReviewDate,
  getReviewUrl,
  REVIEW_TYPE_LABELS,
  type ShopReviewType,
} from '@/lib/shop-reviews';
import type { PublicShopReviewTeaser } from '@/services/shop-reviews';

interface ShopReviewTeaserProps {
  reviews: PublicShopReviewTeaser[];
}

const REVIEW_TYPE_BADGE_CLASSES: Record<ShopReviewType, string> = {
  rented: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  guided_tour: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  visited: 'bg-amber-50 text-amber-900 border-amber-200',
};

/**
 * Compact editorial teaser card rendered on /shop/[country]/[city]/[slug]
 * ONLY when the shop has one or more published GMR reviews.
 * Returns null when empty so unreviewed shop pages remain completely unchanged.
 */
export default function ShopReviewTeaser({ reviews }: ShopReviewTeaserProps) {
  if (!reviews || reviews.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Global Moto Rentals editorial reviews"
      className="rounded-lg border border-blue-200 bg-gradient-to-br from-blue-50/70 via-white to-slate-50 p-5 shadow-sm"
    >
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-blue-700 mb-3">
        <DocumentTextIcon className="w-4 h-4" />
        <span>
          {reviews.length === 1 ? 'GMR Editorial Review' : `GMR Editorial Reviews (${reviews.length})`}
        </span>
      </div>

      <div className="divide-y divide-gray-200">
        {reviews.map((review) => {
          const visitDate = formatReviewDate(review.visitDate);
          const hasNonIndependentDisclosure =
            review.disclosureType && review.disclosureType !== 'independent';

          return (
            <div
              key={review.id}
              className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {review.reviewType && (
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${REVIEW_TYPE_BADGE_CLASSES[review.reviewType]}`}
                    >
                      {REVIEW_TYPE_LABELS[review.reviewType]}
                    </span>
                  )}

                  {review.disclosureType && (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${
                        hasNonIndependentDisclosure
                          ? 'bg-amber-50 text-amber-900 border-amber-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      <ShieldCheckIcon className="w-3.5 h-3.5" />
                      {DISCLOSURE_TYPE_SHORT_LABELS[review.disclosureType]}
                    </span>
                  )}

                  {visitDate && (
                    <span className="inline-flex items-center gap-1 text-xs text-gray-500">
                      <CalendarDaysIcon className="w-3.5 h-3.5" />
                      Visited {visitDate}
                    </span>
                  )}
                </div>

                <h2 className="text-base font-bold text-gray-900">
                  <Link
                    href={getReviewUrl(review.slug)}
                    className="hover:text-blue-700 transition-colors"
                  >
                    {review.title}
                  </Link>
                </h2>

                {review.verdict && (
                  <p className="text-sm text-gray-700 leading-relaxed line-clamp-2">
                    {review.verdict}
                  </p>
                )}

                {review.disclosureNote && (
                  <p className="text-xs text-gray-600">
                    Disclosure: {review.disclosureNote}
                  </p>
                )}
              </div>

              <div className="flex-shrink-0">
                <Link
                  href={getReviewUrl(review.slug)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
                >
                  Read review
                  <ArrowRightIcon className="w-4 h-4" />
                </Link>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
