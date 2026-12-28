'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowTopRightOnSquareIcon,
  ChatBubbleLeftRightIcon,
  EnvelopeIcon,
  GlobeAltIcon,
  MapPinIcon,
  PhoneIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import MotorcycleTable from '@/components/motorcycle/MotorcycleTable';
import TourCard from '@/components/shop/TourCard';
import TourLeadModal from '@/components/shop/TourLeadModal';
import { buttonVariants } from '@/components/ui';
import type { PublicShopTour } from '@/lib/tours';
import type { ShopMotorcycleListingItem } from '@/services/shops';
import { trackEvents } from '@/lib/analytics/gtag';
import {
  isMiddleClickActivation,
  trackClassifiedShopAction,
  type ShopContactAction,
} from '@/lib/analytics/referrals';

export type ShopProductTab = 'motorcycles' | 'tours';

interface ShopProductTabsProps {
  shop: {
    id: string;
    provider_name: string;
    phone?: string | null;
    website?: string | null;
    cityName?: string | null;
    countryName?: string | null;
  };
  motorcycles: ShopMotorcycleListingItem[];
  tours: PublicShopTour[];
  activeTab: ShopProductTab;
  onTabChange: (tab: ShopProductTab) => void;
  sourcePage: string;
}

function renderContactIcon(action: ShopContactAction) {
  if (action.classification.kind === 'map') {
    return <MapPinIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />;
  }
  switch (action.classification.channel) {
    case 'phone':
      return <PhoneIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />;
    case 'messaging':
      return <ChatBubbleLeftRightIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />;
    case 'email':
      return <EnvelopeIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />;
    default:
      return <GlobeAltIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />;
  }
}

