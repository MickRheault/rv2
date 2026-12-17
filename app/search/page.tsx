import { Suspense } from 'react'
import { Metadata } from 'next'
import SearchPageContent from './SearchPageContent'
import { generateMetadata as generateSEOMetadata, PAGE_CONFIGS } from '@/lib/seo/config'
import { searchService } from '@/services/search'
import { motorcycleService } from '@/services/motorcycles'

export const revalidate = 86400

export const metadata: Metadata = generateSEOMetadata(PAGE_CONFIGS.search)

export default async function SearchPage() {
  const [popularResult, filterOptionsResult] = await Promise.allSettled([
    searchService.getPopularSearchLocations(6),
    motorcycleService.getFilterOptions()
  ])

  const initialPopularLocations =
    popularResult.status === 'fulfilled' ? popularResult.value : undefined
  const initialFilterOptions =
    filterOptionsResult.status === 'fulfilled' ? filterOptionsResult.value : undefined

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-6">
          <h1 className="text-3xl font-bold text-gray-900">Find Your Ride</h1>
          <p className="text-gray-600 mt-1">Discover available motorcycles for rent</p>
        </div>

        <Suspense fallback={
          <div className="min-h-[400px] flex items-center justify-center">
            <div className="text-center">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto mb-4"></div>
              <p className="text-gray-600">Loading search...</p>
            </div>
          </div>
        }>
          <SearchPageContent
            initialPopularLocations={initialPopularLocations}
            initialFilterOptions={initialFilterOptions}
            hideHeader={true}
          />
        </Suspense>
      </div>
    </div>
  )
}