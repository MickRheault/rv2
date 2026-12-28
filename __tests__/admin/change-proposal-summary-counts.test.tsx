import React from 'react';
import { render, screen } from '@testing-library/react';
import {
  ChangeProposalDiffViewer,
  DiffViewerItem,
  DiffViewerProposal,
} from '@/components/admin/ChangeProposalDiffViewer';

function buildProposal(overrides: Partial<DiffViewerProposal> = {}): DiffViewerProposal {
  return {
    id: 'prop-tours-1',
    shop_id: 'shop-1',
    source_url: 'https://example.com/tours',
    status: 'pending',
    coverage_status: 'complete',
    reconciliation_status: 'complete',
    application_status: 'pending',
    version: 1,
    created_at: '2026-12-28T10:00:00Z',
    rental_shops: {
      provider_name: 'Northern Moto Tours',
      slug: 'northern-moto-tours',
    },
    ...overrides,
  };
}

function buildTourItem(
  id: string,
  action: DiffViewerItem['action'],
  name: string
): DiffViewerItem {
  return {
    id,
    proposal_id: 'prop-tours-1',
    entity_type: 'tour',
    action,
    entity_id: action === 'add' ? null : `tour-${id}`,
    brand_name: null,
    model_name: name,
    original_data: action === 'add' ? null : { name },
    proposed_data: action === 'delist' ? null : { name },
    diff_summary: null,
    status: 'pending',
  };
}

describe('ChangeProposalDiffViewer summary pill counts', () => {
  it('counts tour-only proposal items in the header summary pills', () => {
    const proposal = buildProposal();
    const items: DiffViewerItem[] = [
      buildTourItem('tour-add-1', 'add', 'Mae Hong Son Loop 4 Days'),
      buildTourItem('tour-add-2', 'add', 'Golden Triangle Ride 3 Days'),
      buildTourItem('tour-upd-1', 'update', 'Chiang Mai to Pai Day Ride'),
      buildTourItem('tour-upd-2', 'update', 'Doi Inthanon Summit Tour'),
      buildTourItem('tour-upd-3', 'update', 'Nan Backroads 5 Days'),
      buildTourItem('tour-del-1', 'delist', 'Legacy Mekong Loop'),
    ];

    render(<ChangeProposalDiffViewer proposal={proposal} items={items} />);

    expect(screen.getByText('+2 New')).toBeInTheDocument();
    expect(screen.getByText('~3 Updated')).toBeInTheDocument();
    expect(screen.getByText('-1 Delisted')).toBeInTheDocument();
    expect(screen.getByText('=0 Unchanged')).toBeInTheDocument();

    // Tours section renders all tour items while motorcycle-only sections stay hidden
    expect(screen.getByText('Tours (6)')).toBeInTheDocument();
    expect(screen.queryByText(/New Motorcycles to Add/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Modifications & Price Updates/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Missing Fleet — Soft Delist/i)).not.toBeInTheDocument();
  });

  it('counts rental_shop and unchanged tour items across entity types and preserves report-only unchanged fallback', () => {
    const proposal = buildProposal({ id: 'prop-mixed-1' });
    const items: DiffViewerItem[] = [
      buildTourItem('tour-unchanged-1', 'unchanged', 'Samoeng Loop'),
      {
        id: 'shop-upd-1',
        proposal_id: 'prop-mixed-1',
        entity_type: 'rental_shop',
        action: 'update',
        entity_id: 'shop-1',
        brand_name: null,
        model_name: null,
        original_data: { phone: '0123' },
        proposed_data: { phone: '0456' },
        diff_summary: { phone: { old: '0123', new: '0456' } },
        status: 'pending',
      },
    ];

    const { rerender } = render(
      <ChangeProposalDiffViewer proposal={proposal} items={items} />
    );

    expect(screen.getByText('+0 New')).toBeInTheDocument();
    expect(screen.getByText('~1 Updated')).toBeInTheDocument();
    expect(screen.getByText('-0 Delisted')).toBeInTheDocument();
    expect(screen.getByText('=1 Unchanged')).toBeInTheDocument();

    // Report-only proposal with no unchanged items still falls back to report serverCounts
    rerender(
      <ChangeProposalDiffViewer
        proposal={buildProposal({
          id: 'prop-report-1',
          application_status: 'not_applicable',
        })}
        items={[]}
        report={{
          id: 'rep-1',
          schemaVersion: 1,
          reportVersion: 1,
          reportDigest: 'sha256:test',
          scope: {
            branch: 'Chiang Mai',
            catalogType: 'branch',
            services: ['daily_rental'],
            availabilityBasis: 'supplier_catalog_not_live_stock',
          },
          coverage: {
            status: 'complete',
            discoveryComplete: true,
            limitations: [],
            pages: [],
          },
          serverCounts: {
            readyActionableItems: 0,
            accountedDiscoveredModels: 4,
            unresolvedModels: 0,
            unchangedModels: 4,
            excludedModels: 0,
            duplicateModels: 0,
          },
        }}
      />
    );

    expect(screen.getByText('+0 New')).toBeInTheDocument();
    expect(screen.getByText('~0 Updated')).toBeInTheDocument();
    expect(screen.getByText('-0 Delisted')).toBeInTheDocument();
    expect(screen.getByText('=4 Unchanged')).toBeInTheDocument();
  });
});
