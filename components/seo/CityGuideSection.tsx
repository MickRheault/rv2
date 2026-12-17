import type { CityGuideContent } from '@/lib/seo/city-content';

interface CityGuideSectionProps {
  guide: CityGuideContent;
}

export default function CityGuideSection({ guide }: CityGuideSectionProps) {
  return (
    <section
      aria-labelledby="city-guide-heading"
      className="mt-12 bg-white rounded-2xl border border-gray-200 shadow-sm p-6 md:p-8"
    >
      <h2 id="city-guide-heading" className="text-xl md:text-2xl font-bold text-gray-900 mb-4">
        {guide.heading}
      </h2>

      <p className="text-gray-700 leading-relaxed mb-6">{guide.intro}</p>

      <div className="space-y-6">
        {guide.sections.map((section) => (
          <div key={section.heading} className="space-y-3">
            <h3 className="text-lg font-semibold text-gray-900">{section.heading}</h3>
            {section.paragraphs.map((paragraph, index) => (
              <p key={index} className="text-gray-700 leading-relaxed">
                {paragraph}
              </p>
            ))}
          </div>
        ))}
      </div>

      {guide.faqs.length > 0 && (
        <div className="mt-8 pt-8 border-t border-gray-200">
          <h3 className="text-lg md:text-xl font-bold text-gray-900 mb-4">
            Frequently Asked Questions
          </h3>
          <dl className="space-y-5">
            {guide.faqs.map((faq) => (
              <div key={faq.question} className="rounded-xl bg-gray-50 border border-gray-100 p-4">
                <dt className="font-semibold text-gray-900 mb-1.5">{faq.question}</dt>
                <dd className="text-gray-700 leading-relaxed text-sm md:text-base">{faq.answer}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}
