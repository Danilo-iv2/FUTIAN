"use client";

import { getSupabaseBrowserClient } from "@/lib/supabase";
import { compressImageForUpload } from "@/lib/imageCompress";

export type R2Folder = "library" | "updates" | "ads" | "map";

export interface R2UploadResult {
  publicUrl: string;
  fileName: string;
  fileSize: number;
}

/**
 * Uploads any file directly to Cloudflare R2 via /api/storage/r2-presign.
 * All image files are automatically compressed to <= 100 KB before upload.
 */
export async function uploadFileToR2(
  file: File,
  folder: R2Folder,
  options?: { forceImageCompress?: boolean }
): Promise<R2UploadResult> {
  let uploadFile = file;
  if (options?.forceImageCompress || file.type.startsWith("image/")) {
    const compressed = await compressImageForUpload(file, {
      maxBytes: 1024 * 1024,
      maxDimension: 2400,
    });
    uploadFile = compressed.file;
  }

  const sb = getSupabaseBrowserClient();
  const sess = sb ? await sb.auth.getSession() : null;
  const accessToken = sess?.data?.session?.access_token;

  const contentType = uploadFile.type || "application/octet-stream";
  const presignRes = await fetch("/api/storage/r2-presign", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({
      fileName: uploadFile.name,
      contentType,
      folder,
    }),
  });

  const presignData = (await presignRes.json().catch(() => ({}))) as {
    uploadUrl?: string;
    publicUrl?: string;
    error?: string;
  };

  if (!presignRes.ok || !presignData.uploadUrl || !presignData.publicUrl) {
    throw new Error(presignData.error || "Could not prepare Cloudflare R2 upload.");
  }

  const putRes = await fetch(presignData.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: uploadFile,
  });

  if (!putRes.ok) {
    throw new Error("Cloudflare R2 upload failed. Please try again.");
  }

  return {
    publicUrl: presignData.publicUrl,
    fileName: uploadFile.name,
    fileSize: uploadFile.size,
  };
}

/**
 * Deletes one or more Cloudflare R2 files by their public URLs (Admin-only, best-effort).
 */
export async function deleteR2FilesFromClient(urls: string[]): Promise<void> {
  const clean = urls.filter((u) => typeof u === "string" && u.trim().length > 0);
  if (clean.length === 0) return;
  try {
    const sb = getSupabaseBrowserClient();
    const sess = sb ? await sb.auth.getSession() : null;
    const accessToken = sess?.data?.session?.access_token;
    if (!accessToken) return;
    await fetch("/api/storage/r2-delete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ urls: clean }),
    });
  } catch {
    // best-effort cleanup
  }
}
