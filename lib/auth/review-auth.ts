import {
  getAuthenticatedAdminUserId,
  isAuthorizedAdmin,
} from '@/lib/auth/admin-auth';

/**
 * Dedicated authorization seam for GMR Shop Reviews editors.
 * MVP reuses the existing admin role; a narrower editor role can be added here later.
 */
export async function isAuthorizedReviewEditor(req?: Request): Promise<boolean> {
  return isAuthorizedAdmin(req);
}

/**
 * Returns the authenticated review editor's user ID, or null when unavailable.
 */
export async function getReviewEditorUserId(): Promise<string | null> {
  return getAuthenticatedAdminUserId();
}
