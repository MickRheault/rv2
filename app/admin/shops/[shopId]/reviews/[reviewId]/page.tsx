'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { Alert, Button, Spinner } from '@/components/ui';
import ShopReviewEditor from '@/components/admin/ShopReviewEditor';
import type { ShopReviewRecord } from '@/services/shop-reviews';

export default function EditShopReviewPage() {
  const params = useParams<{ shopId: string; reviewId: string }>();
  const shopId = params?.shopId;
  const reviewId = params?.reviewId;

  const [review, setReview] = useState<ShopReviewRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!reviewId) return;
    let active = true;

    async function loadReview() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(
          `/api/admin/reviews/${encodeURIComponent(reviewId)}`
        );
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || 'Failed to load review');
        }
        if (active) setReview(data.review);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load review');
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadReview();
    return () => {
      active = false;
    };
  }, [reviewId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Spinner size="lg" />
        <span className="ml-3 text-gray-600">Loading review...</span>
      </div>
    );
  }

  if (error || !review || !review.shop) {
    return (
      <div className="max-w-2xl mx-auto p-8 space-y-4">
        <Alert variant="error" title="Could not load review">
          {error || 'Review not found'}
        </Alert>
        <Link href={shopId ? `/admin/shops/${shopId}/reviews` : '/admin/reviews'}>
          <Button variant="outline">Back to Reviews</Button>
        </Link>
      </div>
    );
  }

  return <ShopReviewEditor shop={review.shop} initialReview={review} />;
}
