'use client';

import Link from 'next/link';
import Image from 'next/image';
import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import {
  ArrowLeftIcon,
  BuildingStorefrontIcon,
  CalendarDaysIcon,
  InformationCircleIcon,
  MapPinIcon,
  ShieldCheckIcon,
  UserIcon,
} from '@heroicons/react/24/outline';
import {
  DISCLOSURE_TYPE_LABELS,
  formatDatedPricingDisclaimer,
  formatReviewDate,
  getCoverPhoto,
  REVIEW_TYPE_LABELS,
  type ShopReviewDisclosureType,
  type ShopReviewPhoto,
  type ShopReviewType,
} from '@/lib/shop-reviews';

export interface ShopReviewArticleData {
  id?: string;
  slug: string;
  status: 'draft' | 'published';
  title: string;
  verdict?: string | null;
  bodyMarkdown: string;
  reviewType?: ShopReviewType | null;
  authorName?: string | null;
  authorTitle?: string | null;
  visitDate?: string | null;
  disclosureType?: ShopReviewDisclosureType | null;
  disclosureNote?: string | null;
  photos?: ShopReviewPhoto[];
  publishedAt?: string | null;
  updatedAt?: string | null;
  shop?: {
    id: string;
    name: string;
    slug: string;
    city?: string | null;
    country?: string | null;
    address?: string | null;
    url: string;
  } | null;
}

interface ShopReviewArticleProps {
  review: ShopReviewArticleData;
  isPreview?: boolean;
  backHref?: string;
  backLabel?: string;
}

const REVIEW_TYPE_BADGE_CLASSES: Record<ShopReviewType, string> = {
  rented: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  guided_tour: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  visited: 'bg-amber-50 text-amber-900 border-amber-200',
};

