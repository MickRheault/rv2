/**
 * Browser-side image resizing and WebP/JPEG compression before upload.
 * Keeps uploads compact (~150-250 KB) for Supabase Free-tier storage/egress
 * and automatically strips phone EXIF/GPS metadata by redrawing to Canvas.
 */
export interface CompressedImageResult {
  file: File;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
}

export async function compressReviewImage(
  file: File,
  options?: { maxDimension?: number; quality?: number }
): Promise<CompressedImageResult> {
  const maxDimension = options?.maxDimension ?? 1600;
  const quality = options?.quality ?? 0.82;

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      file,
      originalBytes: file.size,
      compressedBytes: file.size,
      width: 0,
      height: 0,
    };
  }

  const imageUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load image for compression'));
      el.src = imageUrl;
    });

    const scale = Math.min(1, maxDimension / Math.max(img.width, img.height, 1));
    const targetWidth = Math.max(1, Math.round(img.width * scale));
    const targetHeight = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        file,
        originalBytes: file.size,
        compressedBytes: file.size,
        width: img.width,
        height: img.height,
      };
    }

    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const tryEncode = (mimeType: string) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mimeType, quality));

    let blob = await tryEncode('image/webp');
    let outputMime = 'image/webp';
    let ext = 'webp';

    if (!blob || blob.type !== 'image/webp') {
      blob = await tryEncode('image/jpeg');
      outputMime = 'image/jpeg';
      ext = 'jpg';
    }

    if (!blob) {
      return {
        file,
        originalBytes: file.size,
        compressedBytes: file.size,
        width: targetWidth,
        height: targetHeight,
      };
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'review-photo';
    const compressedFile = new File([blob], `${baseName}.${ext}`, {
      type: outputMime,
    });

    return {
      file: compressedFile,
      originalBytes: file.size,
      compressedBytes: compressedFile.size,
      width: targetWidth,
      height: targetHeight,
    };
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}
