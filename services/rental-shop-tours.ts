/**
 * @deprecated Legacy flat `rental_shop_tours` service retained read-only during the 14-day soak
 * after migrating to `public.tours` + `public.tour_prices`. All write mutations are disabled and
 * throw an error; use `services/tours.ts` (`tourService`) instead.
 */
import { Database } from '@/lib/supabase/database.types'
import { supabase } from '@/lib/supabase/client'

const READ_ONLY_SOAK_ERROR =
  'Legacy rental_shop_tours writes are disabled during the read-only soak; use tourService in services/tours.ts instead.'

export type RentalShopTour = Database['public']['Tables']['rental_shop_tours']['Row']
export type RentalShopTourInsert = Database['public']['Tables']['rental_shop_tours']['Insert']
export type RentalShopTourUpdate = Database['public']['Tables']['rental_shop_tours']['Update']

export interface TourSuggestion {
  name: string
  duration_text: string
  distance_km?: number
  price_text?: string
  description: string
}

// Common tour suggestions for rental shops
export const tourSuggestions: TourSuggestion[] = [
  {
    name: 'City Highlights Tour',
    duration_text: '3-4 hours',
    distance_km: 25,
    price_text: 'Starting from $50',
    description: 'Essential city sights and landmarks'
  },
  {
    name: 'Scenic Countryside Ride',
    duration_text: 'Full day (8 hours)',
    distance_km: 120,
    price_text: 'Starting from $120',
    description: 'Beautiful rural roads and nature'
  },
  {
    name: 'Historical Tour',
    duration_text: '4-5 hours',
    distance_km: 35,
    price_text: 'Starting from $75',
    description: 'Museums, monuments, and historical sites'
  },
  {
    name: 'Coastal Adventure',
    duration_text: '6 hours',
    distance_km: 80,
    price_text: 'Starting from $100',
    description: 'Seaside roads and coastal attractions'
  },
  {
    name: 'Mountain Explorer',
    duration_text: 'Full day (8+ hours)',
    distance_km: 150,
    price_text: 'Starting from $150',
    description: 'Mountain roads and scenic viewpoints'
  },
  {
    name: 'Food & Culture Tour',
    duration_text: '4-5 hours',
    distance_km: 30,
    price_text: 'Starting from $85',
    description: 'Local cuisine and cultural experiences'
  }
]

export const rentalShopTourService = {
  // Get all tours for a specific shop
  async getToursForShop(shopId: string): Promise<RentalShopTour[]> {
    const { data, error } = await (supabase.from('rental_shop_tours') as any)
      .select('*')
      .eq('shop_id', shopId)
      .order('created_at', { ascending: true })

    if (error) {
      console.error('Error fetching tours for shop:', error)
      throw error
    }

    return data || []
  },

  // Disabled during read-only soak
  async addTour(_tour: RentalShopTourInsert): Promise<RentalShopTour> {
    throw new Error(READ_ONLY_SOAK_ERROR)
  },

  // Disabled during read-only soak
  async updateTour(_tourId: string, _updates: RentalShopTourUpdate): Promise<RentalShopTour> {
    throw new Error(READ_ONLY_SOAK_ERROR)
  },

  // Disabled during read-only soak
  async removeTour(_tourId: string): Promise<void> {
    throw new Error(READ_ONLY_SOAK_ERROR)
  },

  // Disabled during read-only soak
  async updateAllToursForShop(
    _shopId: string,
    _tours: Omit<RentalShopTourInsert, 'shop_id'>[]
  ): Promise<RentalShopTour[]> {
    throw new Error(READ_ONLY_SOAK_ERROR)
  },

  // Get tour suggestions
  getTourSuggestions(): TourSuggestion[] {
    return tourSuggestions
  },

  // Disabled during read-only soak
  async applySuggestedTours(
    _shopId: string,
    _suggestions: TourSuggestion[],
    _currency: string = 'USD'
  ): Promise<RentalShopTour[]> {
    throw new Error(READ_ONLY_SOAK_ERROR)
  },

  // Validate tour data
  validateTour(tour: Partial<RentalShopTourInsert>): string[] {
    const errors: string[] = []

    if (!tour.name || !tour.name.trim()) {
      errors.push('Tour name is required')
    }

    if (tour.distance_km !== undefined && tour.distance_km !== null && tour.distance_km < 0) {
      errors.push('Distance must be a positive number')
    }

    return errors
  },

  // Format tour for display
  formatTourDisplay(tour: RentalShopTour): string {
    const parts = [tour.name]

    if (tour.duration_text) {
      parts.push(`Duration: ${tour.duration_text}`)
    }

    if (tour.distance_km) {
      parts.push(`Distance: ${tour.distance_km} km`)
    }

    if (tour.price_text) {
      parts.push(`Price: ${tour.price_text}`)
    }

    return parts.join(' • ')
  }
} 