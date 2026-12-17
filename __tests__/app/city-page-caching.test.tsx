import CityPage, { dynamic, dynamicParams, revalidate } from '@/app/[country]/[city]/page';
import { locationService } from '@/services/locations';
import { motorcycleService } from '@/services/motorcycles';
import { shopService } from '@/services/shops';
import { supabase } from '@/lib/supabase/client';

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    const err = new Error('NEXT_NOT_FOUND') as Error & { digest?: string };
    err.digest = 'NEXT_HTTP_ERROR_FALLBACK;404';
    throw err;
  }),
}));

jest.mock('@/components/location/LocationHeroBanner', () => {
  return function MockLocationHeroBanner() {
    return <div data-testid="hero" />;
  };
});
jest.mock('@/components/motorcycle/MotorcycleTable', () => {
  return function MockMotorcycleTable() {
    return <div data-testid="table" />;
  };
});
jest.mock('@/app/[country]/[city]/CityShopsGrid', () => {
  return function MockCityShopsGrid() {
    return <div data-testid="shops-grid" />;
  };
});

describe('City page ISR caching, parallel fetches & narrow selects (#277 PR C)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('opts /[country]/[city] into on-demand ISR with 24h revalidation', () => {
    expect(dynamic).toBe('force-static');
    expect(dynamicParams).toBe(true);
    expect(revalidate).toBe(86400);
  });

  it('fetches city shops and city motorcycles in parallel', async () => {
    jest.spyOn(locationService, 'getCountryByName').mockResolvedValue({
      code: 'TH',
      name: 'Thailand',
    } as any);
    jest.spyOn(locationService, 'getCityByName').mockResolvedValue({
      id: 'city-bangkok',
      name: 'Bangkok',
      province_id: 'prov-bkk',
    } as any);

    let resolveShops!: (value: any) => void;
    let resolveMotorcycles!: (value: any) => void;
    const shopsPromise = new Promise((resolve) => {
      resolveShops = resolve;
    });
    const motorcyclesPromise = new Promise((resolve) => {
      resolveMotorcycles = resolve;
    });

    const shopsSpy = jest
      .spyOn(shopService, 'getShopsWithCounts')
      .mockReturnValue(shopsPromise as any);
    const motorcyclesSpy = jest
      .spyOn(motorcycleService, 'getMotorcycles')
      .mockReturnValue(motorcyclesPromise as any);

    const renderPromise = CityPage({
      params: Promise.resolve({ country: 'thailand', city: 'bangkok' }),
    });

    // Wait a few microtasks so getCountryByName and getCityByName resolve
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Both independent fetches must have started before either resolves
    expect(shopsSpy).toHaveBeenCalledTimes(1);
    expect(motorcyclesSpy).toHaveBeenCalledTimes(1);

    resolveShops({ shops: [], total: 0 });
    resolveMotorcycles({ motorcycles: [], total: 0 });

    const element = await renderPromise;
    expect(element).toBeTruthy();
  });

  it('re-throws transient fetch errors so ISR does not cache an error page', async () => {
    jest.spyOn(locationService, 'getCountryByName').mockResolvedValue({
      code: 'TH',
      name: 'Thailand',
    } as any);
    jest.spyOn(locationService, 'getCityByName').mockResolvedValue({
      id: 'city-chiang-mai',
      name: 'Chiang Mai',
      province_id: 'prov-cm',
    } as any);
    jest
      .spyOn(shopService, 'getShopsWithCounts')
      .mockRejectedValue(new Error('fetch failed: transient network error'));
    jest.spyOn(motorcycleService, 'getMotorcycles').mockResolvedValue({
      motorcycles: [],
      total: 0,
    } as any);

    await expect(
      CityPage({
        params: Promise.resolve({ country: 'thailand', city: 'chiang-mai' }),
      })
    ).rejects.toThrow('fetch failed: transient network error');
  });

  it('narrows locationService.getCityByName select to exclude countries.content_sections', async () => {
    let capturedSelect = '';
    const builder: any = {
      select: jest.fn((cols: string) => {
        capturedSelect = cols;
        return builder;
      }),
      ilike: jest.fn(() => builder),
      eq: jest.fn(() => builder),
      single: jest.fn().mockResolvedValue({
        data: {
          id: 'city-1',
          name: 'Bangkok',
          province_id: 'prov-1',
          provinces: { id: 'prov-1', name: 'Bangkok', country_code: 'TH', countries: { code: 'TH', name: 'Thailand' } },
        },
        error: null,
      }),
    };

    jest.spyOn(supabase, 'from').mockReturnValue(builder);

    await locationService.getCityByName('bangkok', 'TH');
    expect(capturedSelect).not.toContain('countries!inner (*)');
    expect(capturedSelect).not.toContain('content_sections');
    expect(capturedSelect).toContain('code');
    expect(capturedSelect).toContain('name');
  });
});
