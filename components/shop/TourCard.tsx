'use client';

import { ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline';
import { Badge, buttonVariants } from '@/components/ui';
import {
  formatTourDuration,
  formatTourGroupSize,
  formatTourRidingLabel,
  formatTourTypeLabel,
  resolveTourBookingAction,
  selectCardDisplayPrice,
  type PublicShopTour,
} from '@/lib/tours';
import { trackEvents } from '@/lib/analytics/gtag';
import {
  classifyOutboundDestination,
  isMiddleClickActivation,
  trackClassifiedShopAction,
  type ShopContactAction,
} from '@/lib/analytics/referrals';

interface TourCardProps {
  tour: PublicShopTour;
  shop: {
    id: string;
    provider_name: string;
    phone?: string | null;
    website?: string | null;
  };
  onOpenLeadModal: (tour: PublicShopTour, triggerEl: HTMLElement | null) => void;
  onOpenContactModal: (
    tour: PublicShopTour,
    actions: ShopContactAction[],
    triggerEl: HTMLElement | null
  ) => void;
}

export default function TourCard({
  tour,
  shop,
  onOpenLeadModal,
  onOpenContactModal,
}: TourCardProps) {
  const durationLabel = formatTourDuration(tour);
  const distanceLabel =
    tour.distance_km != null && Number.isFinite(tour.distance_km) && tour.distance_km > 0
      ? `${tour.distance_km.toLocaleString('en-US')} km`
      : null;
  const metaParts = [durationLabel, distanceLabel].filter(Boolean);

  const priceDisplay = selectCardDisplayPrice(tour.tour_prices, tour.price_note);
  const bookingAction = resolveTourBookingAction(tour, shop);

  const tourTypeLabel = formatTourTypeLabel(tour.tour_type);
  const ridingLabel = formatTourRidingLabel(tour.riding);
  const groupLabel = formatTourGroupSize(tour.group_min, tour.group_max);
  const bikeIncludedLabel =
    tour.bike_included === true
      ? 'Bike included'
      : tour.bike_included === false
        ? 'Bike extra'
        : null;

  const tags = [tourTypeLabel, ridingLabel, groupLabel, bikeIncludedLabel].filter(
    (tag): tag is string => Boolean(tag)
  );

  const summary = tour.summary?.trim() || null;

  const handleCardContainerClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('a')) {
      return;
    }
    trackEvents.tourCardClick({
      tourId: tour.id,
      shopId: shop.id,
      placement: 'shop_tour_card',
    });
  };

  const handleOutboundActivation = (href: string) => {
    trackEvents.tourOutboundClick({
      tourId: tour.id,
      shopId: shop.id,
      placement: 'shop_tour_card',
    });
    const classification = classifyOutboundDestination(href);
    trackClassifiedShopAction(classification, {
      shopId: shop.id,
      surface: 'shop_page',
      placement: 'shop_tour_card',
    });
  };

  return (
    <article
      onClick={handleCardContainerClick}
      className="flex flex-col justify-between rounded-xl border border-gray-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md"
    >
      <div className="space-y-3">
        {/* 1. Tour Name */}
        <h3 className="text-lg font-semibold text-gray-900 leading-snug">{tour.name}</h3>

        {/* 2. Meta Line: duration · distance */}
        {metaParts.length > 0 && (
          <p className="text-sm text-gray-600">{metaParts.join(' · ')}</p>
        )}

        {/* 3. Verbatim Price Line */}
        <div>
          <p className="text-base font-semibold text-gray-900">{priceDisplay.displayText}</p>
          {priceDisplay.kind === 'on_request' &&
            priceDisplay.note &&
            priceDisplay.note.toLowerCase() !== 'price on request' && (
              <p className="text-xs text-gray-500 mt-0.5">{priceDisplay.note}</p>
            )}
        </div>

        {/* 4. Populated Tag Pills */}
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <Badge key={tag} variant="secondary" size="sm">
                {tag}
              </Badge>
            ))}
          </div>
        )}

        {/* 5. Summary (omitted if null) */}
        {summary && <p className="text-sm text-gray-600 line-clamp-2">{summary}</p>}
      </div>

      {/* 6. Primary Booking CTA */}
      <div className="mt-5 pt-3 border-t border-gray-100">
        {bookingAction.mode === 'outbound_link' ? (
          <a
            href={bookingAction.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => handleOutboundActivation(bookingAction.href)}
            onAuxClick={(e) => {
              if (isMiddleClickActivation(e)) {
                handleOutboundActivation(bookingAction.href);
              }
            }}
            className={buttonVariants({
              variant: 'primary',
              fullWidth: true,
              className:
                'min-h-[44px] gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2',
            })}
          >
            <span>Book on {shop.provider_name} site ↗</span>
            <ArrowTopRightOnSquareIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
          </a>
        ) : bookingAction.mode === 'contact_only' ? (
          <button
            type="button"
            onClick={(e) => {
              trackEvents.tourBookClick({
                tourId: tour.id,
                shopId: shop.id,
                bookingMode: 'contact_only',
                placement: 'shop_tour_card',
              });
              onOpenContactModal(tour, bookingAction.actions, e.currentTarget);
            }}
            className={buttonVariants({
              variant: 'primary',
              fullWidth: true,
              className:
                'min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2',
            })}
          >
            Contact shop to book
          </button>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              trackEvents.tourBookClick({
                tourId: tour.id,
                shopId: shop.id,
                bookingMode: 'request_form',
                placement: 'shop_tour_card',
              });
              onOpenLeadModal(tour, e.currentTarget);
            }}
            className={buttonVariants({
              variant: 'primary',
              fullWidth: true,
              className:
                'min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2',
            })}
          >
            Check availability
          </button>
        )}
      </div>
    </article>
  );
}
