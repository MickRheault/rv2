'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Alert, Spinner } from '@/components/ui';
import TourEditorForm from '@/components/admin/TourEditorForm';
import type { TourShopSummary } from '@/services/tours';

export default function AdminNewShopTourPage() {
  const params = useParams<{ shopId: string }>();
  const shopId = params?.shopId;

  const [shop, setShop] = useState<TourShopSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!shopId) return;
    fetch(`/api/admin/shops/${encodeURIComponent(shopId)}/tours`)
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (!ok) throw new Error(data.error || 'Failed to load shop');
        setShop(data.shop ?? null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load shop'))
      .finally(() => setLoading(false));
  }, [shopId]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !shopId) {
    return (
      <div className="max-w-3xl mx-auto p-8">
        <Alert variant="error" title="Error">
          {error || 'Missing shopId'}
        </Alert>
      </div>
    );
  }

  return <TourEditorForm shopId={shopId} shop={shop} />;
}
