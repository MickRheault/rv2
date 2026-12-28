import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AdminTourLeadsPage from '@/app/admin/tours/leads/page';
import { ChangeProposalDiffViewer } from '@/components/admin/ChangeProposalDiffViewer';
import ShopCard from '@/components/shop/ShopCard';
import { shopService, SHOP_TOURS_COUNT_SELECT } from '@/services/shops';
import { supabase } from '@/lib/supabase/client';

let mockSearchParams = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    prefetch: jest.fn(),
  }),
  useSearchParams: () => ({
    get: (key: string) => mockSearchParams.get(key),
    toString: () => mockSearchParams.toString(),
  }),
  usePathname: () => '/admin/tours/leads',
}));

jest.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: jest.fn(),
  },
}));

describe('Admin Tour Leads Inbox, Diff Viewer, and Shop Tours Query Optimization', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearchParams = new URLSearchParams();
  });

  describe('AdminTourLeadsPage pagination and deep-link selection', () => {
    const makeLead = (
      id: string,
      name: string,
      tourName: string,
      includeSimilarShops = false
    ) => ({
      id,
      tour_id: '22222222-2222-4222-8222-222222222222',
      shop_id: '11111111-1111-4111-8111-111111111111',
      tour_name_snapshot: tourName,
      requested_date: '2027-02-01',
      riders: 2,
      name,
      email: `${id}@example.com`,
      phone: null,
      message: `Message from ${name}`,
      status: 'new',
      source_page: '/shop/thailand/chiang-mai/chiang-mai-bikes',
      consented: true,
      include_similar_shops: includeSimilarShops,
      ip_hash: 'hash',
      user_agent: null,
      admin_notes: null,
      notification_status: 'sent',
      created_at: '2026-12-27T00:00:00Z',
      updated_at: '2026-12-27T00:00:00Z',
      shop_name: 'Chiang Mai Bikes',
      shop_url: '/shop/thailand/chiang-mai/chiang-mai-bikes',
      tour_slug: 'mae-hong-son-loop',
    });

    it('loads an older deep-linked ?lead by ID, stays on newly clicked leads without snapping back, and paginates', async () => {
      mockSearchParams = new URLSearchParams('lead=old-lead-999');

      const page1Leads = [
        makeLead('lead-1', 'Alice Page1', 'Loop One', true),
        makeLead('lead-2', 'Bob Page1', 'Loop Two', false),
      ];
      const page2Leads = [makeLead('lead-51', 'Charlie Page2', 'Loop Fifty-One')];
      const oldDeepLinkedLead = makeLead('old-lead-999', 'Older Deep Link Rider', 'Ancient Loop', true);

      const fetchCalls: string[] = [];
      (global.fetch as jest.Mock) = jest.fn(async (url: string) => {
        fetchCalls.push(url);
        if (url === '/api/admin/tours/leads/old-lead-999') {
          return {
            ok: true,
            json: async () => ({ success: true, lead: oldDeepLinkedLead }),
          };
        }
        if (url.includes('offset=50')) {
          return {
            ok: true,
            json: async () => ({
              success: true,
              leads: page2Leads,
              total: 75,
              newCount: 3,
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            success: true,
            leads: page1Leads,
            total: 75,
            newCount: 3,
          }),
        };
      });

      render(<AdminTourLeadsPage />);

      // Deep-linked lead not on page 1 is still resolved and shown in detail panel
      await waitFor(() => {
        expect(screen.getByText('Ancient Loop')).toBeInTheDocument();
        expect(screen.getByText('Older Deep Link Rider')).toBeInTheDocument();
        expect(screen.getByText('Compare Similar Shops')).toBeInTheDocument();
        expect(screen.getByText('Yes')).toBeInTheDocument();
        expect(screen.getByText('Compare shops')).toBeInTheDocument();
      });

      const listFetchesBeforeSelect = fetchCalls.filter((u) =>
        u.startsWith('/api/admin/tours/leads?')
      ).length;
      expect(listFetchesBeforeSelect).toBe(1);

      // Clicking another lead selects it WITHOUT triggering a refetch or snapping back to old-lead-999
      fireEvent.click(screen.getByRole('button', { name: /Loop Two/i }));
      await waitFor(() => {
        expect(screen.getByText('Bob Page1')).toBeInTheDocument();
        expect(screen.getByText('Message from Bob Page1')).toBeInTheDocument();
      });
      const listFetchesAfterSelect = fetchCalls.filter((u) =>
        u.startsWith('/api/admin/tours/leads?')
      ).length;
      expect(listFetchesAfterSelect).toBe(1);

      // Paginate to page 2
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      await waitFor(() => {
        expect(screen.getByText('Loop Fifty-One')).toBeInTheDocument();
      });
      expect(fetchCalls.some((u) => u.includes('limit=50&offset=50'))).toBe(true);
    });
  });

  describe('ChangeProposalDiffViewer tour field coverage', () => {
    it('renders all writable tour fields including description, itinerary, images, inclusions, exclusions, and highlights', () => {
      const proposal = {
        id: 'prop-1',
        shop_id: 'shop-1',
        source_url: 'https://chiangmaibikes.com/tours',
        status: 'pending' as const,
        created_at: '2026-12-27T00:00:00Z',
        rental_shops: {
          id: 'shop-1',
          provider_name: 'Chiang Mai Bikes',
          slug: 'chiang-mai-bikes',
        },
      };

      const items = [
        {
          id: 'item-tour-1',
          entity_type: 'tour' as const,
          action: 'update' as const,
          entity_id: 'tour-1',
          status: 'pending' as const,
          original_data: {
            name: 'Mae Hong Son Loop',
            description: 'Old description text',
            included: ['Helmet'],
            excluded: ['Fuel'],
            itinerary: [{ day: 1, title: 'Old Day 1' }],
            images: [{ url: 'https://old.example/1.jpg' }],
          },
          proposed_data: {
            name: 'Mae Hong Son Loop',
            description: 'Updated multi-paragraph mountain ride description',
            duration_text: '5 days / 4 nights',
            difficulty: 4,
            best_season: 'Nov-Feb',
            languages: ['English', 'Thai'],
            included: ['Helmet', 'Support van'],
            excluded: ['Flights'],
            highlights: ['1,864 curves', 'Pai Canyon'],
            itinerary: [{ day: 1, title: 'Chiang Mai to Pai' }],
            images: [{ url: 'https://new.example/pai.jpg', alt: 'Pai twisties' }],
          },
        },
      ];

      render(
        <ChangeProposalDiffViewer
          proposal={proposal as any}
          items={items as any}
          onApplySuccess={jest.fn()}
          onRejectSuccess={jest.fn()}
        />
      );

      expect(screen.getByTestId('tour-proposal-diff-section')).toBeInTheDocument();
      expect(screen.getByText(/Description:/i)).toBeInTheDocument();
      expect(
        screen.getByText('Updated multi-paragraph mountain ride description')
      ).toBeInTheDocument();
      expect(screen.getByText(/Old description text/)).toBeInTheDocument();
      expect(screen.getByText(/Included:/i)).toBeInTheDocument();
      expect(screen.getByText('Helmet, Support van')).toBeInTheDocument();
      expect(screen.getByText(/Excluded:/i)).toBeInTheDocument();
      expect(screen.getByText('Flights')).toBeInTheDocument();
      expect(screen.getByText(/Highlights:/i)).toBeInTheDocument();
      expect(screen.getByText('1,864 curves, Pai Canyon')).toBeInTheDocument();
      expect(screen.getByText(/Itinerary:/i)).toBeInTheDocument();
      expect(screen.getByText(/Chiang Mai to Pai/)).toBeInTheDocument();
      expect(screen.getByText(/Images:/i)).toBeInTheDocument();
      expect(screen.getByText(/https:\/\/new\.example\/pai\.jpg/)).toBeInTheDocument();
    });
  });

  describe('shopService query-level tour cap & lightweight count badge', () => {
    it('selects tours(count) in getShops instead of downloading price ladders and renders ShopCard badge', async () => {
      const selectCalls: string[] = [];

      (supabase.from as jest.Mock).mockImplementation((table: string) => {
        if (table === 'business_statuses') {
          return {
            select: jest.fn().mockReturnValue({
              in: jest.fn().mockResolvedValue({ data: [{ id: 1 }], error: null }),
            }),
          };
        }
        if (table === 'rental_shops') {
          const builder: any = {
            select: jest.fn((cols: string) => {
              selectCalls.push(cols);
              return builder;
            }),
            in: jest.fn(() => builder),
            order: jest.fn(() => builder),
            range: jest.fn().mockResolvedValue({
              data: [
                {
                  id: 'shop-1',
                  slug: 'chiang-mai-bikes',
                  provider_name: 'Chiang Mai Bikes',
                  full_address: 'Chiang Mai',
                  business_status_id: 1,
                  business_statuses: { id: 1, status_code: 'OPERATIONAL' },
                  rental_shop_inclusions: [],
                  rental_shop_service_locations: [],
                  tours: [{ count: 7 }],
                },
              ],
              count: 1,
              error: null,
            }),
          };
          return builder;
        }
        if (table === 'motorcycle_rentals') {
          const builder: any = {
            select: jest.fn(() => builder),
            in: jest.fn(() => builder),
            or: jest.fn().mockResolvedValue({ data: [], error: null }),
          };
          return builder;
        }
        throw new Error(`Unexpected table: ${table}`);
      });

      const result = await shopService.getShops({ hasTours: true });
      expect(selectCalls[0]).toContain(SHOP_TOURS_COUNT_SELECT);
      expect(selectCalls[0]).not.toContain('tour_prices');
      expect(result.shops).toHaveLength(1);
      expect(result.shops[0].tour_count).toBe(7);

      render(<ShopCard shop={result.shops[0]} />);
      expect(screen.getByText('Tours · 7')).toBeInTheDocument();
    });

    it('applies PostgREST referencedTable ordering and limit(50) in getShopById', async () => {
      const orderCalls: any[] = [];
      const limitCalls: any[] = [];

      (supabase.from as jest.Mock).mockImplementation((table: string) => {
        if (table === 'business_statuses') {
          return {
            select: jest.fn().mockReturnValue({
              in: jest.fn().mockResolvedValue({ data: [{ id: 1 }], error: null }),
            }),
          };
        }
        if (table === 'rental_shops') {
          const builder: any = {
            select: jest.fn(() => builder),
            eq: jest.fn(() => builder),
            order: jest.fn((...args: any[]) => {
              orderCalls.push(args);
              return builder;
            }),
            limit: jest.fn((...args: any[]) => {
              limitCalls.push(args);
              return builder;
            }),
            single: jest.fn().mockResolvedValue({
              data: {
                id: 'shop-1',
                slug: 'chiang-mai-bikes',
                provider_name: 'Chiang Mai Bikes',
                business_status_id: 1,
                business_statuses: { id: 1, status_code: 'OPERATIONAL' },
                tours: [],
                motorcycle_rentals: [],
              },
              error: null,
            }),
          };
          return builder;
        }
        throw new Error(`Unexpected table: ${table}`);
      });

      await shopService.getShopById('shop-1');
      expect(orderCalls).toContainEqual([
        'created_at',
        { referencedTable: 'tours', ascending: true },
      ]);
      expect(limitCalls).toContainEqual([50, { referencedTable: 'tours' }]);
    });
  });
});
