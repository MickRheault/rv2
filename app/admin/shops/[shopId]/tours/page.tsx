'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeftIcon,
  InboxIcon,
  MapIcon,
  PencilIcon,
  PlusIcon,
} from '@heroicons/react/24/outline';
import { Alert, Badge, Button, Card, Spinner } from '@/components/ui';
import {
  formatTourDuration,
  isTourPubliclyEligible,
  selectCardDisplayPrice,
} from '@/lib/tours';
import type { AdminTourRecord, TourShopSummary } from '@/services/tours';

function getTourWarnings(tour: AdminTourRecord): string[] {
  const warnings: string[] = [];
  const hasDuration =
    (tour.duration_days != null && tour.duration_days > 0) ||
    (tour.duration_hours != null && tour.duration_hours > 0);
  const hasPrices = tour.tour_prices.length > 0;
  const hasPriceNote = Boolean(tour.price_note?.trim());

  if (!hasDuration) {
    warnings.push('missing duration');
  }
  if (!hasPrices && !hasPriceNote && tour.booking_mode !== 'contact_only') {
    warnings.push(tour.status === 'draft' ? 'draft — missing price' : 'missing price');
  }
  if (tour.booking_mode === 'outbound_link' && !tour.booking_url) {
    warnings.push('no booking target');
  }
  return warnings;
}

export default function AdminShopToursListPage() {
  const params = useParams<{ shopId: string }>();
  const shopId = params?.shopId;

  const [shop, setShop] = useState<TourShopSummary | null>(null);
  const [tours, setTours] = useState<AdminTourRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!shopId) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/shops/${encodeURIComponent(shopId)}/tours`);
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to load shop tours');
      }
      setShop(data.shop ?? null);
      setTours(data.tours ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load shop tours');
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
                {shop ? `${shop.name} — Tours` : 'Shop Tours'}
              </h1>
              {shop && (
                <p className="text-sm text-gray-600">
                  {[shop.city, shop.country].filter(Boolean).join(', ')} ·{' '}
                  <Link href={shop.url} target="_blank" className="text-blue-600 hover:underline">
                    View shop page
                  </Link>
                </p>
              )}
            </div>
          </div>

          {shopId && (
            <div className="flex items-center gap-2">
              <Link href={`/admin/tours/leads?shopId=${encodeURIComponent(shopId)}`}>
                <Button variant="outline" size="sm">
                  <InboxIcon className="w-4 h-4 mr-1.5" />
                  Shop Leads
                </Button>
              </Link>
              <Link href={`/admin/shops/${shopId}/tours/new`}>
                <Button variant="primary">
                  <PlusIcon className="w-4 h-4 mr-1.5" />
                  New Tour
                </Button>
              </Link>
            </div>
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
              <span className="ml-3 text-gray-600">Loading tours...</span>
            </div>
          ) : tours.length === 0 ? (
            <div className="text-center py-12 px-4">
              <MapIcon className="w-10 h-10 mx-auto text-gray-400 mb-3" />
              <p className="text-gray-700 font-medium">No tours configured for this shop yet</p>
              <p className="text-sm text-gray-500 mt-1 mb-4">
                Add structured tours with verbatim pricing rows to display them on the shop page.
              </p>
              {shopId && (
                <Link href={`/admin/shops/${shopId}/tours/new`}>
                  <Button variant="primary">Create first tour</Button>
                </Link>
              )}
            </div>
          ) : (
            <div className="divide-y divide-gray-200">
              {tours.map((tour) => {
                const eligible = isTourPubliclyEligible(tour);
                const warnings = getTourWarnings(tour);
                const duration = formatTourDuration(tour) || tour.duration_text || 'No duration';
                const priceDisplay = selectCardDisplayPrice(tour.tour_prices, tour.price_note);

                return (
                  <div
                    key={tour.id}
                    className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-gray-50"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={
                            tour.status === 'active'
                              ? 'success'
                              : tour.status === 'draft'
                                ? 'warning'
                                : 'default'
                          }
                          size="sm"
                        >
                          {tour.status}
                        </Badge>
                        <Badge variant={eligible ? 'info' : 'danger'} size="sm">
                          {eligible ? 'Display gate: PASS' : 'Display gate: FAIL'}
                        </Badge>
                        {warnings.map((warning) => (
                          <Badge key={warning} variant="warning" size="sm">
                            {warning}
                          </Badge>
                        ))}
                      </div>

                      <h2 className="text-base font-semibold text-gray-900">{tour.name}</h2>

                      <div className="text-sm text-gray-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>{duration}</span>
                        <span>·</span>
                        <span className="font-medium text-gray-900">{priceDisplay.displayText}</span>
                        <span>·</span>
                        <span>{tour.tour_prices.length} price row(s)</span>
                        <span>·</span>
                        <span className="font-mono text-xs text-gray-500">{tour.booking_mode}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      <Link href={`/admin/shops/${shopId}/tours/${tour.id}`}>
                        <Button variant="primary" size="sm">
                          <PencilIcon className="w-4 h-4 mr-1" />
                          Edit
                        </Button>
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
