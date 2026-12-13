'use client'

import { openCookiePreferences } from '@/lib/analytics/consent'

export default function CookiePreferencesButton() {
  return (
    <button
      type="button"
      onClick={openCookiePreferences}
      className="text-gray-500 text-sm hover:text-blue-600 transition-colors"
    >
      Cookie Preferences
    </button>
  )
}