export default function ShopReviewArticle({
  review,
  isPreview = false,
  backHref,
  backLabel,
}: ShopReviewArticleProps) {
  const photos = review.photos ?? [];
  const coverPhoto = getCoverPhoto(photos);
  const galleryPhotos = coverPhoto
    ? photos.filter((photo) => photo.url !== coverPhoto.url)
    : photos;

  const formattedVisitDate = formatReviewDate(review.visitDate);
  const formattedPublishedDate = formatReviewDate(review.publishedAt);
  const pricingDisclaimer = formatDatedPricingDisclaimer(review.visitDate);

  const shopLocation = [review.shop?.city, review.shop?.country]
    .filter(Boolean)
    .join(', ');

  const hasDisclosure = Boolean(review.disclosureType || review.disclosureNote);
  const isNonIndependentDisclosure =
    review.disclosureType !== null &&
    review.disclosureType !== undefined &&
    review.disclosureType !== 'independent';

  return (
    <article className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      {isPreview && (
        <div
          role="status"
          className="mb-6 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex flex-wrap items-center justify-between gap-3"
        >
          <div>
            <span className="font-semibold">
              {review.status === 'published' ? 'Admin Preview (Published)' : 'Draft Preview'}
            </span>{' '}
            — visible only to authorized GMR editors.
          </div>
          {backHref && (
            <Link
              href={backHref}
              className="inline-flex items-center gap-1.5 font-medium text-amber-950 underline hover:no-underline"
            >
              <ArrowLeftIcon className="w-4 h-4" />
              {backLabel || 'Back to editor'}
            </Link>
          )}
        </div>
      )}

      {/* Top link back to shop branch */}
      {review.shop && (
        <div className="mb-6">
          <Link
            href={review.shop.url}
            className="inline-flex items-center gap-2 text-sm font-medium text-blue-600 hover:text-blue-700"
          >
            <ArrowLeftIcon className="w-4 h-4" />
            View {review.shop.name} on Global Moto Rentals
          </Link>
        </div>
      )}

      {/* Article Header */}
      <header className="space-y-4 mb-8">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold uppercase tracking-wide bg-slate-100 text-slate-800 border border-slate-200">
            GMR Review
          </span>
          {review.reviewType && (
            <span
              className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold border ${REVIEW_TYPE_BADGE_CLASSES[review.reviewType]}`}
            >
              {REVIEW_TYPE_LABELS[review.reviewType]}
            </span>
          )}
        </div>

        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-gray-900">
          {review.title || 'Untitled Review'}
        </h1>

        {review.verdict && (
          <p className="text-lg text-gray-700 leading-relaxed border-l-4 border-blue-600 pl-4 py-1 bg-slate-50 rounded-r-md">
            {review.verdict}
          </p>
        )}

        {/* Byline & Visit Metadata */}
        {(review.authorName || formattedVisitDate || formattedPublishedDate || review.shop) && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-sm text-gray-600 border-t border-gray-200">
            {review.authorName && (
              <div className="inline-flex items-center gap-1.5">
                <UserIcon className="w-4 h-4 text-gray-400" />
                <span className="font-medium text-gray-900">{review.authorName}</span>
                {review.authorTitle && (
                  <span className="text-gray-500">· {review.authorTitle}</span>
                )}
              </div>
            )}

            {formattedVisitDate && (
              <div className="inline-flex items-center gap-1.5">
                <CalendarDaysIcon className="w-4 h-4 text-gray-400" />
                <span>Visited {formattedVisitDate}</span>
              </div>
            )}

            {formattedPublishedDate && (
              <div className="text-gray-500">
                Published {formattedPublishedDate}
              </div>
            )}

            {review.shop && (
              <div className="inline-flex items-center gap-1.5">
                <MapPinIcon className="w-4 h-4 text-gray-400" />
                <Link
                  href={review.shop.url}
                  className="text-blue-600 hover:underline font-medium"
                >
                  {review.shop.name}
                  {shopLocation ? ` (${shopLocation})` : ''}
                </Link>
              </div>
            )}
          </div>
        )}
      </header>

      {/* Disclosure Callout (only shown when disclosure info is provided) */}
      {hasDisclosure && (
        <section
          aria-label="Editorial disclosure"
          className={`mb-8 rounded-lg border px-4 py-3.5 text-sm ${
            isNonIndependentDisclosure
              ? 'border-amber-200 bg-amber-50 text-amber-950'
              : 'border-slate-200 bg-slate-50 text-slate-800'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <ShieldCheckIcon className="w-5 h-5 mt-0.5 flex-shrink-0" />
            <div className="space-y-1">
              <div className="font-semibold">
                Disclosure
                {review.disclosureType
                  ? `: ${DISCLOSURE_TYPE_LABELS[review.disclosureType]}`
                  : ''}
              </div>
              {review.disclosureNote && (
                <p className="leading-relaxed">{review.disclosureNote}</p>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Cover Photo */}
      {coverPhoto && (
        <figure className="mb-8">
          <div className="relative w-full aspect-[16/10] rounded-xl overflow-hidden bg-gray-100 border border-gray-200">
            <Image
              src={coverPhoto.url}
              alt={coverPhoto.alt || review.title || 'Shop review photo'}
              fill
              sizes="(max-width: 896px) 100vw, 896px"
              className="object-cover"
              priority={!isPreview}
              unoptimized={coverPhoto.url.startsWith('blob:') || coverPhoto.url.startsWith('data:')}
            />
          </div>
          {coverPhoto.caption && (
            <figcaption className="mt-2 text-sm text-gray-500 text-center">
              {coverPhoto.caption}
            </figcaption>
          )}
        </figure>
      )}

      {/* Markdown Body */}
      <div className="prose prose-slate max-w-none prose-headings:text-gray-900 prose-p:text-gray-700 prose-a:text-blue-600 prose-a:no-underline hover:prose-a:underline prose-img:rounded-lg prose-img:shadow-sm">
        {review.bodyMarkdown.trim().length > 0 ? (
          <ReactMarkdown
            rehypePlugins={[rehypeSanitize]}
            components={{
              a: ({ node: _node, ...props }) => {
                const href = props.href || '';
                const isExternal =
                  href.startsWith('http://') || href.startsWith('https://');
                return (
                  <a
                    {...props}
                    target={isExternal ? '_blank' : undefined}
                    rel={isExternal ? 'noopener noreferrer' : undefined}
                  />
                );
              },
              img: ({ node: _node, ...props }) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  {...props}
                  alt={props.alt || ''}
                  className="max-w-full h-auto rounded-lg"
                  loading="lazy"
                />
              ),
            }}
          >
            {review.bodyMarkdown}
          </ReactMarkdown>
        ) : (
          <p className="text-gray-400 italic">No article content written yet.</p>
        )}
      </div>

      {/* Additional Original Photos Gallery */}
      {galleryPhotos.length > 0 && (
        <section aria-label="Original photos" className="mt-10 pt-8 border-t border-gray-200">
          <h2 className="text-xl font-bold text-gray-900 mb-4">Photos from our visit</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            {galleryPhotos.map((photo, index) => (
              <figure key={`${photo.url}-${index}`} className="space-y-2">
                <div className="relative w-full aspect-[4/3] rounded-lg overflow-hidden bg-gray-100 border border-gray-200">
                  <Image
                    src={photo.url}
                    alt={photo.alt || `${review.title || 'Shop review'} photo ${index + 2}`}
                    fill
                    sizes="(max-width: 640px) 100vw, 420px"
                    className="object-cover"
                    unoptimized={photo.url.startsWith('blob:') || photo.url.startsWith('data:')}
                  />
                </div>
                {photo.caption && (
                  <figcaption className="text-sm text-gray-600">{photo.caption}</figcaption>
                )}
              </figure>
            ))}
          </div>
        </section>
      )}

      {/* Automatic Dated-Pricing Observation Notice */}
      <aside
        aria-label="Pricing notice"
        className="mt-10 rounded-lg border border-blue-100 bg-blue-50/70 px-4 py-3.5 text-sm text-blue-950 flex items-start gap-2.5"
      >
        <InformationCircleIcon className="w-5 h-5 mt-0.5 flex-shrink-0 text-blue-600" />
        <p className="leading-relaxed">{pricingDisclaimer}</p>
      </aside>

      {/* Bottom Shop Card */}
      {review.shop && (
        <section
          aria-label="Reviewed shop"
          className="mt-8 rounded-xl border border-gray-200 bg-white p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
              <BuildingStorefrontIcon className="w-4 h-4" />
              Reviewed Shop Branch
            </div>
            <h2 className="text-lg font-bold text-gray-900">{review.shop.name}</h2>
            {(shopLocation || review.shop.address) && (
              <p className="text-sm text-gray-600">
                {review.shop.address || shopLocation}
              </p>
            )}
          </div>
          <Link
            href={review.shop.url}
            className="inline-flex items-center justify-center rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
          >
            View shop &amp; current rates
          </Link>
        </section>
      )}
    </article>
  );
}
