import { z } from 'zod';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import type { Database } from '@/lib/supabase/database.types';

export type BrandRow = Database['public']['Tables']['brands']['Row'];
export type CategoryRow = Database['public']['Tables']['categories']['Row'];

export const MAX_CATALOG_NAME_LENGTH = 100;
export const MAX_CATEGORY_DESCRIPTION_LENGTH = 500;

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const DESCRIPTION_CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function normalizeCatalogName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export function catalogNameKey(raw: string): string {
  return normalizeCatalogName(raw).toLowerCase();
}

export class ReferenceCatalogValidationError extends Error {
  public readonly details?: Record<string, string[]>;

  constructor(message: string, details?: Record<string, string[]>) {
    super(message);
    this.name = 'ReferenceCatalogValidationError';
    this.details = details;
  }
}

export class ReferenceCatalogConflictError extends Error {
  public readonly resource: 'brand' | 'category';
  public readonly existing?: { id: string; name: string };
  public readonly details?: Record<string, string[]>;

  constructor(
    resource: 'brand' | 'category',
    message: string,
    existing?: { id: string; name: string }
  ) {
    super(message);
    this.name = 'ReferenceCatalogConflictError';
    this.resource = resource;
    this.existing = existing;
    this.details = existing
      ? {
          name: [`Conflicts with existing ${resource} "${existing.name}" (id: ${existing.id})`],
        }
      : {
          name: [message],
        };
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const catalogNameSchema = z
  .string({
    required_error: 'Name is required and cannot be blank',
    invalid_type_error: 'Name must be a string',
  })
  .refine((val) => !CONTROL_CHARS_REGEX.test(val), {
    message: 'Name cannot contain control characters',
  })
  .transform((val) => normalizeCatalogName(val))
  .refine((val) => val.length >= 1, {
    message: 'Name is required and cannot be blank',
  })
  .refine((val) => val.length <= MAX_CATALOG_NAME_LENGTH, {
    message: `Name must be at most ${MAX_CATALOG_NAME_LENGTH} characters`,
  });

const categoryDescriptionSchema = z
  .union([
    z.null(),
    z
      .string({
        invalid_type_error: 'Description must be a string or null',
      })
      .refine((val) => !DESCRIPTION_CONTROL_CHARS_REGEX.test(val), {
        message: 'Description cannot contain control characters',
      })
      .transform((val) => {
        const trimmed = val.trim();
        return trimmed.length > 0 ? trimmed : null;
      })
      .refine((val) => val === null || val.length <= MAX_CATEGORY_DESCRIPTION_LENGTH, {
        message: `Description must be at most ${MAX_CATEGORY_DESCRIPTION_LENGTH} characters`,
      }),
  ])
  .optional();

export const BrandCreatePayloadSchema = z
  .object({
    name: catalogNameSchema,
  })
  .strict();

export const CategoryCreatePayloadSchema = z
  .object({
    name: catalogNameSchema,
    description: categoryDescriptionSchema,
  })
  .strict();

export type ValidatedBrandCreatePayload = z.infer<typeof BrandCreatePayloadSchema>;
export type ValidatedCategoryCreatePayload = z.infer<typeof CategoryCreatePayloadSchema>;

function formatZodValidationError(
  error: z.ZodError,
  resourceLabel: string
): ReferenceCatalogValidationError {
  const details: Record<string, string[]> = {};
  const messages: string[] = [];

  for (const issue of error.issues) {
    if (issue.code === 'unrecognized_keys' && 'keys' in issue && Array.isArray(issue.keys)) {
      const keysList = issue.keys.join(', ');
      const msg = `Unexpected field(s): ${keysList}`;
      details._unexpected = [...(details._unexpected ?? []), msg];
      messages.push(msg);
      continue;
    }

    const field = issue.path.length > 0 ? issue.path.join('.') : 'body';
    const msg = issue.message || `Invalid ${field}`;
    details[field] = [...(details[field] ?? []), msg];
    messages.push(msg);
  }

  return new ReferenceCatalogValidationError(
    messages[0] || `Invalid ${resourceLabel} payload`,
    details
  );
}

export function parseBrandCreatePayload(raw: unknown): ValidatedBrandCreatePayload {
  if (!isPlainObject(raw)) {
    throw new ReferenceCatalogValidationError('Request body must be a JSON object', {
      body: ['Request body must be a JSON object'],
    });
  }

  const parsed = BrandCreatePayloadSchema.safeParse(raw);
  if (!parsed.success) {
    throw formatZodValidationError(parsed.error, 'brand');
  }

  return parsed.data;
}

export function parseCategoryCreatePayload(raw: unknown): ValidatedCategoryCreatePayload {
  if (!isPlainObject(raw)) {
    throw new ReferenceCatalogValidationError('Request body must be a JSON object', {
      body: ['Request body must be a JSON object'],
    });
  }

  const parsed = CategoryCreatePayloadSchema.safeParse(raw);
  if (!parsed.success) {
    throw formatZodValidationError(parsed.error, 'category');
  }

  return parsed.data;
}

export function isForbiddenAuthResult(auth: {
  authorized: boolean;
  error?: string;
  apiKeyType?: 'public' | 'admin' | null;
}): boolean {
  if (auth.authorized) return false;
  return (
    auth.error === 'Insufficient permissions' ||
    auth.apiKeyType === 'public' ||
    auth.error === 'Read-only API key cannot perform this action'
  );
}

function isUniqueViolationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  return code === '23505';
}

async function findExistingNormalizedRow(
  table: 'brands' | 'categories',
  targetName: string
): Promise<{ id: string; name: string } | null> {
  const supabaseAdmin = getSupabaseAdmin();
  const { data, error } = await supabaseAdmin.from(table).select('id, name');
  if (error) {
    throw error;
  }

  const targetKey = catalogNameKey(targetName);
  const match = (data ?? []).find((row) => catalogNameKey(row.name) === targetKey);
  return match ? { id: match.id, name: match.name } : null;
}

/**
 * Server-only admin creation for canonical motorcycle brands.
 * Call ONLY after verifying `system.manage` permission.
 */
export async function createBrandAsAdmin(
  input: ValidatedBrandCreatePayload
): Promise<BrandRow> {
  const normalizedName = normalizeCatalogName(input.name);
  const existing = await findExistingNormalizedRow('brands', normalizedName);
  if (existing) {
    throw new ReferenceCatalogConflictError(
      'brand',
      `A brand with the name "${existing.name}" already exists`,
      existing
    );
  }

  const supabaseAdmin = getSupabaseAdmin();
  const allowlistedInsert: Database['public']['Tables']['brands']['Insert'] = {
    name: normalizedName,
  };

  const { data, error } = await supabaseAdmin
    .from('brands')
    .insert(allowlistedInsert)
    .select('*')
    .single();

  if (error) {
    if (isUniqueViolationError(error)) {
      let conflicting: { id: string; name: string } | null = null;
      try {
        conflicting = await findExistingNormalizedRow('brands', normalizedName);
      } catch {
        // Best-effort lookup; still return 409 Conflict below
      }
      throw new ReferenceCatalogConflictError(
        'brand',
        `A brand with the name "${conflicting?.name ?? normalizedName}" already exists`,
        conflicting ?? undefined
      );
    }
    throw error;
  }

  return data as BrandRow;
}

/**
 * Server-only admin creation for canonical motorcycle categories.
 * Call ONLY after verifying `system.manage` permission.
 */
export async function createCategoryAsAdmin(
  input: ValidatedCategoryCreatePayload
): Promise<CategoryRow> {
  const normalizedName = normalizeCatalogName(input.name);
  const existing = await findExistingNormalizedRow('categories', normalizedName);
  if (existing) {
    throw new ReferenceCatalogConflictError(
      'category',
      `A category with the name "${existing.name}" already exists`,
      existing
    );
  }

  const supabaseAdmin = getSupabaseAdmin();
  const allowlistedInsert: Database['public']['Tables']['categories']['Insert'] = {
    name: normalizedName,
    ...(input.description !== undefined ? { description: input.description } : {}),
  };

  const { data, error } = await supabaseAdmin
    .from('categories')
    .insert(allowlistedInsert)
    .select('*')
    .single();

  if (error) {
    if (isUniqueViolationError(error)) {
      let conflicting: { id: string; name: string } | null = null;
      try {
        conflicting = await findExistingNormalizedRow('categories', normalizedName);
      } catch {
        // Best-effort lookup; still return 409 Conflict below
      }
      throw new ReferenceCatalogConflictError(
        'category',
        `A category with the name "${conflicting?.name ?? normalizedName}" already exists`,
        conflicting ?? undefined
      );
    }
    throw error;
  }

  return data as CategoryRow;
}
