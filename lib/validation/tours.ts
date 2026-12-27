import { z } from 'zod';
import {
  TOUR_BOOKING_MODES,
  TOUR_EXTRA_UNITS,
  TOUR_PRICE_BASES,
  TOUR_PRICE_ROOMS,
  TOUR_PRICE_UNITS,
  TOUR_RIDING_TYPES,
  TOUR_STATUSES,
  TOUR_STYLES,
  TOUR_TYPES,
} from '@/lib/tours';

const ISO_CURRENCY_REGEX = /^[A-Z]{3}$/;
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HTTP_URL_REGEX = /^https?:\/\/.+/i;

const nullableTrimmedString = (maxLength = 2000) =>
  z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        return trimmed.length > 0 ? trimmed : null;
      }
      return val;
    },
    z.string().max(maxLength).nullable().optional()
  );

const nullableHttpUrl = z.preprocess(
  (val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
    return val;
  },
  z
    .string()
    .regex(HTTP_URL_REGEX, 'Must be a valid http(s):// URL')
    .max(2048)
    .nullable()
    .optional()
);

const nullablePositiveInt = z.preprocess(
  (val) => {
    if (val === undefined) return undefined;
    if (val === null || val === '') return null;
    const num = typeof val === 'string' ? Number(val) : val;
    return num;
  },
  z.number().int().positive().nullable().optional()
);

const nullableNonNegativeInt = z.preprocess(
  (val) => {
    if (val === undefined) return undefined;
    if (val === null || val === '') return null;
    const num = typeof val === 'string' ? Number(val) : val;
    return num;
  },
  z.number().int().min(0).nullable().optional()
);

const nullablePositiveNumber = z.preprocess(
  (val) => {
    if (val === undefined) return undefined;
    if (val === null || val === '') return null;
    const num = typeof val === 'string' ? Number(val) : val;
    return num;
  },
  z.number().positive().nullable().optional()
);

export const tourPriceInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    label: z
      .string()
      .transform((s) => s.trim())
      .refine((s) => s.length > 0, 'Price label is required')
      .refine((s) => s.length <= 200, 'Price label must be 200 characters or fewer'),
    amount: z.coerce
      .number({ invalid_type_error: 'Price amount must be a valid number' })
      .refine((n) => Number.isFinite(n) && n > 0, 'Price amount must be greater than 0'),
    currency: z
      .string()
      .transform((s) => s.trim().toUpperCase())
      .refine((s) => ISO_CURRENCY_REGEX.test(s), 'Currency must be a 3-letter ISO code (e.g., USD, EUR, THB)'),
    basis: z.enum(TOUR_PRICE_BASES).default('unknown'),
    unit: z.enum(TOUR_PRICE_UNITS),
    is_from: z.boolean().default(false),
    bike_model: nullableTrimmedString(160),
    riders_min: nullablePositiveInt,
    riders_max: nullablePositiveInt,
    room: z.enum(TOUR_PRICE_ROOMS).default('na'),
    supplier_label: nullableTrimmedString(200),
    source_text: nullableTrimmedString(500),
    sort_order: z.coerce.number().int().min(0).default(0),
  })
  .superRefine((row, ctx) => {
    if (row.riders_min != null && row.riders_max != null && row.riders_max < row.riders_min) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['riders_max'],
        message: 'riders_max must be greater than or equal to riders_min',
      });
    }
  });

export type TourPriceInput = z.infer<typeof tourPriceInputSchema>;

export const tourExtraInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length > 0, 'Extra name is required')
    .refine((s) => s.length <= 160, 'Extra name must be 160 characters or fewer'),
  amount: z.coerce
    .number({ invalid_type_error: 'Extra amount must be a valid number' })
    .refine((n) => Number.isFinite(n) && n >= 0, 'Extra amount must be 0 or greater'),
  currency: z
    .string()
    .transform((s) => s.trim().toUpperCase())
    .refine((s) => ISO_CURRENCY_REGEX.test(s), 'Currency must be a 3-letter ISO code'),
  unit: z.enum(TOUR_EXTRA_UNITS),
  note: nullableTrimmedString(500),
  sort_order: z.coerce.number().int().min(0).default(0),
});

export type TourExtraInput = z.infer<typeof tourExtraInputSchema>;

export const tourPricesArraySchema = z
  .array(tourPriceInputSchema)
  .max(50, 'At most 50 price rows per tour')
  .superRefine((prices, ctx) => {
    const fromRentalIncludedCount = prices.filter(
      (p) => p.is_from === true && p.basis === 'rental_included'
    ).length;
    if (fromRentalIncludedCount > 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'At most one tour price row can have is_from=true with basis="rental_included"',
      });
    }
  });

