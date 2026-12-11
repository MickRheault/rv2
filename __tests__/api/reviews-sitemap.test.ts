/**
 * @jest-environment node
 */

jest.mock('react-markdown', () => ({
  __esModule: true,
  default: ({ children }: { children: string }) => children,
}));

jest.mock('rehype-sanitize', () => ({
  __esModule: true,
  default: () => {},
}));

jest.mock('@/services/shop-reviews', () => ({
  shopReviewsService: {
    getPublishedReviewsForSitemap: jest.fn(),
    getPublishedReviewBySlug: jest.fn(),
  },
}));

const notFoundError = new Error('NEXT_NOT_FOUND');
jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw notFoundError;
  }),
}));

import { shopReviewsService } from '@/services/shop-reviews';
import { GET as getReviewsSitemap } from '@/app/reviews/sitemap.xml/route';
import ShopReviewPage from '@/app/reviews/[slug]/page';
import { generateShopReviewArticleSchema } from '@/lib/seo/structured-data';

describe('Dynamic /reviews/sitemap.xml and public /reviews/[slug] 404 transitions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('includes published reviews and removes unpublished reviews from /reviews/sitemap.xml', async () => {
    // Published state
    (shopReviewsService.getPublishedReviewsForSitemap as jest.Mock).mockResolvedValueOnce([
      {
        slug: 'riders-corner-chiang-mai',
        updatedAt: '2026-12-10T15:00:00.000Z',
        publishedAt: '2026-12-10T15:00:00.000Z',
      },
    ]);

    const publishedRes = await getReviewsSitemap();
    expect(publishedRes.status).toBe(200);
    expect(publishedRes.headers.get('content-type')).toContain('application/xml');
    const publishedXml = await publishedRes.text();
    expect(publishedXml).toContain('/reviews/riders-corner-chiang-mai');
    expect(publishedXml).toContain('<lastmod>2026-12-10T15:00:00.000Z</lastmod>');

    // Unpublished state (removed immediately once invalidated)
    (shopReviewsService.getPublishedReviewsForSitemap as jest.Mock).mockResolvedValueOnce([]);
    const unpublishedRes = await getReviewsSitemap();
    expect(unpublishedRes.status).toBe(200);
    const unpublishedXml = await unpublishedRes.text();
    expect(unpublishedXml).not.toContain('riders-corner-chiang-mai');
    expect(unpublishedXml).toContain('<urlset');
  });

  it('returns 404 (notFound) on /reviews/[slug] for unpublished or missing reviews', async () => {
    (shopReviewsService.getPublishedReviewBySlug as jest.Mock).mockResolvedValue(null);

    await expect(
      ShopReviewPage({ params: Promise.resolve({ slug: 'unpublished-draft' }) })
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('generates Article JSON-LD without star ratings and with live shop URL', () => {
    const schema = generateShopReviewArticleSchema({
      slug: 'riders-corner-chiang-mai',
      title: 'Riders Corner Review',
      verdict: 'Well-maintained bikes.',
      authorName: 'Mick',
      publishedAt: '2026-12-10T15:00:00.000Z',
      updatedAt: '2026-12-10T15:00:00.000Z',
      coverImageUrl: 'https://cdn.example.com/cover.webp',
      shop: {
        name: 'Riders Corner',
        url: '/shop/thailand/chiang-mai/riders-corner-renamed',
        city: 'Chiang Mai',
        country: 'Thailand',
      },
    });

    expect(schema['@type']).toBe('Article');
    expect(schema).not.toHaveProperty('reviewRating');
    expect(schema.about?.url).toContain('/shop/thailand/chiang-mai/riders-corner-renamed');
  });
});
