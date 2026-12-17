import type { FAQItem } from '@/lib/seo/city-content';

interface ShopFaqSectionProps {
  shopName: string;
  faqs: FAQItem[];
}

export default function ShopFaqSection({ shopName, faqs }: ShopFaqSectionProps) {
  if (faqs.length === 0) return null;

  return (
    <section
      aria-labelledby="shop-faq-heading"
      className="mt-8 bg-white rounded-2xl border border-gray-200 shadow-sm p-6 md:p-8"
    >
      <h2 id="shop-faq-heading" className="text-xl font-bold text-gray-900 mb-4">
        Frequently Asked Questions about {shopName}
      </h2>
      <dl className="space-y-4">
        {faqs.map((faq) => (
          <div key={faq.question} className="rounded-xl bg-gray-50 border border-gray-100 p-4">
            <dt className="font-semibold text-gray-900 mb-1.5">{faq.question}</dt>
            <dd className="text-gray-700 leading-relaxed text-sm md:text-base">{faq.answer}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
