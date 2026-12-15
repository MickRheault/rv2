import Link from 'next/link'
import Image from 'next/image'
import CookiePreferencesButton from '@/components/analytics/CookiePreferencesButton'

export default function Footer() {
  const footerLinks = {
    platform: [
      { name: 'Search Motorcycles', href: '/search' },
      { name: 'Browse Locations', href: '/browse' },
      // Removed deprecated: Compare Rentals, How It Works
    ],
    company: [
      { name: 'About Us', href: '/about' },
      { name: 'Privacy Policy', href: '/privacy' },
      { name: 'Terms of Service', href: '/terms' },
      // Removed deprecated: Careers
    ],
  }

  return (
    <footer className="bg-gray-50 border-t border-gray-200">
      <div className="container-custom py-12">
        {/* Main Footer Content */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
          {/* Brand Section */}
          <div className="md:col-span-1">
            <Link href="/" className="flex items-center space-x-2 mb-4">
              <div className="flex items-center justify-center w-8 h-8">
                <Image
                  src="/gmr-logo.png"
                  alt="Global Moto Rentals Logo"
                  width={32}
                  height={32}
                  className="w-full h-full object-contain"
                />
              </div>
              <span className="font-semibold text-gray-900">Global Moto Rentals</span>
            </Link>
            <p className="text-gray-600 text-sm leading-relaxed mb-4">
              Your global motorcycle rental platform. Find and compare rentals from trusted providers worldwide.
            </p>
            <div className="mb-4">
              <a 
                href="mailto:globalmotorentals@gmail.com" 
                className="text-blue-600 hover:text-blue-800 text-sm font-medium transition-colors"
              >
                globalmotorentals@gmail.com
              </a>
            </div>
            <div className="flex space-x-4">
              <button className="text-gray-400 hover:text-blue-600 transition-colors">
                <span className="sr-only">Facebook</span>
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M20 10C20 4.477 15.523 0 10 0S0 4.477 0 10c0 4.991 3.657 9.128 8.438 9.878v-6.987h-2.54V10h2.54V7.797c0-2.506 1.492-3.89 3.777-3.89 1.094 0 2.238.195 2.238.195v2.46h-1.26c-1.243 0-1.63.771-1.63 1.562V10h2.773l-.443 2.89h-2.33v6.988C16.343 19.128 20 14.991 20 10z" clipRule="evenodd" />
                </svg>
              </button>
              <button className="text-gray-400 hover:text-blue-600 transition-colors">
                <span className="sr-only">Twitter</span>
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M6.29 18.251c7.547 0 11.675-6.253 11.675-11.675 0-.178 0-.355-.012-.53A8.348 8.348 0 0020 3.92a8.19 8.19 0 01-2.357.646 4.118 4.118 0 001.804-2.27 8.224 8.224 0 01-2.605.996 4.107 4.107 0 00-6.993 3.743 11.65 11.65 0 01-8.457-4.287 4.106 4.106 0 001.27 5.477A4.073 4.073 0 01.8 7.713v.052a4.105 4.105 0 003.292 4.022 4.095 4.095 0 01-1.853.07 4.108 4.108 0 003.834 2.85A8.233 8.233 0 010 16.407a11.616 11.616 0 006.29 1.84" />
                </svg>
              </button>
              <button className="text-gray-400 hover:text-blue-600 transition-colors">
                <span className="sr-only">Instagram</span>
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 0C4.477 0 0 4.484 0 10.017c0 4.425 2.865 8.18 6.839 9.504.5-.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0110 4.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.203 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.942.359.31.678.921.678 1.856 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0020 10.017C20 4.484 15.522 0 10 0z" clipRule="evenodd" />
                </svg>
              </button>
            </div>
          </div>

          {/* Platform Links */}
          <div>
            <h3 className="font-semibold text-gray-900 mb-4">Platform</h3>
            <ul className="space-y-3">
              {footerLinks.platform.map((link) => (
                <li key={link.name}>
                  <Link href={link.href} className="text-gray-600 text-sm hover:text-blue-600 transition-colors">
                    {link.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Support Links removed per UI cleanup */}

          {/* Company Links */}
          <div>
            <h3 className="font-semibold text-gray-900 mb-4">Company</h3>
            <ul className="space-y-3">
              {footerLinks.company.map((link) => (
                <li key={link.name}>
                  <Link href={link.href} className="text-gray-600 text-sm hover:text-blue-600 transition-colors">
                    {link.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Bottom Section */}
        <div className="border-t border-gray-200 mt-12 pt-8">
          {/* Data Disclaimer */}
          <div className="mb-6 p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
            <p className="text-yellow-800 text-sm text-center">
              <strong>Disclaimer:</strong> Data on this site is aggregated from public sources and may not be fully accurate. Please verify directly with the companies for the most up-to-date information.
            </p>
          </div>
          
          <div className="flex flex-col md:flex-row items-center justify-between space-y-4 md:space-y-0">
            <p className="text-gray-500 text-sm">
              © 2024 Global Moto Rentals. All rights reserved.
            </p>
            <div className="flex items-center space-x-6">
              <Link href="/privacy" className="text-gray-500 text-sm hover:text-blue-600 transition-colors">
                Privacy
              </Link>
              <Link href="/terms" className="text-gray-500 text-sm hover:text-blue-600 transition-colors">
                Terms
              </Link>
              <Link href="/cookies" className="text-gray-500 text-sm hover:text-blue-600 transition-colors">
                Cookies
              </Link>
              <CookiePreferencesButton />
            </div>
          </div>

          {/* Directory Badges */}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-6">
            <a href="https://twelve.tools" target="_blank" rel="noopener noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="https://twelve.tools/badge0-white.svg"
                alt="Featured on Twelve Tools"
                width={148}
                height={40}
              />
            </a>
            <a
              href="https://yo.directory"
              target="_blank"
              rel="dofollow noopener"
              style={{ display: 'inline-block', textDecoration: 'none' }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="https://assets.yo.directory/badges/yo-directory-featured-dark.svg"
                alt="Featured on Yo.directory"
                width={260}
                height={94}
                style={{
                  display: 'block',
                  width: '260px',
                  maxWidth: '100%',
                  height: 'auto',
                  border: 0,
                  outline: 'none',
                  textDecoration: 'none',
                }}
              />
            </a>
            <a href="https://curlship.com" target="_blank" rel="noopener noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="https://curlship.com/badge.svg"
                alt="Listed on CurlShip"
                width={120}
                height={20}
              />
            </a>
            <a
              href="https://thesaasdir.com/product/global-moto-rentals?ref=badge"
              target="_blank"
              rel="noopener noreferrer"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="https://thesaasdir.com/badge/global-moto-rentals.svg"
                alt="Featured on TheSaaSDir"
                width={160}
                height={44}
              />
            </a>
            <a
              href="https://saaslineup.com/product/global-moto-rentals?ref=badge"
              target="_blank"
              rel="noopener noreferrer"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="https://saaslineup.com/badge/global-moto-rentals.svg"
                alt="Featured on SaaSLineup"
                width={160}
                height={44}
              />
            </a>
            <a
              className="hypestar-badge hypestar-badge--auto"
              data-hypestar-theme="auto"
              href="https://hypestar.org/?utm_source=supporter_badge&utm_medium=referral&utm_campaign=hype_star_badge"
              target="_blank"
              rel="noopener noreferrer"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="hypestar-badge__image"
                src="https://hypestar.org/badges/support-hype-star-auto-v2.svg"
                alt="Verified"
                width={140}
                height={24}
              />
            </a>
            <a
              href="https://neeed.directory/products/global-moto-rentals?utm_source=global-moto-rentals"
              target="_blank"
              rel="noopener noreferrer"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="https://neeed.directory/badges/neeed-badge-light.svg"
                alt="Featured on neeed.directory"
                width={152}
                height={48}
              />
            </a>
          </div>
        </div>
      </div>
    </footer>
  )
} 