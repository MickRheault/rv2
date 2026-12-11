'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { Alert, Button, Spinner } from '@/components/ui';
import ShopReviewEditor from '@/components/admin/ShopReviewEditor';
import type { ShopReviewRecord } from '@/services/shop-reviews';

export default function NewShopReviewPage() {
  const params = useParams<{ shopId: string }>();
  const shopId = params?.shopId;

  const [shop, setShop] = useState<ShopReviewRecord['shop']>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!shopId) return;
    let active = true;

    async function loadShop() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(
          `/api/admin/reviews?shopId=${encodeURIComponent(shopId)}`
        );
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || 'Failed to load shop');
        }
        if (!data.shop) {
          throw new Error('Shop not found');
        }
        if (active) setShop(data.shop);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load shop');
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadShop();
    return () => {
      active = false;
    };
  }, [shopId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Spinner size="lg" />
        <span className="ml-3 text-gray-600">Loading shop details...</span>
      </div>
    );
  }

  if (error || !shop) {
    return (
      <div className="max-w-2xl mx-auto p-8 space-y-4">
        <Alert variant="error" title="Could not open editor">
          {error || 'Shop not found'}
        </Alert>
        <Link href="/admin/shops">
          <Button variant="outline">Back to Shops</Button>
        </Link>
      </div>
    );
  }

  return <ShopReviewEditor shop={shop} />;
}
