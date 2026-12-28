import { z } from 'zod';
import { TOUR_LEAD_STATUSES } from '@/lib/tours';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns the earliest acceptable YYYY-MM-DD date considering UTC-12 client timezone offset
 * so riders west of UTC are never falsely rejected for selecting their local "today".
 */
export function getEarliestAllowedLeadDate(now: Date = new Date()): string {
  const utcMinus12 = new Date(now.getTime() - 12 * 60 * 60 * 1000);
  const year = utcMinus12.getUTCFullYear();
  const month = String(utcMinus12.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utcMinus12.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isValidCalendarDate(dateStr: string): boolean {
  if (!ISO_DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  return (
    parsed.getUTCFullYear() === y &&
    parsed.getUTCMonth() === m - 1 &&
    parsed.getUTCDate() === d
  );
}

export const tourLeadSubmissionSchema = z.object({
  tour_id: z.string().uuid('Invalid tour_id'),
  shop_id: z.string().uuid('Invalid shop_id'),
  requested_date: z
    .string()
    .trim()
    .refine(isValidCalendarDate, 'Please enter a valid date (YYYY-MM-DD)')
    .refine(
      (dateStr) => dateStr >= getEarliestAllowedLeadDate(),
      'Requested date cannot be in the past'
    ),
  riders: z.coerce
    .number({ invalid_type_error: 'Number of riders must be a whole number' })
    .int('Number of riders must be a whole number')
    .min(1, 'At least 1 rider is required')
    .max(20, 'Maximum 20 riders per request'),
  name: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length >= 1, 'Your name is required')
    .refine((s) => s.length <= 120, 'Name must be 120 characters or fewer'),
  email: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length <= 254, 'Email must be 254 characters or fewer')
    .refine((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s), 'Please enter a valid email address'),
  phone: z.preprocess(
    (val) => {
      if (val === undefined || val === null) return null;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        return trimmed.length > 0 ? trimmed : null;
      }
      return val;
    },
    z.string().max(40, 'Phone number must be 40 characters or fewer').nullable().optional()
  ),
  message: z.preprocess(
    (val) => {
      if (val === undefined || val === null) return null;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        return trimmed.length > 0 ? trimmed : null;
      }
      return val;
    },
    z.string().max(2000, 'Message must be 2000 characters or fewer').nullable().optional()
  ),
  source_page: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length > 0 && s.startsWith('/'), 'source_page must be a non-empty relative path')
    .refine((s) => s.length <= 500, 'source_page is too long'),
  consented: z.literal(true, {
    errorMap: () => ({ message: 'Consent is required to submit a tour request' }),
  }),
  include_similar_shops: z.boolean().optional().default(false),
  company_website: z.string().optional(),
});

export type TourLeadSubmissionInput = z.infer<typeof tourLeadSubmissionSchema>;

export const tourLeadAdminUpdateSchema = z
  .object({
    status: z.enum(TOUR_LEAD_STATUSES).optional(),
    admin_notes: z.string().max(5000).nullable().optional(),
  })
  .refine((data) => data.status !== undefined || data.admin_notes !== undefined, {
    message: 'At least one of status or admin_notes must be provided',
  });

export type TourLeadAdminUpdateInput = z.infer<typeof tourLeadAdminUpdateSchema>;
