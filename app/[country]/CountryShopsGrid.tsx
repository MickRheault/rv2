'use client'

import { BuildingStorefrontIcon } from '@heroicons/react/24/outline'
import { ShopWithDetails } from '@/services/shops'
import ShopCard from '@/components/shop/ShopCard'
import ShopCardSkeleton from './ShopCardSkeleton'
import { ErrorState } from '@/components/ui/LoadingStates'

interface CountryShopsGridProps {
  shops: ShopWithDetails[]
  countryDisplayName: string
  isLoading?: boolean
}

export default function CountryShopsGrid({ shops, countryDisplayName, isLoading = false }: CountryShopsGridProps) {
  // Show loading state with skeleton cards
  if (isLoading) {
    return (
      <>
        {/* Loading summary */}
        <div className="mb-6">
          <div className="h-5 bg-gray-200 rounded w-64 animate-pulse"></div>
        </div>
        
        {/* Loading skeleton grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[...Array(6)].map((_, index) => (
            <ShopCardSkeleton key={index} />
          ))}
        </div>
      </>
    )
  }

  return (
    <section className="mt-8">
      <div className="flex items-center gap-2 mb-3">
        <BuildingStorefrontIcon className="w-5 h-5 text-gray-400" />
        <h2 className="text-xl md:text-2xl font-bold text-gray-900">
          Rental Shops in {countryDisplayName} ({shops.length})
        </h2>
      </div>

      {/* Results summary */}
      <div className="mb-6">
        <p className="text-gray-600">
          {shops.length === 0 
            ? `No rental shops found in ${countryDisplayName}`
            : `Found ${shops.length} rental shop${shops.length === 1 ? '' : 's'} in ${countryDisplayName}`
          }
        </p>
      </div>

      {/* Shop cards grid */}
      {shops.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {shops.map((shop) => (
            <ShopCard
              key={shop.id}
              shop={shop}
              premium={shop.premium}
              trackingPlacement="country_grid"
            />
          ))}
        </div>
      )}

      {/* Empty state */}
      {shops.length === 0 && (
        <ErrorState
          type="notFound"
          title={`No rental shops in ${countryDisplayName}`}
          message="We haven't found any motorcycle rental shops in this location yet. Check back later as we continue to expand our coverage."
          onRetry={() => window.location.reload()}
          retryLabel="Refresh"
          className="mt-8"
        />
      )}
    </section>
  )
}
