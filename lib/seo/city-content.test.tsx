import { render, screen } from '@testing-library/react';
import CityGuideSection from '@/components/seo/CityGuideSection';
import {
  BESPOKE_CITY_KEYS,
  buildLiveMetricsSummary,
  getCityGuideContent,
  type CityGuideContent,
} from './city-content';

function countGuideWords(guide: CityGuideContent): number {
  const parts: string[] = [
    guide.heading,
    guide.intro,
    ...guide.sections.flatMap((section) => [section.heading, ...section.paragraphs]),
    ...guide.faqs.flatMap((faq) => [faq.question, faq.answer]),
  ];
  return parts
    .join(' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

describe('City SEO editorial guides & FAQs (#277)', () => {
  it('ships bespoke reviewed guides for the top 25 destinations including diacritic normalization', () => {
    expect(BESPOKE_CITY_KEYS.length).toBe(25);
    expect(BESPOKE_CITY_KEYS).toEqual(
      expect.arrayContaining([
        'thailand/bangkok',
        'thailand/chiang-mai',
        'thailand/phuket',
        'thailand/koh-samui',
        'spain/barcelona',
        'italy/rome',
        'greece/athens',
        'vietnam/ho-chi-minh-city',
        'vietnam/hanoi',
        'cambodia/siem-reap',
        'colombia/medellin',
      ])
    );

    const medellin = getCityGuideContent({
      cityName: 'Medellín',
      countryName: 'Colombia',
      citySlug: 'medellín',
      countrySlug: 'colombia',
      metrics: { shopCount: 1, motorcycleCount: 8 },
    });
    expect(medellin.isBespoke).toBe(true);
  });

  it('produces 300–550 words and covers cost, licence, deposit, and foreigners for every bespoke city', () => {
    for (const key of BESPOKE_CITY_KEYS) {
      const [countrySlug, citySlug] = key.split('/');
      const guide = getCityGuideContent({
        cityName: citySlug.replace(/-/g, ' '),
        countryName: countrySlug.replace(/-/g, ' '),
        citySlug,
        countrySlug,
        metrics: {
          shopCount: 10,
          motorcycleCount: 45,
          minPrice: 300,
          maxPrice: 1800,
          currency: 'THB',
        },
      });

      expect(guide.isBespoke).toBe(true);
      const words = countGuideWords(guide);
      expect(words).toBeGreaterThanOrEqual(300);
      expect(words).toBeLessThanOrEqual(550);

      expect(guide.faqs).toHaveLength(4);
      const questions = guide.faqs.map((faq) => faq.question.toLowerCase());
      expect(questions[0]).toContain('cost');
      expect(questions[1]).toContain('licence');
      expect(questions[2]).toContain('deposit');
      expect(questions[3]).toContain('foreigners');
    }
  });

  it('falls back to a factual 300+ word template guide for long-tail cities', () => {
    const fallback = getCityGuideContent({
      cityName: 'Nonthaburi',
      countryName: 'Thailand',
      citySlug: 'nonthaburi',
      countrySlug: 'thailand',
      metrics: { shopCount: 1, motorcycleCount: 5, minPrice: 250, maxPrice: 600, currency: 'THB' },
    });

    expect(fallback.isBespoke).toBe(false);
    const words = countGuideWords(fallback);
    expect(words).toBeGreaterThanOrEqual(300);
    expect(words).toBeLessThanOrEqual(550);
    expect(fallback.faqs).toHaveLength(4);
    expect(fallback.intro).toContain('1 motorcycle rental shop and 5 available motorcycles');
    expect(fallback.faqs[0].answer).toContain('THB 250 to THB 600 per day');
  });

  it('guards zero, one, and missing-price grammar in live metric summaries', () => {
    const zero = buildLiveMetricsSummary('Krabi', 'Thailand', {
      shopCount: 0,
      motorcycleCount: 0,
    });
    expect(zero).not.toContain('0 ');
    expect(zero).toContain('Krabi, Thailand');

    const singular = buildLiveMetricsSummary('Pai', 'Thailand', {
      shopCount: 1,
      motorcycleCount: 1,
      minPrice: 200,
      maxPrice: 200,
      currency: 'thb',
    });
    expect(singular).toContain('1 motorcycle rental shop and 1 available motorcycle');
    expect(singular).toContain('starting from THB 200 per day');
    expect(singular).not.toContain('200 to THB 200');

    const shopOnly = buildLiveMetricsSummary('Bangkok', 'Thailand', {
      shopCount: 17,
      motorcycleCount: 0,
    });
    expect(shopOnly).toBe(
      'Global Moto Rentals currently lists 17 motorcycle rental shops in Bangkok, Thailand.'
    );
  });

  it('renders visible guide sections and FAQs in CityGuideSection with valid heading order', () => {
    const guide = getCityGuideContent({
      cityName: 'Bangkok',
      countryName: 'Thailand',
      citySlug: 'bangkok',
      countrySlug: 'thailand',
      metrics: {
        shopCount: 17,
        motorcycleCount: 100,
        minPrice: 250,
        maxPrice: 2500,
        currency: 'THB',
      },
    });

    render(<CityGuideSection guide={guide} />);

    expect(
      screen.getByRole('heading', { level: 2, name: 'Motorcycle Rental Guide for Bangkok, Thailand' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 3, name: 'Frequently Asked Questions' })
    ).toBeInTheDocument();
    for (const faq of guide.faqs) {
      expect(screen.getByText(faq.question)).toBeInTheDocument();
      expect(screen.getByText(faq.answer)).toBeInTheDocument();
    }
  });
});
