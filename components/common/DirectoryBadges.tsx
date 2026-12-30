interface DirectoryBadge {
  href: string
  rel: string
  anchorClassName?: string
  dataHypestarTheme?: string
  src: string
  alt: string
  width: number
  height: number
  imgClassName?: string
}

const DIRECTORY_BADGES: readonly DirectoryBadge[] = [
  {
    href: 'https://twelve.tools',
    rel: 'noopener noreferrer',
    src: 'https://twelve.tools/badge0-white.svg',
    alt: 'Featured on Twelve Tools',
    width: 148,
    height: 40,
  },
  {
    href: 'https://yo.directory',
    rel: 'dofollow noopener',
    src: 'https://assets.yo.directory/badges/yo-directory-featured-dark.svg',
    alt: 'Featured on Yo.directory',
    width: 260,
    height: 94,
  },
  {
    href: 'https://curlship.com',
    rel: 'noopener noreferrer',
    src: 'https://curlship.com/badge.svg',
    alt: 'Listed on CurlShip',
    width: 120,
    height: 20,
  },
  {
    href: 'https://thesaasdir.com/product/global-moto-rentals?ref=badge',
    rel: 'noopener noreferrer',
    src: 'https://thesaasdir.com/badge/global-moto-rentals.svg',
    alt: 'Featured on TheSaaSDir',
    width: 160,
    height: 44,
  },
  {
    href: 'https://saaslineup.com/product/global-moto-rentals?ref=badge',
    rel: 'noopener noreferrer',
    src: 'https://saaslineup.com/badge/global-moto-rentals.svg',
    alt: 'Featured on SaaSLineup',
    width: 160,
    height: 44,
  },
  {
    href: 'https://hypestar.org/?utm_source=supporter_badge&utm_medium=referral&utm_campaign=hype_star_badge',
    rel: 'noopener noreferrer',
    anchorClassName: 'hypestar-badge hypestar-badge--auto',
    dataHypestarTheme: 'auto',
    src: 'https://hypestar.org/badges/support-hype-star-auto-v2.svg',
    alt: 'Verified',
    width: 140,
    height: 24,
    imgClassName: 'hypestar-badge__image',
  },
  {
    href: 'https://neeed.directory/products/global-moto-rentals?utm_source=global-moto-rentals',
    rel: 'noopener noreferrer',
    src: 'https://neeed.directory/badges/neeed-badge-light.svg',
    alt: 'Featured on neeed.directory',
    width: 152,
    height: 48,
  },
]

function renderBadges(isDuplicate: boolean) {
  return DIRECTORY_BADGES.map((badge) => (
    <a
      key={badge.href}
      href={badge.href}
      target="_blank"
      rel={badge.rel}
      className={badge.anchorClassName}
      data-hypestar-theme={badge.dataHypestarTheme}
      tabIndex={isDuplicate ? -1 : undefined}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={badge.src}
        alt={badge.alt}
        width={badge.width}
        height={badge.height}
        className={badge.imgClassName}
      />
    </a>
  ))
}

export default function DirectoryBadges() {
  return (
    <div className="badge-marquee mt-6" role="region" aria-label="Featured on">
      <div className="badge-marquee-track">
        <div className="badge-marquee-group">
          {renderBadges(false)}
        </div>
        <div className="badge-marquee-group badge-marquee-dup" aria-hidden="true">
          {renderBadges(true)}
        </div>
      </div>
    </div>
  )
}
