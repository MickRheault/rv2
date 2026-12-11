'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeftIcon,
  ArrowTopRightOnSquareIcon,
  DocumentTextIcon,
  EyeIcon,
  PencilIcon,
  PlusIcon,
} from '@heroicons/react/24/outline';
import { Alert, Badge, Button, Card, Spinner } from '@/components/ui';
import {
  formatReviewDate,
  getReviewUrl,
  REVIEW_TYPE_SHORT_LABELS,
} from '@/lib/shop-reviews';
import type { ShopReviewRecord } from '@/services/shop-reviews';

export default function AdminShopReviewsListPage() {
  const params = useParams<{ shopId: string }>();
  const shopId = params?.shopId;

  const [shop, setShop] = useState<ShopReviewRecord['shop']>(null);
  const [reviews, setReviews] = useState<ShopReviewRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!shopId) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/admin/reviews?shopId=${encodeURIComponent(shopId)}`
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to load shop reviews');
      }
      setShop(data.shop ?? null);
      setReviews(data.reviews ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load shop reviews');
    } finally {
      setLoading(false);
    }
  }, [shopId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="bg-white shadow-sm border-b">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link href="/admin/shops">
              <Button variant="ghost" size="sm">
                <ArrowLeftIcon className="w-4 h-4 mr-1.5" />
                Back to Shops
              </Button>
            </Link>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">
                {shop ? `${shop.name} — Reviews` : 'Shop Reviews'}
              </h1>
              {shop && (
                <p className="text-sm text-gray-600">
                  {[shop.city, shop.country].filter(Boolean).join(', ')}{' '}
                  ·{' '}
                  <Link href={shop.url} target="_blank" className="text-blue-600 hover:underline">
                    View shop page
                  </Link>
                </p>
              )}
            </div>
          </div>

          {shopId && (
            <Link href={`/admin/shops/${shopId}/reviews/new`}>
              <Button variant="primary">
                <PlusIcon className="w-4 h-4 mr-1.5" />
                Write review
              </Button>
            </Link>
          )}
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {error && (
          <Alert variant="error" title="Error">
            {error}
          </Alert>
        )}

        <Card padding="none" className="overflow-hidden">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Spinner size="lg" />
              <span className="ml-3 text-gray-600">Loading reviews...</span>
            </div>
          ) : reviews.length === 0 ? (
            <div className="text-center py-12 px-4">
              <DocumentTextIcon className="w-10 h-10 mx-auto text-gray-400 mb-3" />
              <p className="text-gray-700 font-medium">No reviews for this shop yet</p>
              <p className="text-sm text-gray-500 mt-1 mb-4">
                Write a review for a shop visit, self-guided rental, or guided tour.
              </p>
              {shopId && (
                <Link href={`/admin/shops/${shopId}/reviews/new`}>
                  <Button variant="primary">Write first review</Button>
                </Link>
              )}
            </div>
          ) : (
            <div className="divide-y divide-gray-200">
              {reviews.map((review) => (
                <div
                  key={review.id}
                  className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-gray-50"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={review.status === 'published' ? 'success' : 'warning'}
                        size="sm"
                      >
                        {review.status === 'published' ? 'Published' : 'Draft'}
                      </Badge>
                      {review.reviewType && (
                        <span className="text-xs font-medium text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">
                          {REVIEW_TYPE_SHORT_LABELS[review.reviewType]}
                        </span>
                      )}
                      {review.visitDate && (
                        <span className="text-xs text-gray-500">
                          Visited {formatReviewDate(review.visitDate)}
                        </span>
                      )}
                    </div>
                    <h2 className="text-base font-semibold text-gray-900">
                      {review.title || '(Untitled draft)'}
                    </h2>
                    <p className="text-xs text-gray-500 font-mono">
                      /reviews/{review.slug}
                    </p>
                    {review.verdict && (
                      <p className="text-sm text-gray-600 line-clamp-2">{review.verdict}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Link
                      href={`/admin/shops/${shopId}/reviews/${review.id}/preview`}
                      target="_blank"
                    >
                      <Button variant="outline" size="sm">
                        <EyeIcon className="w-4 h-4 mr-1" />
                        Preview
                      </Button>
                    </Link>
                    {review.status === 'published' && (
                      <Link href={getReviewUrl(review.slug)} target="_blank">
                        <Button variant="outline" size="sm">
                          <ArrowTopRightOnSquareIcon className="w-4 h-4 mr-1" />
                          Live
                        </Button>
                      </Link>
                    )}
                    <Link href={`/admin/shops/${shopId}/reviews/${review.id}`}>
                      <Button variant="primary" size="sm">
                        <PencilIcon className="w-4 h-4 mr-1" />
                        Edit
                      </Button>
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
