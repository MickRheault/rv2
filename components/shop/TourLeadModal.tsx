'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircleIcon,
  ChevronDownIcon,
  MinusIcon,
  PlusIcon,
  SparklesIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { Alert, Button, Spinner, Textarea } from '@/components/ui';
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
    cityName?: string | null;
    countryName?: string | null;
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

const MIN_RIDERS = 1;
const MAX_RIDERS = 20;
const QUICK_RIDER_PRESETS = [1, 2, 3, 4] as const;
const MESSAGE_MAX_LENGTH = 2000;
const MESSAGE_COUNTER_THRESHOLD = 1600;

function formatLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(base: Date, days: number): Date {
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  return next;
}

function getDateQuickPicks(now: Date = new Date()): Array<{ label: string; value: string }> {
  const tomorrow = addDays(now, 1);
  // Upcoming Saturday (if today is Saturday, pick next Saturday so it's always a future date)
  const dayOfWeek = now.getDay(); // 0 = Sun .. 6 = Sat
  const daysUntilSaturday = dayOfWeek === 6 ? 7 : (6 - dayOfWeek + 7) % 7 || 7;
  const weekend = addDays(now, daysUntilSaturday);
  const nextWeek = addDays(now, 7);

  const candidates = [
    { label: 'Tomorrow', value: formatLocalIsoDate(tomorrow) },
    { label: 'This weekend', value: formatLocalIsoDate(weekend) },
    { label: 'Next week', value: formatLocalIsoDate(nextWeek) },
  ];

  // Deduplicate if tomorrow happens to be Saturday or weekend equals next week
  const seen = new Set<string>();
  return candidates.filter((item) => {
    if (seen.has(item.value)) return false;
    seen.add(item.value);
    return true;
  });
}

