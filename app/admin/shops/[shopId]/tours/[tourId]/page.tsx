'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Alert, Spinner } from '@/components/ui';
import TourEditorForm from '@/components/admin/TourEditorForm';
import type { AdminTourRecord, TourShopSummary } from '@/services/tours';

export default function AdminEditShopTourPage() {
  const params = useParams<{ shopId: string; tourId: string }>();
  const shopId = params?.shopId;
  const tourId = params?.tourId;

  const [shop, setShop] = useState<TourShopSummary | null>(null);
  const [tour, setTour] = useState<AdminTourRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!shopId || !tourId) return;
    Promise.all([
      fetch(`/api/admin/shops/${encodeURIComponent(shopId)}/tours`).then((r) =>
        r.json().then((data) => ({ ok: r.ok, data }))
      ),
      fetch(`/api/admin/tours/${encodeURIComponent(tourId)}`).then((r) =>
        r.json().then((data) => ({ ok: r.ok, data }))
      ),
    ])
      .then(([shopRes, tourRes]) => {
        if (!shopRes.ok) throw new Error(shopRes.data.error || 'Failed to load shop');
        if (!tourRes.ok) throw new Error(tourRes.data.error || 'Failed to load tour');
        setShop(shopRes.data.shop ?? null);
        setTour(tourRes.data.tour ?? null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load tour'))
      .finally(() => setLoading(false));
  }, [shopId, tourId]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !shopId || !tour) {
    return (
      <div className="max-w-3xl mx-auto p-8">
        <Alert variant="error" title="Error">
          {error || 'Tour not found'}
        </Alert>
      </div>
    );
  }

  return <TourEditorForm shopId={shopId} shop={shop} initialTour={tour} />;
}
