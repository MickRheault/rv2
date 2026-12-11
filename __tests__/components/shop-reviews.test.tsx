import React from 'react';
import { render, screen } from '@testing-library/react';
import ShopReviewArticle from '@/components/reviews/ShopReviewArticle';
import ShopReviewTeaser from '@/components/reviews/ShopReviewTeaser';
import type { PublicShopReviewTeaser } from '@/services/shop-reviews';

jest.mock('react-markdown', () => ({
  __esModule: true,
  default: ({ children }: { children: string }) => <div data-testid="markdown">{children}</div>,
}));

jest.mock('rehype-sanitize', () => ({
  __esModule: true,
  default: () => {},
}));

describe('ShopReviewArticle', () => {
  it('renders rental badge, byline, disclosure, dated pricing notice, and live shop link after slug rename', () => {
    render(
      <ShopReviewArticle
        review={{
          slug: 'riders-corner-chiang-mai',
          status: 'published',
          title: 'Riders Corner Chiang Mai Review',
          verdict: 'Clean CB500X fleet and transparent deposit refund.',
          bodyMarkdown: '## Pickup\nFast handover.',
          reviewType: 'rented',
          authorName: 'Mick',
          authorTitle: 'Founder',
          visitDate: '2026-11-15',
          disclosureType: 'discounted',
          disclosureNote: 'We received a 10% media discount on a 3-day rental.',
          photos: [],
          publishedAt: '2026-12-10T10:00:00Z',
          shop: {
            id: 'shop-1',
            name: 'Riders Corner',
            slug: 'riders-corner-new-slug',
            city: 'Chiang Mai',
            country: 'Thailand',
            url: '/shop/thailand/chiang-mai/riders-corner-new-slug',
          },
        }}
      />
    );

    expect(screen.getByText('Rented & ridden by GMR')).toBeInTheDocument();
    expect(screen.getByText('Riders Corner Chiang Mai Review')).toBeInTheDocument();
    expect(screen.getByText(/Clean CB500X fleet/)).toBeInTheDocument();
    expect(screen.getByText('Mick')).toBeInTheDocument();
    expect(screen.getByText('Visited November 15, 2026')).toBeInTheDocument();
    expect(screen.getByText(/10% media discount/)).toBeInTheDocument();
    expect(screen.getByText(/dated observations, not current quotes/i)).toBeInTheDocument();

    const shopLinks = screen.getAllByRole('link', { name: /Riders Corner|View shop/i });
    expect(shopLinks.length).toBeGreaterThan(0);
    shopLinks.forEach((link) => {
      expect(link).toHaveAttribute('href', '/shop/thailand/chiang-mai/riders-corner-new-slug');
    });
  });

  it('distinguishes visit-only and guided-tour reviews and omits optional sections when unset', () => {
    const { rerender } = render(
      <ShopReviewArticle
        review={{
          slug: 'visit-only-shop',
          status: 'published',
          title: 'Quick Shop Visit',
          bodyMarkdown: 'Visited the garage in person.',
          reviewType: 'visited',
          shop: null,
        }}
      />
    );

    expect(screen.getByText('Visited by GMR — no rental')).toBeInTheDocument();
    expect(screen.queryByLabelText('Editorial disclosure')).not.toBeInTheDocument();

    rerender(
      <ShopReviewArticle
        review={{
          slug: 'tour-review',
          status: 'published',
          title: '3-Day Mae Hong Son Guided Tour',
          bodyMarkdown: 'Great guide and support van.',
          reviewType: 'guided_tour',
          shop: null,
        }}
      />
    );

    expect(screen.getByText('Guided tour with GMR')).toBeInTheDocument();
  });
});

describe('ShopReviewTeaser', () => {
  it('renders nothing when a shop has no published reviews', () => {
    const { container } = render(<ShopReviewTeaser reviews={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders multiple published reviews with badges, verdicts, disclosures, and links', () => {
    const reviews: PublicShopReviewTeaser[] = [
      {
        id: 'rev-1',
        slug: 'riders-corner-rental',
        title: 'Self-Guided Rental Review',
        verdict: 'Well-kept ADV bikes.',
        reviewType: 'rented',
        authorName: 'Mick',
        visitDate: '2026-11-10',
        disclosureType: 'independent',
        disclosureNote: null,
        publishedAt: '2026-12-01T00:00:00Z',
        coverPhoto: null,
      },
      {
        id: 'rev-2',
        slug: 'riders-corner-guided-tour',
        title: 'Mae Hong Son Guided Tour Review',
        verdict: 'Relaxed pace and strong local guide.',
        reviewType: 'guided_tour',
        authorName: 'Mick',
        visitDate: '2026-12-01',
        disclosureType: 'shop_arranged',
        disclosureNote: 'Shop hosted the 2-day tour.',
        publishedAt: '2026-12-05T00:00:00Z',
        coverPhoto: null,
      },
    ];

    render(<ShopReviewTeaser reviews={reviews} />);

    expect(screen.getByText('GMR Editorial Reviews (2)')).toBeInTheDocument();
    expect(screen.getByText('Rented & ridden by GMR')).toBeInTheDocument();
    expect(screen.getByText('Guided tour with GMR')).toBeInTheDocument();
    expect(screen.getByText('Self-funded')).toBeInTheDocument();
    expect(screen.getByText('Shop-arranged')).toBeInTheDocument();
    expect(screen.getByText(/Shop hosted the 2-day tour/)).toBeInTheDocument();

    const readLinks = screen.getAllByRole('link', { name: /Read review/i });
    expect(readLinks).toHaveLength(2);
    expect(readLinks[0]).toHaveAttribute('href', '/reviews/riders-corner-rental');
    expect(readLinks[1]).toHaveAttribute('href', '/reviews/riders-corner-guided-tour');
  });
});
