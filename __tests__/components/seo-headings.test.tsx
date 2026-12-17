import { render, screen } from '@testing-library/react';
import Footer from '@/components/common/Footer';
import { SITE_CONFIG } from '@/lib/seo/config';
import { metadata as rootLayoutMetadata } from '@/app/layout';
import { metadata as homeMetadata } from '@/app/page';
import { metadata as aboutMetadata } from '@/app/about/page';
import { metadata as browseMetadata } from '@/app/browse/page';
import { metadata as contactMetadata } from '@/app/contact/page';
import { metadata as cookiesMetadata } from '@/app/cookies/page';
import { metadata as favoritesMetadata } from '@/app/favorites/page';
import SearchPage, { metadata as searchMetadata } from '@/app/search/page';

jest.mock('next/font/google', () => ({
  Inter: () => ({ className: 'inter-mock' }),
}));

jest.mock('@vercel/speed-insights/next', () => ({
  SpeedInsights: () => null,
}));

jest.mock('@vercel/analytics/next', () => ({
  Analytics: () => null,
}));

jest.mock('@/app/search/SearchPageContent', () => {
  return function MockSearchPageContent(props: { hideHeader?: boolean }) {
    return (
      <div data-testid="mock-search-page-content" data-hide-header={String(Boolean(props.hideHeader))} />
    );
  };
});

jest.mock('@/services/search', () => ({
  searchService: {
    getPopularSearchLocations: jest.fn().mockResolvedValue([]),
  },
}));

jest.mock('@/services/motorcycles', () => ({
  motorcycleService: {
    getFilterOptions: jest.fn().mockResolvedValue({
      brands: [],
      categories: [],
      models: [],
      priceRange: { min: 0, max: 0 },
      engineCapacityRange: { min: 0, max: 0 },
      features: [],
    }),
  },
}));

describe('PR A SEO canonicals, robots, and heading hierarchy (#277)', () => {
  const baseUrl = SITE_CONFIG.url.replace(/\/+$/, '');

  it('moves homepage canonical out of root layout into app/page.tsx and sets self-canonicals on all six static pages', () => {
    expect(rootLayoutMetadata.alternates?.canonical).toBeUndefined();
    expect(homeMetadata.alternates?.canonical).toBe(baseUrl);

    expect(aboutMetadata.alternates?.canonical).toBe(`${baseUrl}/about`);
    expect(browseMetadata.alternates?.canonical).toBe(`${baseUrl}/browse`);
    expect(contactMetadata.alternates?.canonical).toBe(`${baseUrl}/contact`);
    expect(cookiesMetadata.alternates?.canonical).toBe(`${baseUrl}/cookies`);
    expect(favoritesMetadata.alternates?.canonical).toBe(`${baseUrl}/favorites`);
    expect(searchMetadata.alternates?.canonical).toBe(`${baseUrl}/search`);
  });

  it('sets noindex, follow on /favorites and /search while keeping /about, /browse, /contact, /cookies indexable', () => {
    const asRobots = (meta: { robots?: unknown }) =>
      meta.robots as { index: boolean; follow: boolean };

    expect(asRobots(favoritesMetadata)).toMatchObject({ index: false, follow: true });
    expect(asRobots(searchMetadata)).toMatchObject({ index: false, follow: true });

    expect(asRobots(aboutMetadata)).toMatchObject({ index: true, follow: true });
    expect(asRobots(browseMetadata)).toMatchObject({ index: true, follow: true });
    expect(asRobots(contactMetadata)).toMatchObject({ index: true, follow: true });
    expect(asRobots(cookiesMetadata)).toMatchObject({ index: true, follow: true });
  });

  it('renders a visible H1 on /search outside Suspense without duplicating it in SearchPageContent', async () => {
    const element = await SearchPage();
    render(element);

    const h1 = screen.getByRole('heading', { level: 1, name: 'Find Your Ride' });
    expect(h1).toBeInTheDocument();
    expect(screen.getByTestId('mock-search-page-content')).toHaveAttribute(
      'data-hide-header',
      'true'
    );
  });

  it('renders Footer section headings as h2 so pages with only h1 never skip heading levels', () => {
    render(<Footer />);
    expect(screen.getByRole('heading', { level: 2, name: 'Platform' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Company' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument();
  });
});
