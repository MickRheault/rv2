import {
  getAuthenticatedAdminUserId,
  isAuthorizedAdmin,
} from '@/lib/auth/admin-auth';

/**
 * Dedicated authorization seam for Tour & Tour Lead admin endpoints.
 * Delegates to isAuthorizedAdmin; a narrower tour editor role can be added here later.
 */
export async function isAuthorizedTourEditor(req?: Request): Promise<boolean> {
  return isAuthorizedAdmin(req);
}

/**
 * Returns the authenticated tour editor's user ID, or null when unavailable.
 */
export async function getTourEditorUserId(): Promise<string | null> {
  return getAuthenticatedAdminUserId();
}
