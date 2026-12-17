import CountryPage, {
  dynamic as countryDynamic,
  dynamicParams as countryDynamicParams,
  revalidate as countryRevalidate,
} from '@/app/[country]/page';
import ShopPage, {
  dynamic as shopDynamic,
  dynamicParams as shopDynamicParams,
  revalidate as shopRevalidate,
} from '@/app/shop/[country]/[city]/[slug]/page';
import MotorcycleCatchAllPage, {
  dynamic as motorcycleDynamic,
  dynamicParams as motorcycleDynamicParams,
  revalidate as motorcycleRevalidate,
} from '@/app/motorcycle/[...slug]/page';
import { locationService } from '@/services/locations';
import { motorcycleService } from '@/services/motorcycles';
import { PremiumUtilsService } from '@/services/premium-listings';
import { shopReviewsService } from '@/services/shop-reviews';
import { shopService } from '@/services/shops';

const mockNotFound = jest.fn(() => {
  const err = new Error('NEXT_NOT_FOUND') as Error & { digest?: string };
  err.digest = 'NEXT_HTTP_ERROR_FALLBACK;404';
  throw err;
});

const mockPermanentRedirect = jest.fn((target: string) => {
  const err = new Error(`NEXT_REDIRECT:${target}`) as Error & { digest?: string };
  err.digest = `NEXT_REDIRECT;replace;${target};308`;
  throw err;
});

jest.mock('next/cache', () => ({
  revalidatePath: jest.fn(),
  revalidateTag: jest.fn(),
}));

jest.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
  permanentRedirect: (target: string) => mockPermanentRedirect(target),
}));

jest.mock('@/components/location/LocationHeroBanner', () => {
  return function MockLocationHeroBanner() {
    return <div data-testid="hero" />;
  };
});

jest.mock('@/components/content/CountryContentWrapper', () => {
  return function MockCountryContentWrapper({ children }: { children: React.ReactNode }) {
    return <div data-testid="country-content">{children}</div>;
  };
});

jest.mock('@/app/[country]/CountryShopsGrid', () => {
  return function MockCountryShopsGrid() {
    return <div data-testid="country-shops-grid" />;
  };
});

jest.mock('@/components/shop/ShopDetails', () => {
  return function MockShopDetails() {
    return <div data-testid="shop-details" />;
  };
});

jest.mock('@/components/motorcycle/MotorcycleDetails', () => {
  return function MockMotorcycleDetails() {
    return <div data-testid="motorcycle-details" />;
  };
});

jest.mock('@/components/motorcycle/MotorcycleCard', () => {
  return function MockMotorcycleCard() {
    return <div data-testid="motorcycle-card" />;
  };
});

jest.mock('@/components/motorcycle/MotorcycleCityList', () => {
  return function MockMotorcycleCityList() {
    return <div data-testid="motorcycle-city-list" />;
  };
});