function getInputClassName(hasError: boolean): string {
  return [
    'w-full min-h-[44px] px-3 py-2 rounded-xl border bg-white text-base sm:text-sm text-gray-900',
    'placeholder-gray-400 transition-colors duration-150',
    'focus:outline-none focus:ring-2 focus:ring-offset-0',
    'disabled:bg-gray-50 disabled:text-gray-500 disabled:cursor-not-allowed',
    hasError
      ? 'border-red-400 focus:border-red-500 focus:ring-red-200'
      : 'border-gray-300 focus:border-blue-500 focus:ring-blue-100',
  ].join(' ');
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
  const [riders, setRiders] = useState(1);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [showMessage, setShowMessage] = useState(false);
  const [includeSimilarShops, setIncludeSimilarShops] = useState(false);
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

  const dateInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const consentInputRef = useRef<HTMLInputElement>(null);
  const doneButtonRef = useRef<HTMLButtonElement>(null);

  const clearFieldError = (field: keyof FieldErrors) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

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
      setRiders(1);
      setName('');
      setEmail('');
      setPhone('');
      setMessage('');
      setShowMessage(false);
      setIncludeSimilarShops(false);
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

    // Focus the first interactive form control instead of the header close button
    const focusTimer = window.setTimeout(() => {
      if (dateInputRef.current) {
        dateInputRef.current.focus();
        return;
      }
      const container = dialogRef.current;
      if (!container) return;
      const focusables = container.querySelectorAll<HTMLElement>(
        'input:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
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

  // Move focus to Done button when submission completes
  useEffect(() => {
    if (submitted) {
      doneButtonRef.current?.focus();
    }
  }, [submitted]);

  if (!isOpen || !tour) return null;

  const today = formatLocalIsoDate(new Date());
  const dateQuickPicks = getDateQuickPicks();
  const formattedDuration = formatTourDuration(tour);
  const priceDisplay = selectCardDisplayPrice(tour.tour_prices, tour.price_note);

  const areaLabel = shop.cityName?.trim() || shop.countryName?.trim() || null;
  const similarShopsLabel = areaLabel
    ? `Also check similar tour shops in ${areaLabel} so I can compare options`
    : 'Also check similar local tour shops so I can compare options';

  const updateRiders = (nextValue: number) => {
    const clamped = Math.min(MAX_RIDERS, Math.max(MIN_RIDERS, Math.round(nextValue)));
    setRiders(clamped);
    clearFieldError('riders');
  };

  const focusFirstInvalidField = (errors: FieldErrors) => {
    if (errors.requested_date) {
      dateInputRef.current?.focus();
    } else if (errors.name) {
      nameInputRef.current?.focus();
    } else if (errors.email) {
      emailInputRef.current?.focus();
    } else if (errors.phone) {
      phoneInputRef.current?.focus();
    } else if (errors.message) {
      setShowMessage(true);
      window.setTimeout(() => messageInputRef.current?.focus(), 0);
    } else if (errors.consented) {
      consentInputRef.current?.focus();
    }
  };

  const validateClient = (): FieldErrors => {
    const errors: FieldErrors = {};
    if (!requestedDate.trim()) {
      errors.requested_date = 'Please select a preferred start date';
    } else if (requestedDate < today) {
      errors.requested_date = 'Requested date cannot be in the past';
    }

    if (!Number.isInteger(riders) || riders < MIN_RIDERS || riders > MAX_RIDERS) {
      errors.riders = 'Please select between 1 and 20 riders';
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

    if (message.trim().length > MESSAGE_MAX_LENGTH) {
      errors.message = 'Message must be 2000 characters or fewer';
    }

    if (!consented) {
      errors.consented = 'Please confirm consent so GMR can process your inquiry';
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
      focusFirstInvalidField(errors);
      return;
    }

    const requestSessionId = sessionIdRef.current;
    const requestTourId = tour.id;
    submittingRef.current = true;
    setSubmitting(true);

    try {
      const response = await fetch('/api/tours/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tour_id: requestTourId,
          shop_id: shop.id,
          requested_date: requestedDate,
          riders,
          name: name.trim(),
          email: email.trim(),
          phone: phone.trim() || null,
          message: message.trim() || null,
          source_page: sourcePage,
          consented: true,
          include_similar_shops: includeSimilarShops,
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
          focusFirstInvalidField(nextErrors);
        }
        setSubmitError(data?.error || 'Could not submit your inquiry. Please try again.');
        return;
      }

      if (response.status === 201) {
        trackEvents.tourLeadSubmit({
          tourId: requestTourId,
          shopId: shop.id,
          riders,
          placement: 'tour_lead_modal',
        });
      }

      setSubmitted(true);
    } catch {
      if (sessionIdRef.current !== requestSessionId) {
        return;
      }
      setSubmitError('Network error while sending your inquiry. Please try again.');
    } finally {
      if (sessionIdRef.current === requestSessionId) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const modalNode = (
    <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain">
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-sm"
        onClick={handleRequestClose}
        aria-hidden="true"
      />
      <div className="flex min-h-full items-end sm:items-center justify-center sm:p-4">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="tour-lead-modal-title"
          tabIndex={-1}
          className="relative w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl border border-gray-200 max-h-[92dvh] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden overscroll-contain focus:outline-none"
        >
          {/* Compact Header */}
          <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-gray-100">
            <div className="min-w-0">
              <h2
                id="tour-lead-modal-title"
                className="text-lg font-semibold text-gray-900 leading-tight"
              >
                Check availability
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Free inquiry · No payment required · We&apos;ll reply within 24h
              </p>
            </div>
            <button
              type="button"
              onClick={handleRequestClose}
              disabled={submitting}
              aria-label="Close availability dialog"
              className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 inline-flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-700 hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <XMarkIcon className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {submitted ? (
            <div className="overflow-y-auto px-5 py-6 space-y-4">
              <div className="text-center space-y-2">
                <CheckCircleIcon
                  className="w-11 h-11 text-green-600 mx-auto"
                  aria-hidden="true"
                />
                <h3 className="text-lg font-semibold text-gray-900">Inquiry sent!</h3>
                <p className="text-sm text-gray-600">
                  Global Moto Rentals received your request and will reply to{' '}
                  <span className="font-medium text-gray-900">{email.trim()}</span> within 24
                  hours.
                </p>
              </div>

              <dl className="rounded-xl bg-gray-50 border border-gray-200 px-4 py-3 text-sm space-y-1.5">
                <div className="flex justify-between gap-3">
                  <dt className="text-gray-500">Tour</dt>
                  <dd className="font-medium text-gray-900 text-right">{tour.name}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-gray-500">Shop</dt>
                  <dd className="text-gray-900 text-right">{shop.provider_name}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-gray-500">Preferred date</dt>
                  <dd className="font-medium text-gray-900 text-right">{requestedDate}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-gray-500">Riders</dt>
                  <dd className="text-gray-900 text-right">
                    {riders} {riders === 1 ? 'rider' : 'riders'}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-gray-500">Compare similar shops</dt>
                  <dd className="text-gray-900 text-right">
                    {includeSimilarShops
                      ? areaLabel
                        ? `Yes (${areaLabel})`
                        : 'Yes'
                      : 'This shop only'}
                  </dd>
                </div>
              </dl>

              <Button
                ref={doneButtonRef}
                type="button"
                variant="primary"
                fullWidth
                onClick={onClose}
                className="min-h-[44px]"
              >
                Done
              </Button>
            </div>
          ) : (
            <form
              id="tour-lead-form"
              onSubmit={handleSubmit}
              noValidate
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="overflow-y-auto px-5 py-3.5 space-y-3 flex-1">
                {/* Single-line Tour Summary Pill (shop name shown once) */}
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="font-semibold text-sm text-gray-900 truncate">{tour.name}</div>
                    <div className="text-sm font-semibold text-blue-700 whitespace-nowrap flex-shrink-0">
                      {priceDisplay.displayText}
                    </div>
                  </div>
                  <div className="text-xs text-gray-600 flex flex-wrap items-center gap-x-1.5 mt-0.5">
                    <span className="truncate">{shop.provider_name}</span>
                    {formattedDuration && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="whitespace-nowrap">{formattedDuration}</span>
                      </>
                    )}
                  </div>
                </div>

                {submitError && (
                  <Alert variant="error" title="Unable to send inquiry">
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

                {/* Row 1: Date + Riders */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="tour-lead-date"
                      className="block text-xs font-medium text-gray-700 mb-1"
                    >
                      Preferred start date <span className="text-red-600" aria-hidden="true">*</span>
                    </label>
                    <div className="flex flex-wrap gap-1 mb-1.5">
                      {dateQuickPicks.map((pick) => {
                        const active = requestedDate === pick.value;
                        return (
                          <button
                            key={pick.label}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              setRequestedDate(pick.value);
                              clearFieldError('requested_date');
                            }}
                            className={`px-2 py-0.5 rounded-full text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                              active
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-white text-gray-600 border-gray-200 hover:border-blue-300 hover:text-blue-700'
                            }`}
                          >
                            {pick.label}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      ref={dateInputRef}
                      id="tour-lead-date"
                      name="requested_date"
                      type="date"
                      min={today}
                      required
                      value={requestedDate}
                      onChange={(e) => {
                        setRequestedDate(e.target.value);
                        clearFieldError('requested_date');
                      }}
                      aria-invalid={Boolean(fieldErrors.requested_date)}
                      aria-describedby={
                        fieldErrors.requested_date ? 'tour-lead-date-error' : undefined
                      }
                      className={getInputClassName(Boolean(fieldErrors.requested_date))}
                    />
                    {fieldErrors.requested_date && (
                      <p id="tour-lead-date-error" className="mt-1 text-xs text-red-600" role="alert">
                        {fieldErrors.requested_date}
                      </p>
                    )}
                  </div>

                  <div>
                    <span
                      id="tour-lead-riders-label"
                      className="block text-xs font-medium text-gray-700 mb-1"
                    >
                      Riders <span className="text-red-600" aria-hidden="true">*</span>
                    </span>
                    <div
                      className="flex items-center gap-1 mb-1.5"
                      role="group"
                      aria-labelledby="tour-lead-riders-label"
                    >
                      {QUICK_RIDER_PRESETS.map((preset) => {
                        const active = preset === 4 ? riders >= 4 : riders === preset;
                        return (
                          <button
                            key={preset}
                            type="button"
                            aria-pressed={active}
                            onClick={() => updateRiders(preset)}
                            className={`px-2.5 py-0.5 rounded-full text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                              active
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-white text-gray-600 border-gray-200 hover:border-blue-300 hover:text-blue-700'
                            }`}
                          >
                            {preset === 4 ? '4+' : preset}
                          </button>
                        );
                      })}
                    </div>
                    <div
                      className={`flex items-center justify-between min-h-[44px] rounded-xl border bg-white px-1.5 ${
                        fieldErrors.riders ? 'border-red-400' : 'border-gray-300'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => updateRiders(riders - 1)}
                        disabled={riders <= MIN_RIDERS || submitting}
                        aria-label="Decrease riders"
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-gray-700 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        <MinusIcon className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <span
                        data-testid="tour-lead-riders-value"
                        className="text-sm font-medium text-gray-900 select-none"
                        aria-live="polite"
                      >
                        {riders} {riders === 1 ? 'rider' : 'riders'}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateRiders(riders + 1)}
                        disabled={riders >= MAX_RIDERS || submitting}
                        aria-label="Increase riders"
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-gray-700 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        <PlusIcon className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                    {fieldErrors.riders && (
                      <p className="mt-1 text-xs text-red-600" role="alert">
                        {fieldErrors.riders}
                      </p>
                    )}
                  </div>
                </div>

                {/* Row 2: Name + Email */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="tour-lead-name"
                      className="block text-xs font-medium text-gray-700 mb-1"
                    >
                      Your name <span className="text-red-600" aria-hidden="true">*</span>
                    </label>
                    <input
                      ref={nameInputRef}
                      id="tour-lead-name"
                      name="name"
                      type="text"
                      autoComplete="name"
                      enterKeyHint="next"
                      maxLength={120}
                      required
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        clearFieldError('name');
                      }}
                      placeholder="Alex Rider"
                      aria-invalid={Boolean(fieldErrors.name)}
                      aria-describedby={fieldErrors.name ? 'tour-lead-name-error' : undefined}
                      className={getInputClassName(Boolean(fieldErrors.name))}
                    />
                    {fieldErrors.name && (
                      <p id="tour-lead-name-error" className="mt-1 text-xs text-red-600" role="alert">
                        {fieldErrors.name}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="tour-lead-email"
                      className="block text-xs font-medium text-gray-700 mb-1"
                    >
                      Email <span className="text-red-600" aria-hidden="true">*</span>
                    </label>
                    <input
                      ref={emailInputRef}
                      id="tour-lead-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      enterKeyHint="next"
                      maxLength={254}
                      required
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        clearFieldError('email');
                      }}
                      placeholder="alex@example.com"
                      aria-invalid={Boolean(fieldErrors.email)}
                      aria-describedby={fieldErrors.email ? 'tour-lead-email-error' : undefined}
                      className={getInputClassName(Boolean(fieldErrors.email))}
                    />
                    {fieldErrors.email && (
                      <p id="tour-lead-email-error" className="mt-1 text-xs text-red-600" role="alert">
                        {fieldErrors.email}
                      </p>
                    )}
                  </div>
                </div>

                {/* Row 3: Phone / WhatsApp (optional) + Collapsible Message */}
                <div className="space-y-2">
                  <div>
                    <label
                      htmlFor="tour-lead-phone"
                      className="block text-xs font-medium text-gray-700 mb-1"
                    >
                      Phone / WhatsApp{' '}
                      <span className="text-gray-400 font-normal">(optional)</span>
                    </label>
                    <input
                      ref={phoneInputRef}
                      id="tour-lead-phone"
                      name="phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      enterKeyHint="done"
                      maxLength={40}
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        clearFieldError('phone');
                      }}
                      placeholder="+66 81 234 5678"
                      aria-invalid={Boolean(fieldErrors.phone)}
                      aria-describedby={fieldErrors.phone ? 'tour-lead-phone-error' : undefined}
                      className={getInputClassName(Boolean(fieldErrors.phone))}
                    />
                    {fieldErrors.phone && (
                      <p id="tour-lead-phone-error" className="mt-1 text-xs text-red-600" role="alert">
                        {fieldErrors.phone}
                      </p>
                    )}
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => setShowMessage((prev) => !prev)}
                      aria-expanded={showMessage}
                      aria-controls="tour-lead-message-panel"
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 py-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      <ChevronDownIcon
                        className={`w-3.5 h-3.5 transition-transform ${
                          showMessage ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        {showMessage
                          ? 'Hide note'
                          : '+ Add a question or bike preference (optional)'}
                      </span>
                    </button>

                    {showMessage && (
                      <div id="tour-lead-message-panel" className="mt-1.5">
                        <div className="flex items-center justify-between mb-1">
                          <label
                            htmlFor="tour-lead-message"
                            className="block text-xs font-medium text-gray-700"
                          >
                            Message <span className="text-gray-400 font-normal">(optional)</span>
                          </label>
                          {message.length >= MESSAGE_COUNTER_THRESHOLD && (
                            <span className="text-xs text-gray-500">
                              {message.length}/{MESSAGE_MAX_LENGTH}
                            </span>
                          )}
                        </div>
                        <Textarea
                          ref={messageInputRef}
                          id="tour-lead-message"
                          name="message"
                          rows={2}
                          maxLength={MESSAGE_MAX_LENGTH}
                          value={message}
                          onChange={(e) => {
                            setMessage(e.target.value);
                            clearFieldError('message');
                          }}
                          placeholder="Preferred bike model, riding experience, or questions..."
                          error={fieldErrors.message}
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Multi-shop comparison opt-in (GMR differentiator) */}
                <label className="flex items-start gap-2.5 rounded-xl bg-blue-50/70 border border-blue-200/80 px-3.5 py-2.5 cursor-pointer hover:bg-blue-50 transition-colors">
                  <input
                    id="tour-lead-similar-shops"
                    name="include_similar_shops"
                    type="checkbox"
                    checked={includeSimilarShops}
                    onChange={(e) => setIncludeSimilarShops(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-blue-300 text-blue-600 focus:ring-blue-500 flex-shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-semibold text-gray-900">
                        {similarShopsLabel}
                      </span>
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800">
                        <SparklesIcon className="w-3 h-3" aria-hidden="true" />
                        Recommended
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-600 mt-0.5">
                      1 reply from GMR · Backup availability if full · Zero spam
                    </p>
                  </div>
                </label>

                {/* Compact 1-line consent */}
                <div>
                  <label className="flex items-start gap-2 text-xs text-gray-600 cursor-pointer">
                    <input
                      ref={consentInputRef}
                      id="tour-lead-consent"
                      name="consented"
                      type="checkbox"
                      checked={consented}
                      onChange={(e) => {
                        setConsented(e.target.checked);
                        clearFieldError('consented');
                      }}
                      aria-invalid={Boolean(fieldErrors.consented)}
                      aria-describedby={
                        fieldErrors.consented ? 'tour-lead-consent-error' : undefined
                      }
                      className="mt-0.5 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 flex-shrink-0"
                    />
                    <span>
                      I agree Global Moto Rentals may store this request to check availability and
                      reply to me.
                    </span>
                  </label>
                  {fieldErrors.consented && (
                    <p id="tour-lead-consent-error" className="mt-1 text-xs text-red-600" role="alert">
                      {fieldErrors.consented}
                    </p>
                  )}
                </div>
              </div>

              {/* Sticky Submit Footer */}
              <div className="sticky bottom-0 bg-white px-5 pt-2.5 pb-4 border-t border-gray-100">
                <Button
                  type="submit"
                  variant="primary"
                  fullWidth
                  disabled={submitting}
                  className="min-h-[46px] flex items-center justify-center gap-2 text-sm font-semibold"
                >
                  {submitting && <Spinner size="sm" />}
                  {submitting ? 'Sending...' : 'Send free inquiry'}
                </Button>
                <p className="text-[11px] text-gray-500 text-center mt-1.5">
                  Free inquiry · Zero spam · GMR replies within 24h
                </p>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );

  return typeof window !== 'undefined' ? createPortal(modalNode, document.body) : null;
}
