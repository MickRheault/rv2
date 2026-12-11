import { unstable_cache } from 'next/cache';
import { SITE_CONFIG } from '@/lib/seo/config';
import {
  SHOP_REVIEWS_SITEMAP_TAG,
  SHOP_REVIEWS_TAG,
} from '@/lib/cache/revalidateShopReviews';
import { shopReviewsService } from '@/services/shop-reviews';

export const dynamic = 'force-dynamic';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const getCachedPublishedReviewsForSitemap = unstable_cache(
  async () => shopReviewsService.getPublishedReviewsForSitemap(),
  ['shop-reviews-sitemap-entries'],
  {
    revalidate: 86400,
    tags: [SHOP_REVIEWS_SITEMAP_TAG, SHOP_REVIEWS_TAG],
  }
);

async function loadSitemapEntries() {
  try {
    return await getCachedPublishedReviewsForSitemap();
  } catch (err) {
    // Fallback outside Next.js incremental cache context (e.g., Jest unit tests)
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('incrementalCache') || msg.includes('unstable_cache')) {
      return shopReviewsService.getPublishedReviewsForSitemap();
    }
    throw err;
  }
}

export async function GET() {
  const entries = await loadSitemapEntries();
  const baseUrl = SITE_CONFIG.url.replace(/\/+$/, '');

  const urlNodes = entries
    .map((entry) => {
      const loc = escapeXml(`${baseUrl}/reviews/${entry.slug}`);
      const lastmod = escapeXml(
        new Date(entry.updatedAt || entry.publishedAt || Date.now()).toISOString()
      );
      return `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.8</priority>\n  </url>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlNodes}${urlNodes ? '\n' : ''}</urlset>\n`;

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'no-cache, must-revalidate',
    },
  });
}
