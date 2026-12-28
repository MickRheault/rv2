'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircleIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { Alert, Button, Input, Spinner, Textarea } from '@/components/ui';
import {
  formatTourDuration,
  selectCardDisplayPrice,
  type PublicShopTour,
} from '@/lib/tours';
import { trackEvents } from '@/lib/analytics/gtag';

interface TourLeadModalProps {
  isOpen: boolean;
  onClose: () => void;
  tour: PublicShopTour | null;
  shop: {
    id: string;
    provider_name: string;
  };
  sourcePage: string;
  triggerRef?: HTMLElement | null;
}

interface FieldErrors {
  requested_date?: string;
  riders?: string;
  name?: string;
  email?: string;
  phone?: string;
  message?: string;
  consented?: string;
}

function getTodayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function TourLeadModal({
  isOpen,
  onClose,
  tour,
  shop,
  sourcePage,
  triggerRef,
}: TourLeadModalProps) {
  const [requestedDate, setRequestedDate] = useState('');
  const [riders, setRiders] = useState('1');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [consented, setConsented] = useState(false);
  const [companyWebsite, setCompanyWebsite] = useState('');

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const submittingRef = useRef(false);
  const sessionIdRef = useRef(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  const handleRequestClose = () => {
    if (submittingRef.current) return;
    onClose();
  };

  // Start a new isolated modal session whenever the modal opens, closes, or switches tour
  const tourId = tour?.id ?? null;
  useEffect(() => {
    sessionIdRef.current += 1;
    submittingRef.current = false;

    if (isOpen && tourId) {
      setRequestedDate('');
      setRiders('1');
      setName('');
      setEmail('');
      setPhone('');
      setMessage('');
      setConsented(false);
      setCompanyWebsite('');
      setFieldErrors({});
      setSubmitError(null);
      setSubmitting(false);
      setSubmitted(false);
    }

    return () => {
      sessionIdRef.current += 1;
      submittingRef.current = false;
    };
  }, [isOpen, tourId]);

  // Escape-to-close (locked while submitting), focus trap, body scroll lock, and focus restoration
  useEffect(() => {
    if (!isOpen) return;

    previouslyFocusedRef.current =
      triggerRef || (document.activeElement instanceof HTMLElement ? document.activeElement : null);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Focus first focusable element inside dialog
    const focusTimer = window.setTimeout(() => {
      const container = dialogRef.current;
      if (!container) return;
      const focusables = container.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      );
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!submittingRef.current) {
          onClose();
        }
        return;
      }

      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;

        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocusedRef.current?.focus();
    };
  }, [isOpen, onClose, triggerRef]);

  if (!isOpen || !tour) return null;

  const today = getTodayIsoDate();
  const formattedDuration = formatTourDuration(tour);
  const priceDisplay = selectCardDisplayPrice(tour.tour_prices, tour.price_note);

  const validateClient = (): FieldErrors => {
    const errors: FieldErrors = {};
    if (!requestedDate.trim()) {
      errors.requested_date = 'Please select a preferred start date';
    } else if (requestedDate < today) {
      errors.requested_date = 'Requested date cannot be in the past';
    }

    const ridersNum = Number(riders);
    if (!Number.isInteger(ridersNum) || ridersNum < 1 || ridersNum > 20) {
      errors.riders = 'Please enter between 1 and 20 riders';
    }

    const trimmedName = name.trim();
    if (!trimmedName) {
      errors.name = 'Your name is required';
    } else if (trimmedName.length > 120) {
      errors.name = 'Name must be 120 characters or fewer';
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedEmail)) {
      errors.email = 'Please enter a valid email address';
    } else if (trimmedEmail.length > 254) {
      errors.email = 'Email must be 254 characters or fewer';
    }

    if (phone.trim().length > 40) {
      errors.phone = 'Phone must be 40 characters or fewer';
    }

    if (message.trim().length > 2000) {
      errors.message = 'Message must be 2000 characters or fewer';
    }

    if (!consented) {
      errors.consented = 'Please confirm consent so we can forward your request';
    }

    return errors;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;

    const errors = validateClient();
    setFieldErrors(errors);
    setSubmitError(null);

    if (Object.keys(errors).length > 0) {
      return;
    }

    const requestSessionId = sessionIdRef.current;
    const requestTourId = tour.id;
    submittingRef.current = true;
    setSubmitting(true);

    try {
      const ridersNum = Number(riders);
      const response = await fetch('/api/tours/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tour_id: requestTourId,
          shop_id: shop.id,
          requested_date: requestedDate,
          riders: ridersNum,
          name: name.trim(),
          email: email.trim(),
          phone: phone.trim() || null,
          message: message.trim() || null,
          source_page: sourcePage,
          consented: true,
          company_website: companyWebsite,
        }),
      });

      const data = await response.json().catch(() => ({}));

      // Ignore stale completion if modal was closed or switched to another tour
      if (sessionIdRef.current !== requestSessionId) {
        return;
      }

      if (!response.ok) {
        if (data?.details && typeof data.details === 'object') {
          const nextErrors: FieldErrors = {};
          for (const [key, messages] of Object.entries(data.details)) {
            if (Array.isArray(messages) && messages[0]) {
              nextErrors[key as keyof FieldErrors] = String(messages[0]);
            }
          }
          setFieldErrors(nextErrors);
        }
        setSubmitError(data?.error || 'Could not submit your request. Please try again.');
        return;
      }

      if (response.status === 201) {
        trackEvents.tourLeadSubmit({
          tourId: requestTourId,
          shopId: shop.id,
          riders: ridersNum,
          placement: 'tour_lead_modal',
        });
      }

      setSubmitted(true);
    } catch {
      if (sessionIdRef.current !== requestSessionId) {
        return;
      }
      setSubmitError('Network error while sending your request. Please try again.');
    } finally {
      if (sessionIdRef.current === requestSessionId) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const modalNode = (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-sm"
        onClick={handleRequestClose}
        aria-hidden="true"
      />
      <div className="flex min-h-full items-start justify-center px-4 py-10 sm:py-16">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="tour-lead-modal-title"
          tabIndex={-1}
          className="relative w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-gray-200 max-h-[calc(100vh-5rem)] flex flex-col focus:outline-none"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-4 p-6 pb-4 border-b border-gray-100">
            <div>
              <h2 id="tour-lead-modal-title" className="text-xl font-semibold text-gray-900">
                Book this tour
              </h2>
              <p className="text-sm text-gray-600 mt-0.5">{shop.provider_name}</p>
            </div>
            <button
              type="button"
              onClick={handleRequestClose}
              disabled={submitting}
              aria-label="Close booking dialog"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-700 hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <XMarkIcon className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          <div className="overflow-y-auto p-6 space-y-5">
            {/* Read-only Tour Context */}
            <div className="rounded-lg bg-gray-50 border border-gray-200 p-4 space-y-1">
              <div className="font-semibold text-gray-900">{tour.name}</div>
              <div className="text-sm text-gray-600 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>{shop.provider_name}</span>
                {formattedDuration && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{formattedDuration}</span>
                  </>
                )}
              </div>
              <div className="text-sm font-semibold text-gray-900 pt-0.5">
                {priceDisplay.displayText}
              </div>
            </div>

            {submitted ? (
              <div className="py-4 text-center space-y-4">
                <CheckCircleIcon
                  className="w-12 h-12 text-green-600 mx-auto"
                  aria-hidden="true"
                />
                <p className="text-base font-medium text-gray-900">
                  {shop.provider_name} — we&apos;ve received your request for {tour.name}. Expect a
                  reply within 24 hours.
                </p>
                <div className="pt-2">
                  <Button type="button" variant="primary" onClick={onClose} className="min-h-[44px]">
                    Done
                  </Button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                {submitError && (
                  <Alert variant="error" title="Unable to send request">
                    {submitError}
                  </Alert>
                )}

                {/* Honeypot */}
                <div className="sr-only" aria-hidden="true">
                  <label htmlFor="tour-lead-company-website">Company website</label>
                  <input
                    id="tour-lead-company-website"
                    name="company_website"
                    type="text"
                    value={companyWebsite}
                    onChange={(e) => setCompanyWebsite(e.target.value)}
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="tour-lead-date"
                      className="block text-sm font-medium text-gray-700 mb-1"
                    >
                      Preferred start date <span className="text-red-600">*</span>
                    </label>
                    <Input
                      id="tour-lead-date"
                      name="requested_date"
                      type="date"
                      min={today}
                      required
                      value={requestedDate}
                      onChange={(e) => setRequestedDate(e.target.value)}
                      error={fieldErrors.requested_date}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="tour-lead-riders"
                      className="block text-sm font-medium text-gray-700 mb-1"
                    >
                      Number of riders <span className="text-red-600">*</span>
                    </label>
                    <Input
                      id="tour-lead-riders"
                      name="riders"
                      type="number"
                      min={1}
                      max={20}
                      step={1}
                      required
                      value={riders}
                      onChange={(e) => setRiders(e.target.value)}
                      error={fieldErrors.riders}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="tour-lead-name"
                    className="block text-sm font-medium text-gray-700 mb-1"
                  >
                    Your name <span className="text-red-600">*</span>
                  </label>
                  <Input
                    id="tour-lead-name"
                    name="name"
                    type="text"
                    maxLength={120}
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Rider"
                    error={fieldErrors.name}
                  />
                </div>

                <div>
                  <label
                    htmlFor="tour-lead-email"
                    className="block text-sm font-medium text-gray-700 mb-1"
                  >
                    Email <span className="text-red-600">*</span>
                  </label>
                  <Input
                    id="tour-lead-email"
                    name="email"
                    type="email"
                    maxLength={254}
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="alex@example.com"
                    error={fieldErrors.email}
                  />
                </div>

                <div>
                  <label
                    htmlFor="tour-lead-phone"
                    className="block text-sm font-medium text-gray-700 mb-1"
                  >
                    Phone / WhatsApp <span className="text-gray-400 font-normal">(optional)</span>
                  </label>
                  <Input
                    id="tour-lead-phone"
                    name="phone"
                    type="tel"
                    maxLength={40}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+66 81 234 5678"
                    error={fieldErrors.phone}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="tour-lead-message"
                      className="block text-sm font-medium text-gray-700"
                    >
                      Message <span className="text-gray-400 font-normal">(optional)</span>
                    </label>
                    <span className="text-xs text-gray-500">{message.length}/2000</span>
                  </div>
                  <Textarea
                    id="tour-lead-message"
                    name="message"
                    rows={3}
                    maxLength={2000}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Preferred bike model, riding experience, or questions..."
                    error={fieldErrors.message}
                  />
                </div>

                <div>
                  <label className="flex items-start gap-2.5 text-sm text-gray-700 cursor-pointer">
                    <input
                      id="tour-lead-consent"
                      name="consented"
                      type="checkbox"
                      checked={consented}
                      onChange={(e) => setConsented(e.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>
                      I agree that Global Moto Rentals may store this request and forward my
                      contact details to <strong>{shop.provider_name}</strong> so they can respond
                      with availability and pricing.
                    </span>
                  </label>
                  {fieldErrors.consented && (
                    <p className="mt-1 text-sm text-red-600" role="alert">
                      {fieldErrors.consented}
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-end gap-3 pt-2 border-t border-gray-100">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleRequestClose}
                    disabled={submitting}
                    className="min-h-[44px]"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={submitting}
                    className="min-h-[44px] flex items-center gap-2"
                  >
                    {submitting && <Spinner size="sm" />}
                    {submitting ? 'Sending...' : 'Send tour request'}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return typeof window !== 'undefined' ? createPortal(modalNode, document.body) : null;
}