export const tourExtrasArraySchema = z
  .array(tourExtraInputSchema)
  .max(50, 'At most 50 extras per tour');

export const tourPayloadBaseSchema = z.object({
  shop_id: z.string().uuid('shop_id must be a valid UUID').optional(),
  slug: z
    .string()
    .transform((s) => s.trim().toLowerCase())
    .refine((s) => s.length === 0 || SLUG_REGEX.test(s), 'Slug must contain only lowercase letters, numbers, and hyphens')
    .optional(),
  name: z
    .string()
    .transform((s) => s.trim().replace(/\s+/g, ' '))
    .refine((s) => s.length > 0, 'Tour name is required')
    .refine((s) => s.length <= 200, 'Tour name must be 200 characters or fewer'),
  summary: nullableTrimmedString(600),
  description: nullableTrimmedString(10000),
  status: z.enum(TOUR_STATUSES).default('draft'),
  source_url: nullableHttpUrl,
  source_name: nullableTrimmedString(160),
  bike_included: z.boolean().nullable().optional(),
  tour_type: z.enum(TOUR_TYPES).nullable().optional(),
  riding: z.enum(TOUR_RIDING_TYPES).nullable().optional(),
  style: z.enum(TOUR_STYLES).nullable().optional(),
  duration_days: nullablePositiveInt,
  duration_nights: nullableNonNegativeInt,
  duration_hours: nullablePositiveInt,
  duration_text: nullableTrimmedString(160),
  distance_km: nullablePositiveNumber,
  group_min: nullablePositiveInt,
  group_max: nullablePositiveInt,
  difficulty: z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null || val === '') return null;
      return typeof val === 'string' ? Number(val) : val;
    },
    z.number().int().min(1).max(5).nullable().optional()
  ),
  languages: z.array(z.string().trim().min(1).max(60)).max(20).optional().default([]),
  start_city_id: z.string().uuid().nullable().optional(),
  end_city_id: z.string().uuid().nullable().optional(),
  best_season: nullableTrimmedString(160),
  included: z.array(z.string().trim().min(1).max(300)).max(50).optional().default([]),
  excluded: z.array(z.string().trim().min(1).max(300)).max(50).optional().default([]),
  highlights: z.array(z.string().trim().min(1).max(300)).max(50).optional().default([]),
  itinerary: z.array(z.record(z.unknown())).nullable().optional(),
  images: z.array(z.record(z.unknown())).optional().default([]),
  booking_url: nullableHttpUrl,
  booking_mode: z.enum(TOUR_BOOKING_MODES).default('request_form'),
  price_note: nullableTrimmedString(500),
  last_crawled_at: z.string().datetime().nullable().optional(),
  prices: tourPricesArraySchema.optional(),
  extras: tourExtrasArraySchema.optional(),
});

export function validateTourCrossFieldRules(
  data: {
    status?: string;
    duration_days?: number | null;
    duration_hours?: number | null;
    group_min?: number | null;
    group_max?: number | null;
    booking_mode?: string;
    booking_url?: string | null;
  },
  ctx: z.RefinementCtx
) {
  if (data.group_min != null && data.group_max != null && data.group_max < data.group_min) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['group_max'],
      message: 'group_max must be greater than or equal to group_min',
    });
  }

  if (data.status === 'active' && data.duration_days == null && data.duration_hours == null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['duration_days'],
      message: 'Active tours must specify duration_days or duration_hours',
    });
  }

  if (
    data.booking_mode === 'outbound_link' &&
    (!data.booking_url || !HTTP_URL_REGEX.test(data.booking_url))
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['booking_url'],
      message: 'booking_url with http(s):// is required when booking_mode is "outbound_link"',
    });
  }
}

export const tourSaveSchema = tourPayloadBaseSchema.superRefine(validateTourCrossFieldRules);

export type TourSaveInput = z.infer<typeof tourSaveSchema>;

export const tourPatchSchema = tourPayloadBaseSchema
  .extend({
    expected_updated_at: z.string().datetime().optional(),
  })
  .partial()
  .superRefine((data, ctx) => {
    if (data.group_min != null && data.group_max != null && data.group_max < data.group_min) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['group_max'],
        message: 'group_max must be greater than or equal to group_min',
      });
    }
    if (
      data.booking_mode === 'outbound_link' &&
      data.booking_url !== undefined &&
      (!data.booking_url || !HTTP_URL_REGEX.test(data.booking_url))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['booking_url'],
        message: 'booking_url with http(s):// is required when booking_mode is "outbound_link"',
      });
    }
  });
