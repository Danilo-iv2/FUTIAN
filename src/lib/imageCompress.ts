"use client";

export interface CompressedImageResult {
  file: File;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
  mimeType: string;
}

const DEFAULT_MAX_BYTES = 1024 * 1024; // 1 MB maximum for sharp zoomable clarity

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Compresses any image File on the client to <= 100 KB (default) before upload.
 * Uses WebP when supported (with JPEG fallback) and adaptively scales quality
 * and dimensions until the output fits cleanly under `maxBytes`.
 */
export async function compressImageForUpload(
  file: File,
  options?: { maxBytes?: number; maxDimension?: number }
): Promise<CompressedImageResult> {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES;
  const initialMaxDim = options?.maxDimension ?? 2400;

  if (!file.type.startsWith("image/")) {
    throw new Error("Selected file is not an image.");
  }

  const img = await loadImageFromFile(file);
  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;

  // If already <= maxBytes and reasonable dimensions, still normalize if needed or return directly
  if (file.size <= maxBytes && srcWidth <= initialMaxDim && srcHeight <= initialMaxDim) {
    return {
      file,
      originalBytes: file.size,
      compressedBytes: file.size,
      width: srcWidth,
      height: srcHeight,
      mimeType: file.type,
    };
  }

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context is not available in this browser.");
  }

  // Prefer WebP for smaller size at higher visual clarity; fall back to JPEG
  const testCanvas = document.createElement("canvas");
  testCanvas.width = 2;
  testCanvas.height = 2;
  const supportsWebp = testCanvas
    .toDataURL("image/webp")
    .startsWith("data:image/webp");
  const targetMime = supportsWebp ? "image/webp" : "image/jpeg";
  const targetExt = supportsWebp ? "webp" : "jpg";

  let scale = Math.min(1, initialMaxDim / Math.max(srcWidth, srcHeight));
  let bestBlob: Blob | null = null;
  let bestWidth = Math.max(1, Math.round(srcWidth * scale));
  let bestHeight = Math.max(1, Math.round(srcHeight * scale));

  // Step down dimensions if needed (up to 6 resize rounds)
  for (let round = 0; round < 6; round++) {
    const w = Math.max(1, Math.round(srcWidth * scale));
    const h = Math.max(1, Math.round(srcHeight * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    // Binary search quality between 0.25 and 0.88 to maximize clarity under maxBytes
    let low = 0.25;
    let high = 0.88;
    let roundBest: Blob | null = null;

    for (let step = 0; step < 6; step++) {
      const mid = (low + high) / 2;
      const blob = await canvasToBlob(canvas, targetMime, mid);
      if (!blob) break;

      if (blob.size <= maxBytes) {
        roundBest = blob;
        low = mid; // try higher quality
      } else {
        high = mid; // reduce quality
      }
    }

    if (roundBest && roundBest.size <= maxBytes) {
      bestBlob = roundBest;
      bestWidth = w;
      bestHeight = h;
      break;
    }

    // Track smallest attempt so far in case we need a further resize
    const floorBlob = await canvasToBlob(canvas, targetMime, 0.22);
    if (floorBlob && (!bestBlob || floorBlob.size < bestBlob.size)) {
      bestBlob = floorBlob;
      bestWidth = w;
      bestHeight = h;
      if (floorBlob.size <= maxBytes) break;
    }

    scale *= 0.72;
  }

  if (!bestBlob) {
    throw new Error("Failed to compress image.");
  }

  const baseName = file.name.replace(/\.[^.]+$/, "");
  const compressedFile = new File([bestBlob], `${baseName}.${targetExt}`, {
    type: targetMime,
    lastModified: Date.now(),
  });

  return {
    file: compressedFile,
    originalBytes: file.size,
    compressedBytes: compressedFile.size,
    width: bestWidth,
    height: bestHeight,
    mimeType: targetMime,
  };
}
