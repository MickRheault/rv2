import { cache } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import ShopReviewArticle from '@/components/reviews/ShopReviewArticle';
import { generateMetadata as generateSEOMetadata } from '@/lib/seo/config';
import {
  generateShopReviewArticleSchema,
  StructuredData,
} from '@/lib/seo/structured-data';
import { getCoverPhoto, REVIEW_TYPE_LABELS } from '@/lib/shop-reviews';
import { shopReviewsService } from '@/services/shop-reviews';

export const revalidate = 86400; // Revalidate every 24h; immediately purged on publish/unpublish

const getPublishedReview = cache(async (slug: string) => {
  return shopReviewsService.getPublishedReviewBySlug(slug);
});

interface ReviewPageProps {
  params: Promise<{
    slug: string;
  }>;
}

export async function generateMetadata({
  params,
}: ReviewPageProps): Promise<Metadata> {
  const { slug } = await params;
  const review = await getPublishedReview(slug);

  if (!review) {
    return {
      title: 'Review Not Found | Global Moto Rentals',
      description: 'The requested review could not be found.',
      robots: { index: false, follow: false },
    };
  }

  const coverPhoto = getCoverPhoto(review.photos);
  const typeLabel = review.reviewType ? REVIEW_TYPE_LABELS[review.reviewType] : null;
  const fallbackDescription = [
    typeLabel,
    review.shop?.name ? `First-hand review of ${review.shop.name}` : 'First-hand shop review',
    review.shop?.city ? `in ${review.shop.city}` : null,
  ]
    .filter(Boolean)
    .join(' — ');

  return generateSEOMetadata({
    title: review.title,
    description: review.verdict || fallbackDescription,
    url: `/reviews/${review.slug}`,
    type: 'article',
    images: coverPhoto ? [coverPhoto.url] : undefined,
  });
}

export default async function ShopReviewPage({ params }: ReviewPageProps) {
  const { slug } = await params;
  const review = await getPublishedReview(slug);

  if (!review) {
    notFound();
  }

  const coverPhoto = getCoverPhoto(review.photos);
  const articleSchema = generateShopReviewArticleSchema({
    slug: review.slug,
    title: review.title,
    verdict: review.verdict,
    authorName: review.authorName,
    publishedAt: review.publishedAt,
    updatedAt: review.updatedAt,
    coverImageUrl: coverPhoto?.url ?? null,
    shop: review.shop,
  });

  return (
    <>
      <StructuredData schema={articleSchema} />
      <div className="min-h-screen bg-white">
        <ShopReviewArticle review={review} />
      </div>
    </>
  );
}
