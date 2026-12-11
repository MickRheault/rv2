'use client';

import { useState, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeftIcon,
  ArrowTopRightOnSquareIcon,
  ArrowUpIcon,
  ArrowDownIcon,
  DocumentTextIcon,
  EyeIcon,
  LockClosedIcon,
  PhotoIcon,
  StarIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';
import { Alert, Badge, Button, Card, Input, Select, Textarea } from '@/components/ui';
import ShopReviewArticle from '@/components/reviews/ShopReviewArticle';
import {
  buildSuggestedReviewSlug,
  DISCLOSURE_TYPE_LABELS,
  getReviewUrl,
  normalizeReviewSlug,
  REVIEW_TYPE_SHORT_LABELS,
  SHOP_REVIEW_DISCLOSURE_TYPES,
  SHOP_REVIEW_TYPES,
  STARTER_REVIEW_OUTLINE,
  validateReviewForPublish,
  type ShopReviewDisclosureType,
  type ShopReviewPhoto,
  type ShopReviewType,
} from '@/lib/shop-reviews';
import { compressReviewImage } from '@/lib/utils/compressImage';
import type { ShopReviewRecord } from '@/services/shop-reviews';

interface ShopReviewEditorProps {
  shop: NonNullable<ShopReviewRecord['shop']>;
  initialReview?: ShopReviewRecord | null;
}

export default function ShopReviewEditor({
  shop,
  initialReview = null,
}: ShopReviewEditorProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const defaultAuthorName = initialReview?.authorName ?? '';

  const [reviewId, setReviewId] = useState<string | null>(initialReview?.id ?? null);
  const [status, setStatus] = useState<'draft' | 'published'>(initialReview?.status ?? 'draft');
  const [slugLocked, setSlugLocked] = useState<boolean>(initialReview?.slugLocked ?? false);
  const [title, setTitle] = useState<string>(initialReview?.title ?? '');
  const [slug, setSlug] = useState<string>(
    initialReview?.slug ?? buildSuggestedReviewSlug(shop.slug, shop.name, shop.city)
  );
  const [verdict, setVerdict] = useState<string>(initialReview?.verdict ?? '');
  const [bodyMarkdown, setBodyMarkdown] = useState<string>(initialReview?.bodyMarkdown ?? '');
  const [reviewType, setReviewType] = useState<ShopReviewType | ''>(
    initialReview?.reviewType ?? ''
  );
  const [authorName, setAuthorName] = useState<string>(defaultAuthorName);
  const [authorTitle, setAuthorTitle] = useState<string>(initialReview?.authorTitle ?? '');
  const [visitDate, setVisitDate] = useState<string>(initialReview?.visitDate ?? '');
  const [disclosureType, setDisclosureType] = useState<ShopReviewDisclosureType | ''>(
    initialReview?.disclosureType ?? ''
  );
  const [disclosureNote, setDisclosureNote] = useState<string>(
    initialReview?.disclosureNote ?? ''
  );
  const [photos, setPhotos] = useState<ShopReviewPhoto[]>(initialReview?.photos ?? []);
  const [publishedAt, setPublishedAt] = useState<string | null>(
    initialReview?.publishedAt ?? null
  );

  const [viewMode, setViewMode] = useState<'write' | 'split' | 'preview'>('write');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  const buildPayload = (targetStatus: 'draft' | 'published') => ({
    shopId: shop.id,
    slug: slugLocked ? undefined : normalizeReviewSlug(slug),
    status: targetStatus,
    title,
    verdict: verdict.trim() || null,
    bodyMarkdown,
    reviewType: reviewType || null,
    authorName: authorName.trim() || null,
    authorTitle: authorTitle.trim() || null,
    visitDate: visitDate.trim() || null,
    disclosureType: disclosureType || null,
    disclosureNote: disclosureNote.trim() || null,
    photos,
  });

  const handleSave = async (targetStatus: 'draft' | 'published') => {
    setErrorMessage(null);
    setSuccessMessage(null);

    if (targetStatus === 'published') {
      const check = validateReviewForPublish({
        title,
        slug,
        bodyMarkdown,
      });
      if (!check.valid) {
        setErrorMessage(check.errors.join(' '));
        return;
      }
    }

    setSaving(true);
    try {
      const isCreate = !reviewId;
      const endpoint = isCreate
        ? '/api/admin/reviews'
        : `/api/admin/reviews/${reviewId}`;
      const method = isCreate ? 'POST' : 'PATCH';

      const response = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload(targetStatus)),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to save review');
      }

      const saved: ShopReviewRecord = data.review;
      setReviewId(saved.id);
      setStatus(saved.status);
      setSlug(saved.slug);
      setSlugLocked(saved.slugLocked);
      setPublishedAt(saved.publishedAt);

      if (targetStatus === 'published') {
        setSuccessMessage('Review published. Article, shop teaser, and review sitemap caches invalidated.');
      } else if (status === 'published') {
        setSuccessMessage('Review unpublished. Article now returns 404 and teaser/sitemap entries were removed.');
      } else {
        setSuccessMessage('Draft saved.');
      }

      if (isCreate) {
        router.replace(`/admin/shops/${shop.id}/reviews/${saved.id}`);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save review');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!reviewId) return;
    if (!window.confirm('Delete this review permanently?')) return;

    setDeleting(true);
    setErrorMessage(null);
    try {
      const response = await fetch(`/api/admin/reviews/${reviewId}`, {
        method: 'DELETE',
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to delete review');
      }
      router.push(`/admin/shops/${shop.id}/reviews`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to delete review');
      setDeleting(false);
    }
  };

  const handleInsertOutline = () => {
    if (bodyMarkdown.trim().length > 0) {
      setBodyMarkdown((prev) => `${prev.trimEnd()}\n\n${STARTER_REVIEW_OUTLINE}`);
    } else {
      setBodyMarkdown(STARTER_REVIEW_OUTLINE);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    setUploading(true);
    setErrorMessage(null);
    setUploadNotice(null);

    try {
      const uploadedPhotos: ShopReviewPhoto[] = [];
      let totalOriginal = 0;
      let totalCompressed = 0;

      for (const file of files) {
        const compressed = await compressReviewImage(file);
        totalOriginal += compressed.originalBytes;
        totalCompressed += compressed.compressedBytes;

        const formData = new FormData();
        formData.append('file', compressed.file);
        formData.append('shopId', shop.id);

        const response = await fetch('/api/admin/reviews/upload-photo', {
          method: 'POST',
          body: formData,
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || `Failed to upload ${file.name}`);
        }

        uploadedPhotos.push({
          url: data.url,
          storagePath: data.storagePath,
          alt: '',
          caption: null,
          isCover: photos.length === 0 && uploadedPhotos.length === 0,
        });
      }

      setPhotos((prev) => [...prev, ...uploadedPhotos]);
      setUploadNotice(
        `Uploaded ${uploadedPhotos.length} photo${uploadedPhotos.length > 1 ? 's' : ''} (${Math.round(totalOriginal / 1024)} KB -> ${Math.round(totalCompressed / 1024)} KB compressed).`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to upload photo');
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const updatePhoto = (index: number, patch: Partial<ShopReviewPhoto>) => {
    setPhotos((prev) =>
      prev.map((photo, idx) => {
        if (patch.isCover) {
          return { ...photo, isCover: idx === index };
        }
        return idx === index ? { ...photo, ...patch } : photo;
      })
    );
  };

  const movePhoto = (index: number, direction: -1 | 1) => {
    setPhotos((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const removePhoto = (index: number) => {
    setPhotos((prev) => prev.filter((_, idx) => idx !== index));
  };

  const insertPhotoIntoMarkdown = (photo: ShopReviewPhoto) => {
    const alt = (photo.alt || photo.caption || shop.name).replace(/[\[\]]/g, '');
    const snippet = `\n\n![${alt}](${photo.url})\n`;
    setBodyMarkdown((prev) => `${prev.trimEnd()}${snippet}`);
  };

  const previewArticleData = {
    id: reviewId ?? undefined,
    slug: normalizeReviewSlug(slug) || 'preview',
    status,
    title: title || 'Untitled Review',
    verdict: verdict.trim() || null,
    bodyMarkdown,
    reviewType: reviewType || null,
    authorName: authorName.trim() || null,
    authorTitle: authorTitle.trim() || null,
    visitDate: visitDate.trim() || null,
    disclosureType: disclosureType || null,
    disclosureNote: disclosureNote.trim() || null,
    photos,
    publishedAt,
    shop,
  };

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Sticky Header */}
      <div className="bg-white border-b border-gray-200 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link href={`/admin/shops/${shop.id}/reviews`}>
              <Button variant="ghost" size="sm">
                <ArrowLeftIcon className="w-4 h-4 mr-1.5" />
                Back
              </Button>
            </Link>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold text-gray-900 truncate">
                  {reviewId ? 'Edit Review' : 'New Review'} — {shop.name}
                </h1>
                <Badge variant={status === 'published' ? 'success' : 'warning'} size="sm">
                  {status === 'published' ? 'Published' : 'Draft'}
                </Badge>
              </div>
              <p className="text-xs text-gray-500 truncate">
                {shop.city ? `${shop.city}${shop.country ? `, ${shop.country}` : ''}` : shop.url}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {reviewId && (
              <Link
                href={`/admin/shops/${shop.id}/reviews/${reviewId}/preview`}
                target="_blank"
              >
                <Button variant="outline" size="sm">
                  <EyeIcon className="w-4 h-4 mr-1.5" />
                  Full Preview
                </Button>
              </Link>
            )}

            {status === 'published' && slug && (
              <Link href={getReviewUrl(slug)} target="_blank">
                <Button variant="outline" size="sm">
                  <ArrowTopRightOnSquareIcon className="w-4 h-4 mr-1.5" />
                  View Live
                </Button>
              </Link>
            )}

            <Button
              variant="outline"
              size="sm"
              onClick={() => handleSave('draft')}
              disabled={saving || deleting}
            >
              {status === 'published' ? 'Unpublish (Move to Draft)' : 'Save Draft'}
            </Button>

            <Button
              variant="primary"
              size="sm"
              onClick={() => handleSave('published')}
              disabled={saving || deleting}
            >
              {saving
                ? 'Saving...'
                : status === 'published'
                ? 'Update Published'
                : 'Publish'}
            </Button>

            {reviewId && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleDelete}
                disabled={saving || deleting}
                className="text-red-600 hover:bg-red-50"
                title="Delete review"
              >
                <TrashIcon className="w-4 h-4" />
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-4">
        {errorMessage && (
          <Alert variant="error" title="Could not save review">
            {errorMessage}
          </Alert>
        )}

        {successMessage && (
          <Alert variant="success" title="Saved">
            {successMessage}
          </Alert>
        )}

        {/* View Mode Switcher */}
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="inline-flex rounded-lg border border-gray-300 bg-white p-0.5 text-sm">
            {(['write', 'split', 'preview'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`px-3 py-1.5 rounded-md font-medium capitalize transition-colors ${
                  viewMode === mode
                    ? 'bg-blue-600 text-white'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleInsertOutline}
          >
            <DocumentTextIcon className="w-4 h-4 mr-1.5" />
            Insert starter outline
          </Button>
        </div>

        {viewMode === 'preview' ? (
          <Card padding="none" className="overflow-hidden bg-white">
            <ShopReviewArticle review={previewArticleData} isPreview />
          </Card>
        ) : (
          <div
            className={`grid gap-6 ${
              viewMode === 'split'
                ? 'grid-cols-1 xl:grid-cols-2'
                : 'grid-cols-1 lg:grid-cols-3'
            }`}
          >
            {/* Main Editor Column */}
            <div className={viewMode === 'split' ? 'space-y-6' : 'lg:col-span-2 space-y-6'}>
              <Card>
                <div className="space-y-4">
                  <Input
                    label="Title (required to publish)"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={`e.g. ${shop.name} Review: Renting in ${shop.city || 'Thailand'}`}
                  />

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label
                        htmlFor="review-slug"
                        className="block text-sm font-medium text-gray-700"
                      >
                        URL Slug (required to publish)
                      </label>
                      {slugLocked && (
                        <span className="inline-flex items-center gap-1 text-xs text-gray-500">
                          <LockClosedIcon className="w-3.5 h-3.5" />
                          Locked after first publish
                        </span>
                      )}
                    </div>
                    <div className="flex items-center">
                      <span className="inline-flex items-center px-3 py-2 rounded-l-md border border-r-0 border-gray-300 bg-gray-50 text-gray-500 text-sm">
                        /reviews/
                      </span>
                      <input
                        id="review-slug"
                        type="text"
                        value={slug}
                        disabled={slugLocked}
                        onChange={(e) => setSlug(e.target.value)}
                        onBlur={() => {
                          if (!slugLocked) setSlug(normalizeReviewSlug(slug));
                        }}
                        className="flex-1 min-w-0 block w-full px-3 py-2 rounded-none rounded-r-md border border-gray-300 text-sm focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100 disabled:text-gray-500"
                        placeholder="shop-name-city"
                      />
                    </div>
                  </div>

                  <Textarea
                    label="Short Verdict (optional — shown on shop listing teaser)"
                    rows={2}
                    value={verdict}
                    onChange={(e) => setVerdict(e.target.value)}
                    placeholder="1-2 sentence takeaway for riders scanning the shop page."
                  />

                  <div>
                    <label
                      htmlFor="review-body-markdown"
                      className="block text-sm font-medium text-gray-700 mb-1"
                    >
                      Article Body — Markdown (required to publish)
                    </label>
                    <textarea
                      id="review-body-markdown"
                      rows={18}
                      value={bodyMarkdown}
                      onChange={(e) => setBodyMarkdown(e.target.value)}
                      placeholder="Write your first-hand review in Markdown..."
                      className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-mono focus:ring-blue-500 focus:border-blue-500"
                    />
                  </div>
                </div>
              </Card>

              {/* Photos Section */}
              <Card>
                <div className="space-y-4">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div>
                      <h2 className="text-base font-semibold text-gray-900">
                        Original Photos (optional)
                      </h2>
                      <p className="text-xs text-gray-500">
                        Photos are automatically resized &amp; compressed to WebP in your browser (EXIF/GPS stripped).
                      </p>
                    </div>
                    <div>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/avif"
                        multiple
                        onChange={handlePhotoUpload}
                        className="hidden"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={uploading}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <PhotoIcon className="w-4 h-4 mr-1.5" />
                        {uploading ? 'Compressing & uploading...' : 'Upload Photos'}
                      </Button>
                    </div>
                  </div>

                  {uploadNotice && (
                    <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">
                      {uploadNotice}
                    </p>
                  )}

                  {photos.length === 0 ? (
                    <p className="text-sm text-gray-500">
                      No photos uploaded yet.
                    </p>
                  ) : (
                    <div className="space-y-4">
                      {photos.map((photo, index) => (
                        <div
                          key={`${photo.url}-${index}`}
                          className="flex flex-col sm:flex-row gap-4 p-3 rounded-lg border border-gray-200 bg-gray-50"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={photo.url}
                            alt={photo.alt || 'Uploaded photo'}
                            className="w-full sm:w-32 h-24 object-cover rounded border border-gray-200 flex-shrink-0"
                          />
                          <div className="flex-1 space-y-2 min-w-0">
                            <input
                              type="text"
                              value={photo.alt}
                              onChange={(e) => updatePhoto(index, { alt: e.target.value })}
                              placeholder="Alt text (describes image)"
                              className="w-full rounded border border-gray-300 px-2.5 py-1.5 text-sm bg-white"
                            />
                            <input
                              type="text"
                              value={photo.caption ?? ''}
                              onChange={(e) =>
                                updatePhoto(index, { caption: e.target.value || null })
                              }
                              placeholder="Caption (optional)"
                              className="w-full rounded border border-gray-300 px-2.5 py-1.5 text-sm bg-white"
                            />
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <Button
                                type="button"
                                variant={photo.isCover ? 'primary' : 'outline'}
                                size="sm"
                                onClick={() => updatePhoto(index, { isCover: true })}
                              >
                                <StarIcon className="w-3.5 h-3.5 mr-1" />
                                {photo.isCover ? 'Cover Photo' : 'Set Cover'}
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => insertPhotoIntoMarkdown(photo)}
                              >
                                Insert in Markdown
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => movePhoto(index, -1)}
                                disabled={index === 0}
                                title="Move up"
                              >
                                <ArrowUpIcon className="w-4 h-4" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => movePhoto(index, 1)}
                                disabled={index === photos.length - 1}
                                title="Move down"
                              >
                                <ArrowDownIcon className="w-4 h-4" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => removePhoto(index)}
                                className="text-red-600 hover:bg-red-50"
                                title="Remove photo"
                              >
                                <TrashIcon className="w-4 h-4" />
                              </Button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </Card>
            </div>

            {/* Side Panel: Live Preview in Split Mode OR Optional Metadata */}
            {viewMode === 'split' ? (
              <Card padding="none" className="overflow-hidden bg-white h-fit sticky top-24">
                <div className="px-4 py-2.5 bg-gray-100 border-b border-gray-200 text-xs font-semibold text-gray-600 uppercase">
                  Live Preview
                </div>
                <div className="max-h-[80vh] overflow-y-auto">
                  <ShopReviewArticle review={previewArticleData} />
                </div>
              </Card>
            ) : (
              <div className="space-y-6">
                <Card>
                  <div className="space-y-4">
                    <h2 className="text-base font-semibold text-gray-900">
                      Editorial Details (all optional)
                    </h2>

                    <Select
                      label="Review Type"
                      value={reviewType}
                      onChange={(e) =>
                        setReviewType(e.target.value as ShopReviewType | '')
                      }
                      options={[
                        { value: '', label: 'None (no badge)' },
                        ...SHOP_REVIEW_TYPES.map((type) => ({
                          value: type,
                          label: REVIEW_TYPE_SHORT_LABELS[type],
                        })),
                      ]}
                    />

                    <Input
                      label="Visit Date"
                      type="date"
                      value={visitDate}
                      onChange={(e) => setVisitDate(e.target.value)}
                    />

                    <Input
                      label="Author Name"
                      value={authorName}
                      onChange={(e) => setAuthorName(e.target.value)}
                      placeholder="e.g. Mick Rheault"
                    />

                    <Input
                      label="Author Role / Title"
                      value={authorTitle}
                      onChange={(e) => setAuthorTitle(e.target.value)}
                      placeholder="e.g. Founder, Global Moto Rentals"
                    />

                    <Select
                      label="Disclosure"
                      value={disclosureType}
                      onChange={(e) =>
                        setDisclosureType(e.target.value as ShopReviewDisclosureType | '')
                      }
                      options={[
                        { value: '', label: 'None' },
                        ...SHOP_REVIEW_DISCLOSURE_TYPES.map((type) => ({
                          value: type,
                          label: DISCLOSURE_TYPE_LABELS[type],
                        })),
                      ]}
                    />

                    <Textarea
                      label="Disclosure Note"
                      rows={3}
                      value={disclosureNote}
                      onChange={(e) => setDisclosureNote(e.target.value)}
                      placeholder="Optional note about comp, discount, sponsorship, or shop-arranged visit."
                    />
                  </div>
                </Card>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
