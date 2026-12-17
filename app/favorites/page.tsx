import type { Metadata } from 'next'
import { generateMetadata as generateSEOMetadata, PAGE_CONFIGS } from '@/lib/seo/config'

export const metadata: Metadata = generateSEOMetadata(PAGE_CONFIGS.favorites)

export default function FavoritesPage() {
  return (
    <div className="container-custom py-12">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-3xl font-bold text-gray-900 mb-8">
          Your Favorites
        </h1>
        <div className="card p-8 text-center">
          <p className="text-gray-600 mb-4">
            Favorites functionality coming soon! Save your preferred motorcycles and rental shops.
          </p>
          <div className="inline-flex items-center px-4 py-2 bg-red-100 text-red-800 rounded-lg">
            🚧 Under Development
          </div>
        </div>
      </div>
    </div>
  )
} 