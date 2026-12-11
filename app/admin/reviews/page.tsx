'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeftIcon,
  ArrowTopRightOnSquareIcon,
  DocumentTextIcon,
  EyeIcon,
  PencilIcon,
} from '@heroicons/react/24/outline';
import { Alert, Badge, Button, Card, Spinner } from '@/components/ui';
import {
  formatReviewDate,
  getReviewUrl,
  REVIEW_TYPE_SHORT_LABELS,
} from '@/lib/shop-reviews';
import type { ShopReviewRecord } from '@/services/shop-reviews';

export default function AdminReviewsPage() {
  const [reviews, setReviews] = useState<ShopReviewRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReviews = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'all') {
        params.set('status', statusFilter);
      }
      const response = await fetch(`/api/admin/reviews?${params.toString()}`);
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to load reviews');
      }
      setReviews(data.reviews ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load reviews');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadReviews();
  }, [loadReviews]);

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="bg-white shadow-sm border-b">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link href="/admin">
              <Button variant="ghost" size="sm">
                <ArrowLeftIcon className="w-4 h-4 mr-1.5" />
                Back to Admin
              </Button>
            </Link>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">GMR Shop Reviews</h1>
              <p className="text-sm text-gray-600">
                Draft, preview, publish, and unpublish first-hand shop reviews.
              </p>
            </div>
          </div>

          <Link href="/admin/shops">
            <Button variant="primary">Choose a Shop to Review</Button>
          </Link>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex items-center gap-2">
          {(['all', 'published', 'draft'] as const).map((tab) => (
            <Button
              key={tab}
              variant={statusFilter === tab ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setStatusFilter(tab)}
              className="capitalize"
            >
              {tab}
            </Button>
          ))}
        </div>

        {error && (
          <Alert variant="error" title="Error loading reviews">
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
              <p className="text-gray-700 font-medium">No reviews yet</p>
              <p className="text-sm text-gray-500 mt-1">
                Open any shop in Rental Shops admin and click Reviews to write one.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                      Review
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                      Shop
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                      Status
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                      Visit Date
                    </th>
                    <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {reviews.map((review) => (
                    <tr key={review.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3">
                        <div className="text-sm font-medium text-gray-900">
                          {review.title || '(Untitled draft)'}
                        </div>
                        <div className="text-xs text-gray-500 font-mono">
                          /reviews/{review.slug}
                        </div>
                        {review.reviewType && (
                          <div className="text-xs text-blue-700 mt-0.5">
                            {REVIEW_TYPE_SHORT_LABELS[review.reviewType]}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-700">
                        {review.shop ? (
                          <div>
                            <Link
                              href={`/admin/shops/${review.shopId}/reviews`}
                              className="font-medium text-gray-900 hover:text-blue-600"
                            >
                              {review.shop.name}
                            </Link>
                            {review.shop.city && (
                              <div className="text-xs text-gray-500">
                                {review.shop.city}
                                {review.shop.country ? `, ${review.shop.country}` : ''}
                              </div>
                            )}
                          </div>
                        ) : (
                          review.shopId
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={review.status === 'published' ? 'success' : 'warning'}
                          size="sm"
                        >
                          {review.status === 'published' ? 'Published' : 'Draft'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-600 whitespace-nowrap">
                        {formatReviewDate(review.visitDate) || '—'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            href={`/admin/shops/${review.shopId}/reviews/${review.id}/preview`}
                            target="_blank"
                          >
                            <Button variant="ghost" size="sm" title="Preview">
                              <EyeIcon className="w-4 h-4" />
                            </Button>
                          </Link>
                          {review.status === 'published' && (
                            <Link href={getReviewUrl(review.slug)} target="_blank">
                              <Button variant="ghost" size="sm" title="View live article">
                                <ArrowTopRightOnSquareIcon className="w-4 h-4" />
                              </Button>
                            </Link>
                          )}
                          <Link href={`/admin/shops/${review.shopId}/reviews/${review.id}`}>
                            <Button variant="outline" size="sm">
                              <PencilIcon className="w-4 h-4 mr-1" />
                              Edit
                            </Button>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
