'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowDownTrayIcon,
  ArrowLeftIcon,
  InboxIcon,
} from '@heroicons/react/24/outline';
import { Alert, Badge, Button, Card, Input, Select, Spinner, Textarea } from '@/components/ui';
import { TOUR_LEAD_STATUSES, type TourLeadStatus } from '@/lib/tours';
import type { AdminTourLeadRecord } from '@/services/tours';

const PAGE_SIZE = 50;

const STATUS_BADGE_VARIANT: Record<
  TourLeadStatus,
  'primary' | 'info' | 'warning' | 'success' | 'default'
> = {
  new: 'primary',
  contacted: 'info',
  quoted: 'warning',
  won: 'success',
  lost: 'default',
};

function TourLeadsInboxContent() {
  const searchParams = useSearchParams();
  const initialShopId = searchParams?.get('shopId') ?? '';
  const initialTourId = searchParams?.get('tourId') ?? '';
  const deepLinkedLeadId = searchParams?.get('lead') ?? '';

  const [leads, setLeads] = useState<AdminTourLeadRecord[]>([]);
  const [deepLinkedLead, setDeepLinkedLead] = useState<AdminTourLeadRecord | null>(null);
  const [total, setTotal] = useState(0);
  const [newCount, setNewCount] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [shopIdFilter, setShopIdFilter] = useState(initialShopId);
  const [tourIdFilter, setTourIdFilter] = useState(initialTourId);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [selectedLeadId, setSelectedLeadId] = useState<string>(deepLinkedLeadId);
  const [editStatus, setEditStatus] = useState<TourLeadStatus>('new');
  const [editNotes, setEditNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const appliedDeepLinkRef = useRef<string>('');

  const buildFilterQuery = useCallback(() => {
    const params = new URLSearchParams();
    if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
    if (shopIdFilter.trim()) params.set('shopId', shopIdFilter.trim());
    if (tourIdFilter.trim()) params.set('tourId', tourIdFilter.trim());
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    return params.toString();
  }, [statusFilter, shopIdFilter, tourIdFilter, fromDate, toDate]);

  // Reset pagination when filters change
  useEffect(() => {
    setPage(0);
  }, [statusFilter, shopIdFilter, tourIdFilter, fromDate, toDate]);

  // Resolve deep-linked lead independently by ID so older leads outside page 1 are always reachable
  useEffect(() => {
    if (!deepLinkedLeadId || appliedDeepLinkRef.current === deepLinkedLeadId) {
      return;
    }
    appliedDeepLinkRef.current = deepLinkedLeadId;
    setSelectedLeadId(deepLinkedLeadId);

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/admin/tours/leads/${deepLinkedLeadId}`);
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data?.lead) {
          setDeepLinkedLead(data.lead);
        }
      } catch {
        // Ignore; list fetch may still include it or user can browse pages
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [deepLinkedLeadId]);

  const loadLeads = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams(buildFilterQuery());
      params.set('limit', String(PAGE_SIZE));
      params.set('offset', String(page * PAGE_SIZE));
      const response = await fetch(`/api/admin/tours/leads?${params.toString()}`);
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to load tour leads');
      }
      const fetchedLeads: AdminTourLeadRecord[] = data.leads ?? [];
      setLeads(fetchedLeads);
      setTotal(data.total ?? fetchedLeads.length);
      setNewCount(data.newCount ?? 0);

      // Select first lead only when nothing is selected yet; never override a user selection
      setSelectedLeadId((prev) => prev || fetchedLeads[0]?.id || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tour leads');
    } finally {
      setLoading(false);
    }
  }, [buildFilterQuery, page]);

  useEffect(() => {
    loadLeads();
  }, [loadLeads]);

  const selectedLead =
    leads.find((l) => l.id === selectedLeadId) ??
    (deepLinkedLead && deepLinkedLead.id === selectedLeadId ? deepLinkedLead : null);

  useEffect(() => {
    if (selectedLead) {
      setEditStatus(selectedLead.status);
      setEditNotes(selectedLead.admin_notes ?? '');
      setSaveMessage(null);
    }
  }, [selectedLead]);

  const handleSaveLead = async () => {
    if (!selectedLead) return;
    setSaving(true);
    setError(null);
    setSaveMessage(null);

    try {
      const response = await fetch(`/api/admin/tours/leads/${selectedLead.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: editStatus,
          admin_notes: editNotes.trim() || null,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to update lead');
      }
      if (deepLinkedLead && selectedLead.id === deepLinkedLead.id && data?.lead) {
        setDeepLinkedLead((prev) => (prev ? { ...prev, ...data.lead } : prev));
      }
      setSaveMessage('Lead updated.');
      await loadLeads();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update lead');
    } finally {
      setSaving(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rangeStart = total === 0 ? 0 : page * PAGE_SIZE + 1;
  const rangeEnd = Math.min(total, page * PAGE_SIZE + leads.length);

  const exportUrl = `/api/admin/tours/leads/export${buildFilterQuery() ? `?${buildFilterQuery()}` : ''}`;

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="bg-white shadow-sm border-b">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link href="/admin">
              <Button variant="ghost" size="sm">
                <ArrowLeftIcon className="w-4 h-4 mr-1.5" />
                Back to Dashboard
              </Button>
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-bold text-gray-900">Tour Leads Inbox</h1>
                <Badge variant="primary" size="md">
                  {newCount} new
                </Badge>
              </div>
              <p className="text-sm text-gray-600">
                Review dated tour booking requests and forward them to operators.
              </p>
            </div>
          </div>

          <a href={exportUrl}>
            <Button variant="outline">
              <ArrowDownTrayIcon className="w-4 h-4 mr-1.5" />
              Export CSV
            </Button>
          </a>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {error && (
          <Alert variant="error" title="Error">
            {error}
          </Alert>
        )}

        {/* Filters */}
        <Card className="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Status</label>
              <Select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                options={[
                  { value: 'all', label: 'All statuses' },
                  ...TOUR_LEAD_STATUSES.map((s) => ({ value: s, label: s })),
                ]}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Shop ID</label>
              <Input
                value={shopIdFilter}
                onChange={(e) => setShopIdFilter(e.target.value)}
                placeholder="UUID filter..."
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Tour ID</label>
              <Input
                value={tourIdFilter}
                onChange={(e) => setTourIdFilter(e.target.value)}
                placeholder="UUID filter..."
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">From date</label>
              <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">To date</label>
              <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </div>
          </div>
        </Card>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Leads List */}
          <Card padding="none" className="lg:col-span-2 overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-200 bg-gray-50 flex items-center justify-between gap-3 flex-wrap">
              <span className="text-sm font-medium text-gray-700">
                Showing {rangeStart}–{rangeEnd} of {total} leads
              </span>
              {total > PAGE_SIZE && (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page === 0 || loading}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                  >
                    Previous
                  </Button>
                  <span className="text-xs text-gray-600">
                    Page {page + 1} of {totalPages}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page + 1 >= totalPages || loading}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </div>

            {loading ? (
              <div className="flex items-center justify-center py-12">
                <Spinner size="lg" />
              </div>
            ) : leads.length === 0 ? (
              <div className="text-center py-12 px-4">
                <InboxIcon className="w-10 h-10 mx-auto text-gray-400 mb-2" />
                <p className="text-gray-700 font-medium">No tour leads match these filters</p>
              </div>
            ) : (
              <div className="divide-y divide-gray-200">
                {leads.map((lead) => {
                  const isSelected = lead.id === selectedLeadId;
                  return (
                    <button
                      key={lead.id}
                      type="button"
                      onClick={() => setSelectedLeadId(lead.id)}
                      className={`w-full text-left p-4 transition-colors hover:bg-gray-50 ${
                        isSelected ? 'bg-blue-50/70' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge variant={STATUS_BADGE_VARIANT[lead.status]} size="sm">
                              {lead.status}
                            </Badge>
                            {lead.include_similar_shops && (
                              <Badge variant="info" size="sm">
                                Compare shops
                              </Badge>
                            )}
                            <span className="font-semibold text-sm text-gray-900 truncate">
                              {lead.tour_name_snapshot}
                            </span>
                          </div>
                          <p className="text-xs text-gray-600">
                            {lead.shop_name || lead.shop_id} · {lead.name} ({lead.email})
                          </p>
                          <p className="text-xs text-gray-500">
                            Date: {lead.requested_date} · {lead.riders}{' '}
                            {lead.riders === 1 ? 'rider' : 'riders'}
                          </p>
                        </div>
                        <span className="text-xs text-gray-400 flex-shrink-0">
                          {new Date(lead.created_at).toLocaleDateString()}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Lead Detail Panel */}
          <Card className="p-5 space-y-4 h-fit">
            {!selectedLead ? (
              <p className="text-sm text-gray-500 text-center py-8">
                Select a lead to view details and update status.
              </p>
            ) : (
              <>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-lg font-semibold text-gray-900">
                      {selectedLead.tour_name_snapshot}
                    </h2>
                    <Badge variant={STATUS_BADGE_VARIANT[selectedLead.status]} size="sm">
                      {selectedLead.status}
                    </Badge>
                  </div>
                  <p className="text-sm text-gray-600">
                    {selectedLead.shop_name || selectedLead.shop_id}
                  </p>
                </div>

                <dl className="text-sm space-y-2 border-t border-b border-gray-100 py-3">
                  <div className="flex justify-between gap-2">
                    <dt className="text-gray-500">Rider</dt>
                    <dd className="font-medium text-gray-900 text-right">{selectedLead.name}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-gray-500">Email</dt>
                    <dd className="text-gray-900 text-right break-all">{selectedLead.email}</dd>
                  </div>
                  {selectedLead.phone && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-gray-500">Phone</dt>
                      <dd className="text-gray-900 text-right">{selectedLead.phone}</dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <dt className="text-gray-500">Requested Date</dt>
                    <dd className="font-medium text-gray-900">{selectedLead.requested_date}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-gray-500">Riders</dt>
                    <dd className="text-gray-900">{selectedLead.riders}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-gray-500">Compare Similar Shops</dt>
                    <dd className="text-gray-900">
                      {selectedLead.include_similar_shops ? (
                        <Badge variant="info" size="sm">
                          Yes
                        </Badge>
                      ) : (
                        <span className="text-gray-500">No</span>
                      )}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-gray-500">Discord Ping</dt>
                    <dd className="font-mono text-xs text-gray-700">
                      {selectedLead.notification_status}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-gray-500">Source Page</dt>
                    <dd className="font-mono text-xs text-gray-700 truncate max-w-[180px]">
                      {selectedLead.source_page}
                    </dd>
                  </div>
                </dl>

                {selectedLead.message && (
                  <div>
                    <h3 className="text-xs font-semibold uppercase text-gray-500 mb-1">
                      Rider Message
                    </h3>
                    <p className="text-sm text-gray-800 whitespace-pre-wrap bg-gray-50 rounded-lg p-3 border border-gray-200">
                      {selectedLead.message}
                    </p>
                  </div>
                )}

                <div className="space-y-3 pt-2">
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Status</label>
                    <Select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as TourLeadStatus)}
                      options={TOUR_LEAD_STATUSES.map((s) => ({ value: s, label: s }))}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">
                      Admin Notes
                    </label>
                    <Textarea
                      rows={3}
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      placeholder="Forwarded to shop via WhatsApp..."
                    />
                  </div>

                  {saveMessage && (
                    <Alert variant="success">{saveMessage}</Alert>
                  )}

                  <Button
                    type="button"
                    variant="primary"
                    fullWidth
                    disabled={saving}
                    onClick={handleSaveLead}
                  >
                    {saving ? 'Saving...' : 'Save Lead Update'}
                  </Button>
                </div>
              </>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function AdminTourLeadsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-gray-50">
          <Spinner size="lg" />
        </div>
      }
    >
      <TourLeadsInboxContent />
    </Suspense>
  );
}
