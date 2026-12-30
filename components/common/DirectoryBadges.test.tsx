import { render, screen } from '@testing-library/react'
import DirectoryBadges from './DirectoryBadges'

const EXPECTED_HREFS = [
  'https://twelve.tools',
  'https://yo.directory',
  'https://curlship.com',
  'https://thesaasdir.com/product/global-moto-rentals?ref=badge',
  'https://saaslineup.com/product/global-moto-rentals?ref=badge',
  'https://hypestar.org/?utm_source=supporter_badge&utm_medium=referral&utm_campaign=hype_star_badge',
  'https://neeed.directory/products/global-moto-rentals?utm_source=global-moto-rentals',
]

describe('DirectoryBadges', () => {
  it('renders all 7 directory links and preserves yo.directory rel attribute', () => {
    const { container } = render(<DirectoryBadges />)

    const primaryGroup = container.querySelector('.badge-marquee-group:not(.badge-marquee-dup)')
    expect(primaryGroup).not.toBeNull()

    const primaryAnchors = Array.from(primaryGroup!.querySelectorAll('a'))
    expect(primaryAnchors).toHaveLength(EXPECTED_HREFS.length)

    const renderedHrefs = primaryAnchors.map((a) => a.getAttribute('href'))
    expect(renderedHrefs).toEqual(EXPECTED_HREFS)

    const yoAnchor = primaryAnchors.find((a) => a.getAttribute('href') === 'https://yo.directory')
    expect(yoAnchor).toBeDefined()
    expect(yoAnchor).toHaveAttribute('rel', 'dofollow noopener')

    const hypestarAnchor = primaryAnchors.find(
      (a) =>
        a.getAttribute('href') ===
        'https://hypestar.org/?utm_source=supporter_badge&utm_medium=referral&utm_campaign=hype_star_badge'
    )
    expect(hypestarAnchor).toHaveClass('hypestar-badge', 'hypestar-badge--auto')
    expect(hypestarAnchor).toHaveAttribute('data-hypestar-theme', 'auto')
  })

  it('marks the duplicate group aria-hidden and removes its links from tab order', () => {
    const { container } = render(<DirectoryBadges />)

    const duplicateGroup = container.querySelector('.badge-marquee-dup')
    expect(duplicateGroup).not.toBeNull()
    expect(duplicateGroup).toHaveAttribute('aria-hidden', 'true')

    const duplicateAnchors = Array.from(duplicateGroup!.querySelectorAll('a'))
    expect(duplicateAnchors).toHaveLength(EXPECTED_HREFS.length)
    duplicateAnchors.forEach((anchor) => {
      expect(anchor).toHaveAttribute('tabindex', '-1')
    })
  })

  it('renders an accessible marquee region and track', () => {
    const { container } = render(<DirectoryBadges />)

    const region = screen.getByRole('region', { name: 'Featured on' })
    expect(region).toBeInTheDocument()
    expect(region).toHaveClass('badge-marquee')

    const track = container.querySelector('.badge-marquee-track')
    expect(track).not.toBeNull()
  })
})