export default function ShopProductTabs({
  shop,
  motorcycles,
  tours,
  activeTab,
  onTabChange,
  sourcePage,
}: ShopProductTabsProps) {
  const fleetCount = motorcycles.length;
  const tourCount = tours.length;

  const [leadModalTour, setLeadModalTour] = useState<PublicShopTour | null>(null);
  const [leadTriggerEl, setLeadTriggerEl] = useState<HTMLElement | null>(null);

  const [contactModalState, setContactModalState] = useState<{
    tour: PublicShopTour;
    actions: ShopContactAction[];
    triggerEl: HTMLElement | null;
  } | null>(null);

  const toursSectionRef = useRef<HTMLDivElement>(null);
  const tourViewTrackedRef = useRef(false);
  const contactDialogRef = useRef<HTMLDivElement>(null);

  // Fire tour_view once per page visit when Tours tab activates or #tours enters viewport
  useEffect(() => {
    if (tourCount === 0 || tourViewTrackedRef.current) return;

    const fireOnce = () => {
      if (tourViewTrackedRef.current) return;
      tourViewTrackedRef.current = true;
      trackEvents.tourView({
        shopId: shop.id,
        tourCount,
        placement: 'shop_tours_tab',
      });
    };

    if (activeTab === 'tours') {
      fireOnce();
      return;
    }

    const node = toursSectionRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          fireOnce();
          observer.disconnect();
        }
      },
      { threshold: 0.25 }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [activeTab, shop.id, tourCount]);

  // Focus initialization, Tab trap, body scroll lock, Escape key & focus restoration for contact-only modal
  useEffect(() => {
    if (!contactModalState) return;

    const trigger =
      contactModalState.triggerEl ||
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const getFocusables = () => {
      const container = contactDialogRef.current;
      if (!container) return [];
      return Array.from(
        container.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
        )
      );
    };

    const focusablesOnOpen = getFocusables();
    if (focusablesOnOpen.length > 0) {
      focusablesOnOpen[0].focus();
    } else {
      contactDialogRef.current?.focus();
    }

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setContactModalState(null);
        return;
      }

      if (e.key === 'Tab') {
        const focusables = getFocusables();
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.body.style.overflow = previousOverflow;
      trigger?.focus();
    };
  }, [contactModalState]);

  // Edge state: zero eligible tours -> omit tab switcher, render MotorcycleTable unchanged
  if (tourCount === 0) {
    return <MotorcycleTable motorcycles={motorcycles} />;
  }

  const closeContactModal = () => {
    const trigger = contactModalState?.triggerEl;
    setContactModalState(null);
    trigger?.focus();
  };

  return (
    <div id="tours" ref={toursSectionRef} className="mt-6">
      {/* Tab Switcher */}
      <div
        role="tablist"
        aria-label="Shop offerings"
        className="flex items-center gap-2 border-b border-gray-200"
      >
        {fleetCount > 0 && (
          <button
            id="tab-motorcycles"
            type="button"
            role="tab"
            aria-selected={activeTab === 'motorcycles'}
            aria-controls="panel-motorcycles"
            onClick={() => onTabChange('motorcycles')}
            className={`min-h-[44px] px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
              activeTab === 'motorcycles'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-gray-600 hover:text-gray-900 hover:border-gray-300'
            }`}
          >
            Motorcycles{' '}
            <span className="ml-1 inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">
              {fleetCount}
            </span>
          </button>
        )}

        <button
          id="tab-tours"
          type="button"
          role="tab"
          aria-selected={activeTab === 'tours' || fleetCount === 0}
          aria-controls="panel-tours"
          onClick={() => onTabChange('tours')}
          className={`min-h-[44px] px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
            activeTab === 'tours' || fleetCount === 0
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-gray-600 hover:text-gray-900 hover:border-gray-300'
          }`}
        >
          Tours{' '}
          <span className="ml-1 inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">
            {tourCount}
          </span>
        </button>
      </div>

      {/* Motorcycles Panel */}
      {fleetCount > 0 && activeTab === 'motorcycles' && (
        <div id="panel-motorcycles" role="tabpanel" aria-labelledby="tab-motorcycles">
          <MotorcycleTable motorcycles={motorcycles} />
          <div className="mt-4 pt-4 border-t border-gray-100 flex justify-end">
            <button
              type="button"
              onClick={() => onTabChange('tours')}
              className="min-h-[44px] px-3 py-2 text-sm font-medium text-blue-700 hover:text-blue-800 hover:underline rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              Guided tours available at this shop →
            </button>
          </div>
        </div>
      )}

      {/* Tours Panel */}
      {(activeTab === 'tours' || fleetCount === 0) && (
        <div
          id="panel-tours"
          role="tabpanel"
          aria-labelledby="tab-tours"
          className="pt-6 space-y-4"
        >
          {fleetCount === 0 && (
            <p className="text-sm text-gray-600 bg-blue-50 border border-blue-100 rounded-lg px-4 py-2.5">
              Tours-only operator — browse available motorcycle tours below.
            </p>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {tours.map((tour) => (
              <TourCard
                key={tour.id}
                tour={tour}
                shop={shop}
                onOpenLeadModal={(selectedTour, triggerEl) => {
                  setLeadTriggerEl(triggerEl);
                  setLeadModalTour(selectedTour);
                }}
                onOpenContactModal={(selectedTour, actions, triggerEl) => {
                  setContactModalState({ tour: selectedTour, actions, triggerEl });
                }}
              />
            ))}
          </div>

          {fleetCount > 0 && (
            <div className="pt-2 border-t border-gray-100 flex justify-end">
              <button
                type="button"
                onClick={() => onTabChange('motorcycles')}
                className="min-h-[44px] px-3 py-2 text-sm font-medium text-blue-700 hover:text-blue-800 hover:underline rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                See all rentals at this shop →
              </button>
            </div>
          )}
        </div>
      )}

      {/* Lead Capture Modal (request_form) */}
      <TourLeadModal
        isOpen={Boolean(leadModalTour)}
        onClose={() => setLeadModalTour(null)}
        tour={leadModalTour}
        shop={shop}
        sourcePage={sourcePage}
        triggerRef={leadTriggerEl}
      />

      {/* Contact-Only Fallback Modal */}
      {contactModalState &&
        typeof window !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-50 overflow-y-auto">
            <div
              className="fixed inset-0 bg-black/50 backdrop-blur-sm"
              onClick={closeContactModal}
              aria-hidden="true"
            />
            <div className="flex min-h-full items-center justify-center p-4">
              <div
                ref={contactDialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="tour-contact-modal-title"
                tabIndex={-1}
                className="relative w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-gray-200 space-y-4 focus:outline-none"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2
                      id="tour-contact-modal-title"
                      className="text-lg font-semibold text-gray-900"
                    >
                      Contact {shop.provider_name}
                    </h2>
                    <p className="text-sm text-gray-600 mt-0.5">{contactModalState.tour.name}</p>
                  </div>
                  <button
                    type="button"
                    onClick={closeContactModal}
                    aria-label="Close contact dialog"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    <XMarkIcon className="w-5 h-5" aria-hidden="true" />
                  </button>
                </div>

                {contactModalState.actions.length > 0 ? (
                  <div className="flex flex-col gap-2.5">
                    {contactModalState.actions.map((action, index) => (
                      <a
                        key={`${action.source}-${action.href}`}
                        href={action.href}
                        target={action.external ? '_blank' : undefined}
                        rel={action.external ? 'noopener noreferrer' : undefined}
                        onClick={() =>
                          trackClassifiedShopAction(action.classification, {
                            shopId: shop.id,
                            surface: 'shop_page',
                            placement: 'shop_tour_card',
                          })
                        }
                        onAuxClick={(e) => {
                          if (isMiddleClickActivation(e)) {
                            trackClassifiedShopAction(action.classification, {
                              shopId: shop.id,
                              surface: 'shop_page',
                              placement: 'shop_tour_card',
                            });
                          }
                        }}
                        className={buttonVariants({
                          variant: index === 0 ? 'primary' : 'outline',
                          fullWidth: true,
                          className: 'min-h-[44px] gap-2',
                        })}
                      >
                        {renderContactIcon(action)}
                        <span>{action.actionLabel}</span>
                        {action.external && (
                          <ArrowTopRightOnSquareIcon
                            className="w-3.5 h-3.5 flex-shrink-0"
                            aria-hidden="true"
                          />
                        )}
                      </a>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-gray-600">
                    Use the contact details listed on this page to reach {shop.provider_name}.
                  </p>
                )}

                <div className="pt-2 border-t border-gray-100 flex items-center justify-between">
                  <a
                    href="#shop-contact"
                    onClick={closeContactModal}
                    className="text-sm text-blue-600 hover:underline"
                  >
                    View full contact information
                  </a>
                  <button
                    type="button"
                    onClick={closeContactModal}
                    className="min-h-[44px] px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
