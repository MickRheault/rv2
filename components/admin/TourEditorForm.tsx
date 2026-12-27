'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  PlusIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';
import { Alert, Badge, Button, Card, Input, Select, Spinner, Textarea } from '@/components/ui';
import {
  isTourPubliclyEligible,
  selectCardDisplayPrice,
  TOUR_BOOKING_MODES,
  TOUR_EXTRA_UNITS,
  TOUR_PRICE_BASES,
  TOUR_PRICE_ROOMS,
  TOUR_PRICE_UNITS,
  TOUR_RIDING_TYPES,
  TOUR_STATUSES,
  TOUR_STYLES,
  TOUR_TYPES,
  type TourBookingMode,
  type TourExtraUnit,
  type TourPriceBasis,
  type TourPriceRoom,
  type TourPriceUnit,
  type TourRiding,
  type TourStatus,
  type TourStyle,
  type TourType,
} from '@/lib/tours';
import type { AdminTourRecord, TourShopSummary } from '@/services/tours';

const COUNTRY_DEFAULT_CURRENCY: Record<string, string> = {
  TH: 'THB',
  VN: 'VND',
  KH: 'USD',
  US: 'USD',
  GB: 'GBP',
  UK: 'GBP',
  AU: 'AUD',
  CA: 'CAD',
  NZ: 'NZD',
  JP: 'JPY',
  ID: 'IDR',
  MY: 'MYR',
  PH: 'PHP',
  IN: 'INR',
  NP: 'NPR',
  MX: 'MXN',
  ZA: 'ZAR',
  MA: 'MAD',
  CH: 'CHF',
  TR: 'TRY',
  GR: 'EUR',
  ES: 'EUR',
  IT: 'EUR',
  FR: 'EUR',
  DE: 'EUR',
  PT: 'EUR',
  AT: 'EUR',
  NL: 'EUR',
  BE: 'EUR',
  HR: 'EUR',
  SI: 'EUR',
};

const CURRENCY_OPTIONS = [
  'USD',
  'EUR',
  'THB',
  'VND',
  'GBP',
  'AUD',
  'CAD',
  'JPY',
  'NZD',
  'CHF',
  'IDR',
  'MYR',
  'INR',
  'NPR',
  'MXN',
  'MAD',
  'ZAR',
  'TRY',
].map((c) => ({ value: c, label: c }));

interface PriceRowDraft {
  label: string;
  amount: string;
  currency: string;
  basis: TourPriceBasis;
  unit: TourPriceUnit;
  is_from: boolean;
  bike_model: string;
  riders_min: string;
  riders_max: string;
  room: TourPriceRoom;
  supplier_label: string;
  source_text: string;
}

interface ExtraRowDraft {
  name: string;
  amount: string;
  currency: string;
  unit: TourExtraUnit;
  note: string;
}

interface TourEditorFormProps {
  shopId: string;
  shop: TourShopSummary | null;
  initialTour?: AdminTourRecord | null;
}

function getDefaultCurrency(countryCode?: string | null): string {
  if (!countryCode) return 'USD';
  return COUNTRY_DEFAULT_CURRENCY[countryCode.toUpperCase()] || 'USD';
}

function splitLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export default function TourEditorForm({ shopId, shop, initialTour }: TourEditorFormProps) {
  const router = useRouter();
  const isEditing = Boolean(initialTour?.id);
  const defaultCurrency = getDefaultCurrency(shop?.countryCode);

  const [name, setName] = useState(initialTour?.name ?? '');
  const [slug, setSlug] = useState(initialTour?.slug ?? '');
  const [status, setStatus] = useState<TourStatus>(initialTour?.status ?? 'draft');
  const [summary, setSummary] = useState(initialTour?.summary ?? '');
  const [description, setDescription] = useState(initialTour?.description ?? '');
  const [tourType, setTourType] = useState<TourType | ''>(initialTour?.tour_type ?? '');
  const [riding, setRiding] = useState<TourRiding | ''>(initialTour?.riding ?? '');
  const [style, setStyle] = useState<TourStyle | ''>(initialTour?.style ?? '');
  const [bikeIncluded, setBikeIncluded] = useState<'unknown' | 'yes' | 'no'>(
    initialTour?.bike_included === true
      ? 'yes'
      : initialTour?.bike_included === false
        ? 'no'
        : 'unknown'
  );
  const [durationDays, setDurationDays] = useState(
    initialTour?.duration_days != null ? String(initialTour.duration_days) : ''
  );
  const [durationNights, setDurationNights] = useState(
    initialTour?.duration_nights != null ? String(initialTour.duration_nights) : ''
  );
  const [durationHours, setDurationHours] = useState(
    initialTour?.duration_hours != null ? String(initialTour.duration_hours) : ''
  );
  const [durationText, setDurationText] = useState(initialTour?.duration_text ?? '');
  const [distanceKm, setDistanceKm] = useState(
    initialTour?.distance_km != null ? String(initialTour.distance_km) : ''
  );
  const [groupMin, setGroupMin] = useState(
    initialTour?.group_min != null ? String(initialTour.group_min) : ''
  );
  const [groupMax, setGroupMax] = useState(
    initialTour?.group_max != null ? String(initialTour.group_max) : ''
  );
  const [difficulty, setDifficulty] = useState(
    initialTour?.difficulty != null ? String(initialTour.difficulty) : ''
  );
  const [bestSeason, setBestSeason] = useState(initialTour?.best_season ?? '');
  const [languagesText, setLanguagesText] = useState((initialTour?.languages ?? []).join(', '));
  const [includedText, setIncludedText] = useState((initialTour?.included ?? []).join('\n'));
  const [excludedText, setExcludedText] = useState((initialTour?.excluded ?? []).join('\n'));
  const [highlightsText, setHighlightsText] = useState((initialTour?.highlights ?? []).join('\n'));
  const [sourceUrl, setSourceUrl] = useState(initialTour?.source_url ?? '');
  const [sourceName, setSourceName] = useState(initialTour?.source_name ?? '');
  const [bookingMode, setBookingMode] = useState<TourBookingMode>(
    initialTour?.booking_mode ?? 'request_form'
  );
  const [bookingUrl, setBookingUrl] = useState(initialTour?.booking_url ?? '');
  const [priceNote, setPriceNote] = useState(initialTour?.price_note ?? '');

  const [prices, setPrices] = useState<PriceRowDraft[]>(() =>
    (initialTour?.tour_prices ?? []).map((p) => ({
      label: p.label,
      amount: String(p.amount),
      currency: p.currency,
      basis: p.basis,
      unit: p.unit,
      is_from: Boolean(p.is_from),
      bike_model: p.bike_model ?? '',
      riders_min: p.riders_min != null ? String(p.riders_min) : '',
      riders_max: p.riders_max != null ? String(p.riders_max) : '',
      room: p.room ?? 'na',
      supplier_label: p.supplier_label ?? '',
      source_text: p.source_text ?? '',
    }))
  );

  const [extras, setExtras] = useState<ExtraRowDraft[]>(() =>
    (initialTour?.tour_extras ?? []).map((e) => ({
      name: e.name,
      amount: String(e.amount),
      currency: e.currency,
      unit: e.unit,
      note: e.note ?? '',
    }))
  );

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const livePreview = useMemo(() => {
    const parsedPrices = prices
      .filter((p) => p.label.trim() && Number(p.amount) > 0 && /^[A-Z]{3}$/.test(p.currency))
      .map((p, idx) => ({
        label: p.label.trim(),
        amount: Number(p.amount),
        currency: p.currency,
        basis: p.basis,
        unit: p.unit,
        is_from: p.is_from,
        sort_order: idx,
      }));

    const eligible = isTourPubliclyEligible({
      shop_id: shopId,
      name,
      status,
      duration_days: durationDays ? Number(durationDays) : null,
      duration_hours: durationHours ? Number(durationHours) : null,
      price_note: priceNote || null,
      booking_mode: bookingMode,
      tour_prices: parsedPrices,
    });

    const cardPrice = selectCardDisplayPrice(parsedPrices, priceNote || null);

    return { eligible, cardPrice };
  }, [shopId, name, status, durationDays, durationHours, priceNote, bookingMode, prices]);

  const addPriceRow = () => {
    setPrices((prev) => [
      ...prev,
      {
        label: '',
        amount: '',
        currency: defaultCurrency,
        basis: 'rental_included',
        unit: 'per_person',
        is_from: false,
        bike_model: '',
        riders_min: '',
        riders_max: '',
        room: 'na',
        supplier_label: '',
        source_text: '',
      },
    ]);
  };

  const updatePriceRow = <K extends keyof PriceRowDraft>(
    index: number,
    field: K,
    value: PriceRowDraft[K]
  ) => {
    setPrices((prev) => prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row)));
  };

  const movePriceRow = (index: number, direction: -1 | 1) => {
    setPrices((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  const removePriceRow = (index: number) => {
    setPrices((prev) => prev.filter((_, idx) => idx !== index));
  };

  const addExtraRow = () => {
    setExtras((prev) => [
      ...prev,
      {
        name: '',
        amount: '',
        currency: defaultCurrency,
        unit: 'per_day',
        note: '',
      },
    ]);
  };

  const updateExtraRow = <K extends keyof ExtraRowDraft>(
    index: number,
    field: K,
    value: ExtraRowDraft[K]
  ) => {
    setExtras((prev) => prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row)));
  };

  const removeExtraRow = (index: number) => {
    setExtras((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(null);

    try {
      const payload = {
        shop_id: shopId,
        slug: slug.trim() || undefined,
        name: name.trim(),
        summary: summary.trim() || null,
        description: description.trim() || null,
        status,
        tour_type: tourType || null,
        riding: riding || null,
        style: style || null,
        bike_included: bikeIncluded === 'yes' ? true : bikeIncluded === 'no' ? false : null,
        duration_days: durationDays.trim() ? Number(durationDays) : null,
        duration_nights: durationNights.trim() ? Number(durationNights) : null,
        duration_hours: durationHours.trim() ? Number(durationHours) : null,
        duration_text: durationText.trim() || null,
        distance_km: distanceKm.trim() ? Number(distanceKm) : null,
        group_min: groupMin.trim() ? Number(groupMin) : null,
        group_max: groupMax.trim() ? Number(groupMax) : null,
        difficulty: difficulty.trim() ? Number(difficulty) : null,
        best_season: bestSeason.trim() || null,
        languages: languagesText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        included: splitLines(includedText),
        excluded: splitLines(excludedText),
        highlights: splitLines(highlightsText),
        source_url: sourceUrl.trim() || null,
        source_name: sourceName.trim() || null,
        booking_mode: bookingMode,
        booking_url: bookingUrl.trim() || null,
        price_note: priceNote.trim() || null,
        prices: prices.map((p, idx) => ({
          label: p.label.trim(),
          amount: Number(p.amount),
          currency: p.currency,
          basis: p.basis,
          unit: p.unit,
          is_from: p.is_from,
          bike_model: p.bike_model.trim() || null,
          riders_min: p.riders_min.trim() ? Number(p.riders_min) : null,
          riders_max: p.riders_max.trim() ? Number(p.riders_max) : null,
          room: p.room,
          supplier_label: p.supplier_label.trim() || null,
          source_text: p.source_text.trim() || null,
          sort_order: idx,
        })),
        extras: extras.map((ex, idx) => ({
          name: ex.name.trim(),
          amount: Number(ex.amount),
          currency: ex.currency,
          unit: ex.unit,
          note: ex.note.trim() || null,
          sort_order: idx,
        })),
      };

      const url = isEditing
        ? `/api/admin/tours/${initialTour!.id}`
        : `/api/admin/shops/${shopId}/tours`;
      const method = isEditing ? 'PATCH' : 'POST';

      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.error || 'Failed to save tour');
      }

      setSuccess(isEditing ? 'Tour saved successfully.' : 'Tour created successfully.');
      if (!isEditing && data?.tour?.id) {
        router.push(`/admin/shops/${shopId}/tours/${data.tour.id}`);
      } else {
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save tour');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!initialTour?.id) return;
    if (!confirm(`Delete tour "${initialTour.name}"? Existing tour leads will be preserved.`)) {
      return;
    }

    setDeleting(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/tours/${initialTour.id}`, {
        method: 'DELETE',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.error || 'Failed to delete tour');
      }
      router.push(`/admin/shops/${shopId}/tours`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete tour');
      setDeleting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 pb-16">
      <div className="bg-white shadow-sm border-b">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link href={`/admin/shops/${shopId}/tours`}>
              <Button variant="ghost" size="sm">
                <ArrowLeftIcon className="w-4 h-4 mr-1.5" />
                Back to Tours
              </Button>
            </Link>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">
                {isEditing ? `Edit Tour: ${initialTour?.name}` : 'New Tour'}
              </h1>
              {shop && (
                <p className="text-sm text-gray-600">
                  {shop.name} {shop.city ? `· ${shop.city}` : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Badge variant={livePreview.eligible ? 'success' : 'warning'} size="md">
              {livePreview.eligible ? 'Public Display Gate: PASS' : 'Public Display Gate: HIDDEN'}
            </Badge>
            <Badge variant="secondary" size="md">
              Card price: {livePreview.cardPrice.displayText}
            </Badge>
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {error && (
          <Alert variant="error" title="Error">
            {error}
          </Alert>
        )}
        {success && (
          <Alert variant="success" title="Saved">
            {success}
          </Alert>
        )}

        {/* Basic Info */}
        <Card className="p-6 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900">Tour Details</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">Tour Name *</label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="e.g., Mae Hong Son Loop 5-Day Guided Ride"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Slug (auto-generated if blank)
              </label>
              <Input
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="shop-slug-tour-name"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
              <Select
                value={status}
                onChange={(e) => setStatus(e.target.value as TourStatus)}
                options={TOUR_STATUSES.map((s) => ({ value: s, label: s }))}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Tour Type</label>
              <Select
                value={tourType}
                onChange={(e) => setTourType(e.target.value as TourType | '')}
                options={[
                  { value: '', label: 'Unspecified' },
                  ...TOUR_TYPES.map((t) => ({ value: t, label: t.replace('_', ' ') })),
                ]}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Riding Surface</label>
              <Select
                value={riding}
                onChange={(e) => setRiding(e.target.value as TourRiding | '')}
                options={[
                  { value: '', label: 'Unspecified' },
                  ...TOUR_RIDING_TYPES.map((r) => ({ value: r, label: r.replace('_', '-') })),
                ]}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Style</label>
              <Select
                value={style}
                onChange={(e) => setStyle(e.target.value as TourStyle | '')}
                options={[
                  { value: '', label: 'Unspecified' },
                  ...TOUR_STYLES.map((st) => ({ value: st, label: st.replace('_', ' ') })),
                ]}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Bike Included</label>
              <Select
                value={bikeIncluded}
                onChange={(e) => setBikeIncluded(e.target.value as 'unknown' | 'yes' | 'no')}
                options={[
                  { value: 'unknown', label: 'Unknown (omit badge)' },
                  { value: 'yes', label: 'Yes — Bike included' },
                  { value: 'no', label: 'No — Bike extra' },
                ]}
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Summary (shown on tour card &amp; TouristTrip JSON-LD)
              </label>
              <Textarea
                rows={2}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Concise factual summary..."
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Full Description (stored for v2 tour detail pages)
              </label>
              <Textarea
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>
        </Card>

        {/* Duration, Distance & Group Size */}
        <Card className="p-6 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900">Duration, Distance &amp; Group</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Duration Days</label>
              <Input
                type="number"
                min={1}
                value={durationDays}
                onChange={(e) => setDurationDays(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Duration Nights</label>
              <Input
                type="number"
                min={0}
                value={durationNights}
                onChange={(e) => setDurationNights(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Duration Hours</label>
              <Input
                type="number"
                min={1}
                value={durationHours}
                onChange={(e) => setDurationHours(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Distance (km)</label>
              <Input
                type="number"
                min={0.1}
                step="0.1"
                value={distanceKm}
                onChange={(e) => setDistanceKm(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Group Min</label>
              <Input
                type="number"
                min={1}
                value={groupMin}
                onChange={(e) => setGroupMin(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Group Max</label>
              <Input
                type="number"
                min={1}
                value={groupMax}
                onChange={(e) => setGroupMax(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Difficulty (1–5)
              </label>
              <Input
                type="number"
                min={1}
                max={5}
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Best Season</label>
              <Input
                value={bestSeason}
                onChange={(e) => setBestSeason(e.target.value)}
                placeholder="Nov–Feb"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Verbatim Duration Text (reference)
              </label>
              <Input
                value={durationText}
                onChange={(e) => setDurationText(e.target.value)}
                placeholder="5 days / 4 nights"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Languages (comma-separated)
              </label>
              <Input
                value={languagesText}
                onChange={(e) => setLanguagesText(e.target.value)}
                placeholder="English, Thai"
              />
            </div>
          </div>
        </Card>

        {/* Booking Mode & Pricing Note */}
        <Card className="p-6 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900">Booking Mode &amp; Source</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Booking Mode</label>
              <Select
                value={bookingMode}
                onChange={(e) => setBookingMode(e.target.value as TourBookingMode)}
                options={TOUR_BOOKING_MODES.map((m) => ({ value: m, label: m }))}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Booking URL {bookingMode === 'outbound_link' ? '*' : '(optional)'}
              </label>
              <Input
                type="url"
                value={bookingUrl}
                onChange={(e) => setBookingUrl(e.target.value)}
                required={bookingMode === 'outbound_link'}
                placeholder="https://shop-example.com/tours/..."
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Price Note (verbatim supplier text when unpriced / Price on request)
              </label>
              <Input
                value={priceNote}
                onChange={(e) => setPriceNote(e.target.value)}
                placeholder="e.g., Contact for group pricing"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Source URL</label>
              <Input
                type="url"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://..."
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Source Name</label>
              <Input
                value={sourceName}
                onChange={(e) => setSourceName(e.target.value)}
                placeholder="Shop website"
              />
            </div>
          </div>
        </Card>

        {/* Tour Prices Grid */}
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">
                Tour Prices ({prices.length})
              </h2>
              <p className="text-xs text-gray-500">
                Verbatim supplier pricing rows — never converted to daily rates.
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={addPriceRow}>
              <PlusIcon className="w-4 h-4 mr-1" />
              Add Price Row
            </Button>
          </div>

          {prices.length === 0 ? (
            <p className="text-sm text-gray-500 py-4 text-center">
              No structured prices yet. Add one or provide a Price Note for Price on request.
            </p>
          ) : (
            <div className="space-y-4">
              {prices.map((row, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase text-gray-500">
                      Price Row #{idx + 1}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={idx === 0}
                        onClick={() => movePriceRow(idx, -1)}
                        title="Move up"
                      >
                        <ArrowUpIcon className="w-4 h-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={idx === prices.length - 1}
                        onClick={() => movePriceRow(idx, 1)}
                        title="Move down"
                      >
                        <ArrowDownIcon className="w-4 h-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => removePriceRow(idx)}
                        className="text-red-600 hover:bg-red-50"
                        title="Remove price row"
                      >
                        <TrashIcon className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-gray-700 mb-1">
                        Label *
                      </label>
                      <Input
                        value={row.label}
                        onChange={(e) => updatePriceRow(idx, 'label', e.target.value)}
                        required
                        placeholder="e.g., Rider with Honda CB500X (shared room)"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">
                        Amount *
                      </label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={row.amount}
                        onChange={(e) => updatePriceRow(idx, 'amount', e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">
                        Currency *
                      </label>
                      <Select
                        value={row.currency}
                        onChange={(e) => updatePriceRow(idx, 'currency', e.target.value)}
                        options={CURRENCY_OPTIONS}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">Basis</label>
                      <Select
                        value={row.basis}
                        onChange={(e) => updatePriceRow(idx, 'basis', e.target.value as TourPriceBasis)}
                        options={TOUR_PRICE_BASES.map((b) => ({ value: b, label: b }))}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">Unit *</label>
                      <Select
                        value={row.unit}
                        onChange={(e) => updatePriceRow(idx, 'unit', e.target.value as TourPriceUnit)}
                        options={TOUR_PRICE_UNITS.map((u) => ({ value: u, label: u }))}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">Room</label>
                      <Select
                        value={row.room}
                        onChange={(e) => updatePriceRow(idx, 'room', e.target.value as TourPriceRoom)}
                        options={TOUR_PRICE_ROOMS.map((r) => ({ value: r, label: r }))}
                      />
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={row.is_from}
                          onChange={(e) => updatePriceRow(idx, 'is_from', e.target.checked)}
                          className="h-4 w-4 rounded border-gray-300"
                        />
                        <span>Is &quot;From&quot; price</span>
                      </label>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">
                        Bike Model
                      </label>
                      <Input
                        value={row.bike_model}
                        onChange={(e) => updatePriceRow(idx, 'bike_model', e.target.value)}
                        placeholder="e.g., BMW R1250GS"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">
                        Riders Min
                      </label>
                      <Input
                        type="number"
                        min={1}
                        value={row.riders_min}
                        onChange={(e) => updatePriceRow(idx, 'riders_min', e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">
                        Riders Max
                      </label>
                      <Input
                        type="number"
                        min={1}
                        value={row.riders_max}
                        onChange={(e) => updatePriceRow(idx, 'riders_max', e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">
                        Supplier Label
                      </label>
                      <Input
                        value={row.supplier_label}
                        onChange={(e) => updatePriceRow(idx, 'supplier_label', e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Tour Extras Grid */}
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-gray-900">
              Tour Extras ({extras.length})
            </h2>
            <Button type="button" variant="outline" size="sm" onClick={addExtraRow}>
              <PlusIcon className="w-4 h-4 mr-1" />
              Add Extra
            </Button>
          </div>

          {extras.length === 0 ? (
            <p className="text-sm text-gray-500 py-2 text-center">No optional extras configured.</p>
          ) : (
            <div className="space-y-3">
              {extras.map((row, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 sm:grid-cols-6 gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3 items-end"
                >
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-gray-700 mb-1">Name *</label>
                    <Input
                      value={row.name}
                      onChange={(e) => updateExtraRow(idx, 'name', e.target.value)}
                      required
                      placeholder="Single room supplement"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Amount *</label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={row.amount}
                      onChange={(e) => updateExtraRow(idx, 'amount', e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Currency</label>
                    <Select
                      value={row.currency}
                      onChange={(e) => updateExtraRow(idx, 'currency', e.target.value)}
                      options={CURRENCY_OPTIONS}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Unit</label>
                    <Select
                      value={row.unit}
                      onChange={(e) => updateExtraRow(idx, 'unit', e.target.value as TourExtraUnit)}
                      options={TOUR_EXTRA_UNITS.map((u) => ({ value: u, label: u }))}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      value={row.note}
                      onChange={(e) => updateExtraRow(idx, 'note', e.target.value)}
                      placeholder="Note"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => removeExtraRow(idx)}
                      className="text-red-600"
                    >
                      <TrashIcon className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Included / Excluded / Highlights */}
        <Card className="p-6 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900">
            Inclusions, Exclusions &amp; Highlights (one per line)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Included</label>
              <Textarea
                rows={4}
                value={includedText}
                onChange={(e) => setIncludedText(e.target.value)}
                placeholder="Guide&#10;Fuel&#10;Hotels"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Excluded</label>
              <Textarea
                rows={4}
                value={excludedText}
                onChange={(e) => setExcludedText(e.target.value)}
                placeholder="Flights&#10;Travel insurance"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Highlights</label>
              <Textarea
                rows={4}
                value={highlightsText}
                onChange={(e) => setHighlightsText(e.target.value)}
                placeholder="1,864 curves&#10;Doi Inthanon summit"
              />
            </div>
          </div>
        </Card>

        {/* Actions */}
        <div className="flex items-center justify-between pt-4">
          <div>
            {isEditing && (
              <Button
                type="button"
                variant="danger"
                onClick={handleDelete}
                disabled={deleting || saving}
              >
                {deleting ? 'Deleting...' : 'Delete Tour'}
              </Button>
            )}
          </div>
          <div className="flex items-center gap-3">
            <Link href={`/admin/shops/${shopId}/tours`}>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </Link>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving && <Spinner size="sm" className="mr-2" />}
              {saving ? 'Saving...' : isEditing ? 'Save Changes' : 'Create Tour'}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
