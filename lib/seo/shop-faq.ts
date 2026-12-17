import type { FAQItem } from './city-content';

export interface ShopFAQInput {
  provider_name: string;
  full_address?: string | null;
  phone?: string | null;
  website?: string | null;
  cities?: {
    name?: string | null;
    provinces?: {
      name?: string | null;
      countries?: {
        name?: string | null;
      } | null;
    } | null;
  } | null;
  motorcycle_rentals?: Array<{
    availability_status?: string | null;
    brands?: { name?: string | null } | null;
    categories?: { name?: string | null } | null;
  }> | null;
  rental_shop_inclusions?: Array<{
    inclusion_text?: string | null;
  }> | null;
  rental_shop_conditions?: Array<{
    condition_value?: string | null;
    condition_types?: { name?: string | null } | null;
  }> | null;
}

/**
 * Generates compact, strictly factual FAQs for a rental shop page.
 * The returned FAQItem[] MUST be used both for visible HTML rendering and FAQPage JSON-LD.
 */
export function generateShopFAQs(shop: ShopFAQInput): FAQItem[] {
  const shopName = shop.provider_name?.trim() || 'this rental shop';
  const cityName = shop.cities?.name?.trim() || '';
  const countryName = shop.cities?.provinces?.countries?.name?.trim() || '';
  const locationPhrase = [cityName, countryName].filter(Boolean).join(', ');

  const availableBikes = (shop.motorcycle_rentals || []).filter((bike) => {
    const status = typeof bike.availability_status === 'string'
      ? bike.availability_status.trim().toLowerCase()
      : null;
    return !status || status === 'available';
  });

  const brands = Array.from(
    new Set(
      availableBikes
        .map((bike) => bike.brands?.name?.trim())
        .filter((name): name is string => Boolean(name))
    )
  ).slice(0, 5);

  const categories = Array.from(
    new Set(
      availableBikes
        .map((bike) => bike.categories?.name?.trim())
        .filter((name): name is string => Boolean(name))
    )
  ).slice(0, 4);

  const inclusions = Array.from(
    new Set(
      (shop.rental_shop_inclusions || [])
        .map((item) => item.inclusion_text?.trim())
        .filter((text): text is string => Boolean(text))
    )
  ).slice(0, 6);

  const conditions = (shop.rental_shop_conditions || [])
    .map((cond) => {
      const name = cond.condition_types?.name?.trim();
      const value = cond.condition_value?.trim();
      if (!name || !value) return null;
      return `${name}: ${value}`;
    })
    .filter((entry): entry is string => Boolean(entry))
    .slice(0, 4);

  const bikeWord = availableBikes.length === 1 ? 'motorcycle' : 'motorcycles';
  let fleetAnswer: string;
  if (availableBikes.length > 0) {
    const details: string[] = [];
    if (categories.length > 0) details.push(`categories such as ${categories.join(', ')}`);
    if (brands.length > 0) details.push(`brands including ${brands.join(', ')}`);
    const detailClause = details.length > 0 ? `, covering ${details.join(' and ')}` : '';
    fleetAnswer = `${shopName} currently has ${availableBikes.length} published ${bikeWord} listed on Global Moto Rentals${detailClause}. Check the fleet table above for current models and published rates.`;
  } else {
    fleetAnswer = `Fleet listings for ${shopName} are updated periodically on Global Moto Rentals. Contact ${shopName} directly to confirm currently available motorcycle models and daily rates.`;
  }

  const inclusionsAnswer =
    inclusions.length > 0
      ? `Listed rental inclusions at ${shopName} include: ${inclusions.join(', ')}. Confirm model-specific accessories directly with the shop before pickup.`
      : `Standard inclusions such as helmets or luggage accessories vary by model. Confirm what is included with your rental directly with ${shopName} before pickup.`;

  const conditionsAnswer =
    conditions.length > 0
      ? `Published rental conditions for ${shopName} include ${conditions.join('; ')}. Verify any bike-specific deposit, licence, or mileage terms directly with the shop.`
      : `Licence, security deposit, and mileage terms vary by motorcycle class. Confirm current rental conditions and document requirements directly with ${shopName} prior to pickup.`;

  const addressText = shop.full_address?.trim();
  const contactChannels: string[] = [];
  if (shop.phone?.trim()) contactChannels.push('phone');
  if (shop.website?.trim()) contactChannels.push('their website or messaging links');
  const contactClause =
    contactChannels.length > 0
      ? ` You can reach them via ${contactChannels.join(' or ')} listed on this page.`
      : ' Use the contact details listed on this page to check availability directly.';

  const locationAnswer = addressText
    ? `${shopName} is located at ${addressText}${locationPhrase && !addressText.includes(cityName) ? ` (${locationPhrase})` : ''}.${contactClause}`
    : locationPhrase
      ? `${shopName} operates in ${locationPhrase}.${contactClause}`
      : `See the Location and Contact Information sections on this page to reach ${shopName} directly.`;

  return [
    {
      question: `What motorcycles are available to rent at ${shopName}?`,
      answer: fleetAnswer,
    },
    {
      question: `What is included with a rental from ${shopName}?`,
      answer: inclusionsAnswer,
    },
    {
      question: `What are the rental requirements and conditions at ${shopName}?`,
      answer: conditionsAnswer,
    },
    {
      question: `Where is ${shopName} located and how do I contact them?`,
      answer: locationAnswer,
    },
  ];
}