describe('Country, shop, and motorcycle ISR caching & parallelism (#281)', () => {
  beforeEach(() => {
    mockNotFound.mockClear();
    mockPermanentRedirect.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('Route segment ISR configuration', () => {
    it('opts /[country], /shop/[country]/[city]/[slug], and /motorcycle/[...slug] into 24h on-demand ISR', () => {
      expect(countryDynamic).toBe('force-static');
      expect(countryDynamicParams).toBe(true);
      expect(countryRevalidate).toBe(86400);

      expect(shopDynamic).toBe('force-static');
      expect(shopDynamicParams).toBe(true);
      expect(shopRevalidate).toBe(86400);

      expect(motorcycleDynamic).toBe('force-static');
      expect(motorcycleDynamicParams).toBe(true);
      expect(motorcycleRevalidate).toBe(86400);
    });
  });

  describe('/[country] page', () => {
    it('fetches country shops and cities in parallel', async () => {
      jest.spyOn(locationService, 'getCountryByName').mockResolvedValue({
        code: 'TH',
        name: 'Thailand',
        content_sections: [],
      } as any);

      let resolveShops!: (value: any) => void;
      let resolveCities!: (value: any) => void;
      const shopsSpy = jest.spyOn(shopService, 'getShopsWithCounts').mockReturnValue(
        new Promise((resolve) => {
          resolveShops = resolve;
        }) as any
      );
      const citiesSpy = jest.spyOn(locationService, 'getCitiesByCountry').mockReturnValue(
        new Promise((resolve) => {
          resolveCities = resolve;
        }) as any
      );

      const renderPromise = CountryPage({ params: Promise.resolve({ country: 'thailand' }) });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(shopsSpy).toHaveBeenCalledTimes(1);
      expect(citiesSpy).toHaveBeenCalledTimes(1);

      resolveShops({ shops: [], total: 0 });
      resolveCities([]);

      const element = await renderPromise;
      expect(element).toBeTruthy();
    });

    it('returns 404 for unknown countries and re-throws transient errors', async () => {
      jest.spyOn(locationService, 'getCountryByName').mockResolvedValueOnce(null);

      await expect(
        CountryPage({ params: Promise.resolve({ country: 'atlantis' }) })
      ).rejects.toThrow('NEXT_NOT_FOUND');
      expect(mockNotFound).toHaveBeenCalledTimes(1);

      jest.spyOn(locationService, 'getCountryByName').mockResolvedValueOnce({
        code: 'TH',
        name: 'Thailand',
      } as any);
      jest
        .spyOn(shopService, 'getShopsWithCounts')
        .mockRejectedValueOnce(new Error('fetch failed: transient country outage'));
      jest.spyOn(locationService, 'getCitiesByCountry').mockResolvedValueOnce([]);

      await expect(
        CountryPage({ params: Promise.resolve({ country: 'thailand' }) })
      ).rejects.toThrow('fetch failed: transient country outage');
    });
  });

  describe('/shop/[country]/[city]/[slug] page', () => {
    const sampleShop = {
      id: 'shop-103',
      slug: '103-bikes',
      provider_name: '103 Bikes Bangkok',
      full_address: '103 Sukhumvit',
      cities: {
        name: 'Bangkok',
        provinces: {
          name: 'Bangkok',
          countries: { name: 'Thailand', code: 'TH' },
        },
      },
      rental_shop_inclusions: [],
      rental_shop_tours: [],
      rental_shop_service_locations: [],
      rental_shop_conditions: [],
      motorcycle_rentals: [],
    };

    it('fetches premium metadata and editorial reviews in parallel', async () => {
      jest.spyOn(shopService, 'getShopByLocationAndSlug').mockResolvedValue(sampleShop as any);

      let resolvePremium!: (value: any) => void;
      let resolveReviews!: (value: any) => void;
      const premiumSpy = jest
        .spyOn(PremiumUtilsService, 'getPremiumEntities')
        .mockReturnValue(
          new Promise((resolve) => {
            resolvePremium = resolve;
          }) as any
        );
      const reviewsSpy = jest
        .spyOn(shopReviewsService, 'getPublishedReviewsByShopId')
        .mockReturnValue(
          new Promise((resolve) => {
            resolveReviews = resolve;
          }) as any
        );

      const renderPromise = ShopPage({
        params: Promise.resolve({ country: 'thailand', city: 'bangkok', slug: '103-bikes' }),
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(premiumSpy).toHaveBeenCalledTimes(1);
      expect(reviewsSpy).toHaveBeenCalledTimes(1);

      resolvePremium(new Map());
      resolveReviews([]);

      const element = await renderPromise;
      expect(element).toBeTruthy();
    });

    it('returns 404 on unknown shop slug (PGRST116) and re-throws transient network errors', async () => {
      const notFoundErr = { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' };
      jest.spyOn(shopService, 'getShopByLocationAndSlug').mockRejectedValueOnce(notFoundErr);
      jest.spyOn(shopService, 'getShopBySlug').mockRejectedValueOnce(notFoundErr);

      await expect(
        ShopPage({
          params: Promise.resolve({ country: 'thailand', city: 'bangkok', slug: 'unknown-shop-xyz' }),
        })
      ).rejects.toThrow('NEXT_NOT_FOUND');
      expect(mockNotFound).toHaveBeenCalledTimes(1);

      jest
        .spyOn(shopService, 'getShopByLocationAndSlug')
        .mockRejectedValueOnce(new Error('fetch failed: transient shop outage'));

      await expect(
        ShopPage({
          params: Promise.resolve({ country: 'thailand', city: 'bangkok', slug: '103-bikes' }),
        })
      ).rejects.toThrow('fetch failed: transient shop outage');
    });
  });

  describe('/motorcycle/[...slug] page', () => {
    const sampleBike = {
      id: '1efaecc2-0000-0000-0000-000000000001',
      shop_id: 'shop-103',
      brand_id: 'brand-honda',
      category_id: 'cat-scooter',
      model: 'PCX 160',
      year: 2024,
      availability_status: 'available',
      brands: { name: 'Honda' },
      categories: { name: 'Scooter' },
      rental_offers: [],
      rental_rate_tiers: [],
      rental_shops: {
        cities: {
          name: 'Bangkok',
          provinces: {
            country_code: 'TH',
            countries: { name: 'Thailand' },
          },
        },
      },
    };

    it('parallelises same-model count and related motorcycles on single-slug detail pages', async () => {
      jest.spyOn(motorcycleService, 'getMotorcycleById').mockResolvedValue(sampleBike as any);

      let resolveCount!: (value: number) => void;
      let resolveRelated!: (value: any[]) => void;
      const countSpy = jest.spyOn(motorcycleService, 'getSameModelCountInCountry').mockReturnValue(
        new Promise<number>((resolve) => {
          resolveCount = resolve;
        })
      );
      const relatedSpy = jest.spyOn(motorcycleService, 'getMotorcyclesByShop').mockReturnValue(
        new Promise<any[]>((resolve) => {
          resolveRelated = resolve;
        })
      );

      const renderPromise = MotorcycleCatchAllPage({
        params: Promise.resolve({ slug: [sampleBike.id] }),
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(countSpy).toHaveBeenCalledTimes(1);
      expect(relatedSpy).toHaveBeenCalledTimes(1);

      resolveCount(3);
      resolveRelated([{ id: 'other-bike', model: 'Click 160' }]);

      const element = await renderPromise;
      expect(element).toBeTruthy();
    });

    it('preserves permanentRedirect for merged motorcycles, 404 for unknown/invalid IDs, and re-throws transient errors', async () => {
      jest.spyOn(motorcycleService, 'getMotorcycleById').mockResolvedValueOnce({
        ...sampleBike,
        specifications_details: { merged_into_id: 'target-bike-id' },
      } as any);

      await expect(
        MotorcycleCatchAllPage({ params: Promise.resolve({ slug: [sampleBike.id] }) })
      ).rejects.toThrow('NEXT_REDIRECT:/motorcycle/target-bike-id');

      jest
        .spyOn(motorcycleService, 'getMotorcycleById')
        .mockRejectedValueOnce({ code: '22P02', message: 'invalid input syntax for type uuid' });

      await expect(
        MotorcycleCatchAllPage({ params: Promise.resolve({ slug: ['not-a-valid-uuid'] }) })
      ).rejects.toThrow('NEXT_NOT_FOUND');

      jest
        .spyOn(motorcycleService, 'getMotorcycleById')
        .mockRejectedValueOnce(new Error('fetch failed: transient motorcycle outage'));

      await expect(
        MotorcycleCatchAllPage({ params: Promise.resolve({ slug: [sampleBike.id] }) })
      ).rejects.toThrow('fetch failed: transient motorcycle outage');
    });

    it('parallelises country and brand lookups on 2-segment /motorcycle/[country]/[model] pages', async () => {
      let resolveCountry!: (value: any) => void;
      let resolveBrands!: (value: any[]) => void;

      const countrySpy = jest.spyOn(locationService, 'getCountryByName').mockReturnValue(
        new Promise((resolve) => {
          resolveCountry = resolve;
        }) as any
      );
      const brandsSpy = jest.spyOn(motorcycleService, 'getBrands').mockReturnValue(
        new Promise<any[]>((resolve) => {
          resolveBrands = resolve;
        })
      );
      jest.spyOn(motorcycleService, 'resolveModelNameBySlug').mockResolvedValue('PCX 160');
      jest.spyOn(motorcycleService, 'getSameModelMotorcyclesInCountry').mockResolvedValue([]);

      const renderPromise = MotorcycleCatchAllPage({
        params: Promise.resolve({ slug: ['thailand', 'honda-pcx-160'] }),
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(countrySpy).toHaveBeenCalledTimes(1);
      expect(brandsSpy).toHaveBeenCalledTimes(1);

      resolveCountry({ code: 'TH', name: 'Thailand' });
      resolveBrands([{ id: 'brand-honda', name: 'Honda' }]);

      const element = await renderPromise;
      expect(element).toBeTruthy();
    });
  });
});
