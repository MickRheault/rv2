import React from 'react';
import { render, screen, within } from '@testing-library/react';
import {
  ChangeProposalDiffViewer,
  DiffViewerItem,
  DiffViewerProposal,
} from '@/components/admin/ChangeProposalDiffViewer';
import MotorcycleTable from '@/components/motorcycle/MotorcycleTable';
import MotorcycleDetails from '@/components/motorcycle/MotorcycleDetails';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}));

function buildWheelieProposal(): DiffViewerProposal {
  return {
    id: 'prop-wheelie-1',
    shop_id: 'shop-wheelie',
    source_url:
      'https://wheelie-saigon.com/scooter-motorcycle-rental-hcmc-daily-weekly-or-monthly/',
    status: 'pending',
    coverage_status: 'complete',
    reconciliation_status: 'unresolved',
    application_status: 'pending',
    version: 1,
    created_at: '2026-12-13T08:00:00Z',
    rental_shops: {
      provider_name: 'Wheelie Saigon',
      slug: 'wheelie-saigon',
      cities: {
        name: 'Ho Chi Minh City',
        provinces: { countries: { name: 'Vietnam' } },
      },
    },
  };
}

describe('Admin diff review and rider-facing shop/bike pages for Price on request (#267)', () => {
  it('shows model, source, Price on request outcome, verification basis, and linked evidence alongside priced adds and unresolved blockers in ChangeProposalDiffViewer', () => {
    const proposal = buildWheelieProposal();
    const items: DiffViewerItem[] = [
      {
        id: 'item-priced-1',
        proposal_id: proposal.id,
        entity_type: 'motorcycle',
        action: 'add',
        entity_id: null,
        brand_name: 'Honda',
        model_name: 'Air Blade 125',
        original_data: null,
        diff_summary: null,
        proposed_data: {
          brand: 'Honda',
          model: 'Air Blade 125',
          engineCapacityCc: 125,
          offers: [
            {
              offerType: 'daily',
              amount: 180000,
              currency: 'VND',
              billingBasis: 'per_day',
              durationUnit: 'day',
              minDuration: 1,
              maxDuration: null,
            },
          ],
        },
        status: 'pending',
      },
      {
        id: 'item-por-quote',
        proposal_id: proposal.id,
        entity_type: 'motorcycle',
        action: 'add',
        entity_id: null,
        brand_name: 'Honda',
        model_name: 'Scoopy 110',
        original_data: null,
        diff_summary: null,
        proposed_data: {
          brand: 'Honda',
          model: 'Scoopy 110',
          engineCapacityCc: 110,
          sourceUrl:
            'https://wheelie-saigon.com/scooter-motorcycle-rental-hcmc-daily-weekly-or-monthly/',
          pricingMode: 'price_on_request',
          priceOnRequest: {
            basis: 'quote_invitation',
            quotePrompt: 'Contact us on WhatsApp for Honda Scoopy 110 quote.',
          },
          offers: [],
          rates: [],
          rental_rate_per_day: null,
        },
        status: 'pending',
      },
      {
        id: 'item-por-check',
        proposal_id: proposal.id,
        entity_type: 'motorcycle',
        action: 'add',
        entity_id: null,
        brand_name: 'Yamaha',
        model_name: 'Janus 125',
        original_data: null,
        diff_summary: null,
        proposed_data: {
          brand: 'Yamaha',
          model: 'Janus 125',
          engineCapacityCc: 125,
          sourceUrl:
            'https://wheelie-saigon.com/scooter-motorcycle-rental-hcmc-daily-weekly-or-monthly/',
          pricingMode: 'price_on_request',
          priceOnRequest: {
            basis: 'complete_pricing_check',
            checkedSources: [
              'https://wheelie-saigon.com/scooter-motorcycle-rental-hcmc-daily-weekly-or-monthly/',
              'https://wheelie-saigon.com/pricing/',
            ],
            checkSummary: 'Checked catalog and full pricing table; no numeric tariff published.',
          },
          offers: [],
          rates: [],
          rental_rate_per_day: null,
        },
        status: 'pending',
      },
    ];

    render(
      <ChangeProposalDiffViewer
        proposal={proposal}
        items={items}
        report={{
          id: 'rep-1',
          schemaVersion: 1,
          reportVersion: 1,
          reportDigest: 'sha256:test',
          scope: {
            branch: 'Ho Chi Minh City',
            catalogType: 'branch',
            services: ['daily_rental', 'monthly_rental'],
            availabilityBasis: 'supplier_catalog_not_live_stock',
          },
          coverage: {
            status: 'complete',
            discoveryComplete: true,
            limitations: [],
            pages: [],
          },
          serverCounts: {
            readyActionableItems: 3,
            accountedDiscoveredModels: 4,
            unresolvedModels: 1,
            unchangedModels: 0,
            excludedModels: 0,
            duplicateModels: 0,
          },
        }}
        entries={[
          {
            id: 'entry-scoopy',
            entryIndex: 0,
            entryKey: 'wheelie-scoopy-110',
            brand: 'Honda',
            model: 'Scoopy 110',
            disposition: 'ready_change',
            linkedProposalItemIds: ['item-por-quote'],
            evidence: [
              {
                sourceUrl:
                  'https://wheelie-saigon.com/scooter-motorcycle-rental-hcmc-daily-weekly-or-monthly/',
                kind: 'quote_invitation',
                snippet: 'Honda Scoopy 110 — WhatsApp for quote.',
              },
            ],
          },
          {
            id: 'entry-lead-unresolved',
            entryIndex: 1,
            entryKey: 'wheelie-lead-125',
            brand: 'Honda',
            model: 'Lead 125',
            disposition: 'unresolved',
            issues: [{ code: 'IDENTITY_UNRESOLVED', detail: 'Ambiguous model title' }],
            nextAction: 'Confirm model with shop',
            evidence: [
              {
                sourceUrl:
                  'https://wheelie-saigon.com/scooter-motorcycle-rental-hcmc-daily-weekly-or-monthly/',
                kind: 'catalog_card',
                snippet: 'Mixed Lead / Vision listing.',
              },
            ],
          },
        ]}
      />
    );

    const scoopyBox = screen.getByTestId('proposal-price-on-request-item-por-quote');
    expect(within(scoopyBox).getByText('Outcome: Price on request')).toBeInTheDocument();
    expect(within(scoopyBox).getByText('Verified quote invitation')).toBeInTheDocument();
    expect(
      within(scoopyBox).getByText(/Contact us on WhatsApp for Honda Scoopy 110 quote/i)
    ).toBeInTheDocument();

    const janusBox = screen.getByTestId('proposal-price-on-request-item-por-check');
    expect(within(janusBox).getByText('Documented complete pricing check')).toBeInTheDocument();
    expect(
      within(janusBox).getByText(/Checked catalog and full pricing table/i)
    ).toBeInTheDocument();
    expect(
      within(janusBox).getByRole('link', { name: 'https://wheelie-saigon.com/pricing/' })
    ).toBeInTheDocument();

    // Unresolved blocker remains visible in the review screen
    expect(screen.getByText(/Ambiguous model title/i)).toBeInTheDocument();
  });

  it('shows Price on request on both shop table and bike detail page while monthly-only bike displays its monthly tariff', () => {
    const shopMeta = {
      id: 'shop-wheelie',
      provider_name: 'Wheelie Saigon',
      slug: 'wheelie-saigon',
      full_address: 'District 2, HCMC',
      phone: null,
      website: null,
      rating: null,
      review_count: null,
      cities: {
        name: 'Ho Chi Minh City',
        slug: 'ho-chi-minh-city',
        provinces: {
          name: 'Ho Chi Minh',
          countries: { name: 'Vietnam', code: 'VN' },
        },
      },
      rental_shop_inclusions: [],
      rental_shop_conditions: [],
    };

    const scoopyOnRequest: any = {
      id: 'bike-scoopy',
      model: 'Scoopy 110',
      year: null,
      year_to: null,
      engine_capacity_cc: 110,
      availability_status: 'available',
      rental_rate_per_day: null,
      rental_rate_currency: null,
      brands: { name: 'Honda' },
      categories: { name: 'Scooter' },
      rental_shops: shopMeta,
      rental_offers: [],
      rental_rate_tiers: [],
      motorcycle_features: [],
      motorcycle_conditions: [],
    };

    const nvxMonthlyOnly: any = {
      ...scoopyOnRequest,
      id: 'bike-nvx',
      model: 'NVX 155',
      engine_capacity_cc: 155,
      brands: { name: 'Yamaha' },
      rental_offers: [
        {
          id: 'offer-nvx-m',
          motorcycle_id: 'bike-nvx',
          parent_offer_id: null,
          offer_type: 'monthly',
          amount: 2500000,
          currency: 'VND',
          billing_basis: 'per_calendar_month',
          duration_unit: 'calendar_month',
          min_duration: 1,
          max_duration: null,
          min_commitment_value: null,
          min_commitment_unit: null,
          billing_increment_value: null,
          billing_increment_unit: null,
          supplier_label: null,
          is_from: false,
          sort_order: 0,
        },
      ],
    };

    // 1. Shop page table
    const { unmount } = render(
      <MotorcycleTable motorcycles={[scoopyOnRequest, nvxMonthlyOnly]} />
    );
    expect(screen.getAllByText('Price on request').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/\/ calendar month/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/Free|\$0|₫0/i)).not.toBeInTheDocument();
    unmount();

    // 2. Bike detail page (Scoopy on-request)
    const detailScoopy = render(<MotorcycleDetails motorcycle={scoopyOnRequest} />);
    expect(screen.getAllByText('Price on request').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/Free|\$0|₫0/i)).not.toBeInTheDocument();
    detailScoopy.unmount();

    // 3. Bike detail page (NVX monthly-only is NOT on-request)
    render(<MotorcycleDetails motorcycle={nvxMonthlyOnly} />);
    expect(screen.queryByText('Price on request')).not.toBeInTheDocument();
    expect(screen.getAllByText(/calendar month/i).length).toBeGreaterThanOrEqual(1);
  });

  it('shows Existing rates -> Price on request (#268) and Price on request -> Published rates (#269) transitions clearly in ChangeProposalDiffViewer', () => {
    const proposal = buildWheelieProposal();
    const items: DiffViewerItem[] = [
      {
        id: 'item-remove-price',
        proposal_id: proposal.id,
        entity_type: 'motorcycle',
        action: 'update',
        entity_id: 'bike-pcx-1',
        brand_name: 'Honda',
        model_name: 'PCX 125',
        original_data: {
          brand: 'Honda',
          model: 'PCX 125',
          rental_rate_per_day: 35,
          rental_rate_currency: 'EUR',
          offers: [
            {
              offerType: 'daily',
              amount: 35,
              currency: 'EUR',
              billingBasis: 'per_day',
              durationUnit: 'day',
              minDuration: 1,
              maxDuration: 6,
            },
            {
              offerType: 'package',
              amount: 210,
              currency: 'EUR',
              billingBasis: 'package_total',
              durationUnit: 'day',
              minDuration: 7,
              maxDuration: 7,
              supplierLabel: 'Weekly',
              extensions: [
                {
                  amount: 30,
                  currency: 'EUR',
                  billingBasis: 'per_day',
                  durationUnit: 'day',
                  minDuration: 1,
                  maxDuration: null,
                  supplierLabel: 'Extra day',
                },
              ],
            },
          ],
        },
        diff_summary: null,
        proposed_data: {
          pricingMode: 'price_on_request',
          priceOnRequest: {
            basis: 'complete_pricing_check',
            checkedSources: [
              'https://wheelie-saigon.com/scooter-motorcycle-rental-hcmc-daily-weekly-or-monthly/',
              'https://wheelie-saigon.com/pricing/',
            ],
            checkSummary: 'All posted EUR rates for PCX 125 were withdrawn.',
          },
          offers: [],
          rates: [],
          rental_rate_per_day: null,
        },
        status: 'pending',
      },
      {
        id: 'item-restore-price',
        proposal_id: proposal.id,
        entity_type: 'motorcycle',
        action: 'update',
        entity_id: 'bike-scoopy-1',
        brand_name: 'Honda',
        model_name: 'Scoopy 110',
        original_data: {
          brand: 'Honda',
          model: 'Scoopy 110',
          pricingMode: 'price_on_request',
          offers: [],
          rental_rate_per_day: null,
        },
        diff_summary: null,
        proposed_data: {
          offers: [
            {
              offerType: 'monthly',
              amount: 2500000,
              currency: 'VND',
              billingBasis: 'per_calendar_month',
              durationUnit: 'calendar_month',
              minDuration: 1,
              maxDuration: null,
            },
          ],
        },
        status: 'pending',
      },
    ];

    render(<ChangeProposalDiffViewer proposal={proposal} items={items} />);

    const removalBox = screen.getByTestId('proposal-price-removal-item-remove-price');
    expect(
      within(removalBox).getByText('Pricing-only update: Existing rates → Price on request')
    ).toBeInTheDocument();
    expect(within(removalBox).getByText('Documented complete pricing check')).toBeInTheDocument();
    expect(
      within(removalBox).getByText(/All posted EUR rates for PCX 125 were withdrawn/i)
    ).toBeInTheDocument();
    expect(within(removalBox).getByText(/210/)).toBeInTheDocument();

    const restoreBox = screen.getByTestId('proposal-price-restore-item-restore-price');
    expect(within(restoreBox).getByText(/Restoring pricing:/i)).toBeInTheDocument();
    expect(within(restoreBox).getByText('Price on request')).toBeInTheDocument();
    expect(within(restoreBox).getByText('Exact supplier terms')).toBeInTheDocument();
  });
});
