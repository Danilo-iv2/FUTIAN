import crypto from "node:crypto";

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: string): string {
  return crypto.createHash("sha256").update(data, "utf8").digest("hex");
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * Generates an AWS Signature V4 presigned PUT URL for Cloudflare R2 (zero external SDK dependencies).
 */
export function createR2PresignedPutUrl(params: {
  objectKey: string;
  contentType: string;
  expiresInSeconds?: number;
}): { uploadUrl: string; publicUrl: string } {
  const accountId = process.env.R2_ACCOUNT_ID;
  const bucket = process.env.R2_BUCKET_NAME || "futian-library";
  const publicBase = (process.env.R2_PUBLIC_URL || "").replace(/\/$/, "");
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;

  if (!accountId || !accessKeyId || !secretAccessKey || !publicBase) {
    throw new Error("Cloudflare R2 environment variables are not configured.");
  }

  const host = `${accountId}.r2.cloudflarestorage.com`;
  const region = "auto";
  const service = "s3";
  const expires = Math.min(Math.max(params.expiresInSeconds ?? 300, 60), 3600);

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, ""); // YYYYMMDDTHHMMSSZ
  const dateStamp = amzDate.slice(0, 8); // YYYYMMDD

  const encodedKey = params.objectKey
    .split("/")
    .map(encodeRfc3986)
    .join("/");
  const canonicalUri = `/${encodeRfc3986(bucket)}/${encodedKey}`;

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const queryParams: [string, string][] = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${accessKeyId}/${credentialScope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expires)],
    ["X-Amz-SignedHeaders", "content-type;host"],
  ];

  const canonicalQuery = queryParams
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .sort()
    .join("&");

  const canonicalHeaders = `content-type:${params.contentType}\nhost:${host}\n`;
  const signedHeaders = "content-type;host";
  const canonicalRequest = [
    "PUT",
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  const uploadUrl = `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  const publicUrl = `${publicBase}/${encodedKey}`;

  return { uploadUrl, publicUrl };
}

/**
 * Deletes one or more objects from Cloudflare R2 given their public URLs (best-effort).
 */
export async function deleteR2ObjectsByUrls(urls: string[]): Promise<number> {
  const accountId = process.env.R2_ACCOUNT_ID;
  const bucket = process.env.R2_BUCKET_NAME || "futian-library";
  const publicBase = (process.env.R2_PUBLIC_URL || "").replace(/\/$/, "");
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;

  if (!accountId || !accessKeyId || !secretAccessKey || !publicBase) {
    return 0;
  }

  const host = `${accountId}.r2.cloudflarestorage.com`;
  const region = "auto";
  const service = "s3";
  let deleted = 0;

  for (const rawUrl of urls) {
    if (!rawUrl || !rawUrl.startsWith(`${publicBase}/`)) continue;
    const rawKey = decodeURIComponent(rawUrl.slice(publicBase.length + 1));
    if (!rawKey) continue;

    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const encodedKey = rawKey.split("/").map(encodeRfc3986).join("/");
    const canonicalUri = `/${encodeRfc3986(bucket)}/${encodedKey}`;
    const payloadHash = sha256Hex("");

    const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
    const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
    const canonicalRequest = [
      "DELETE",
      canonicalUri,
      "",
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n");

    const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, region);
    const kService = hmacSha256(kRegion, service);
    const kSigning = hmacSha256(kService, "aws4_request");
    const signature = crypto
      .createHmac("sha256", kSigning)
      .update(stringToSign, "utf8")
      .digest("hex");

    const authHeader = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    try {
      const res = await fetch(`https://${host}${canonicalUri}`, {
        method: "DELETE",
        headers: {
          Host: host,
          "x-amz-date": amzDate,
          "x-amz-content-sha256": payloadHash,
          Authorization: authHeader,
        },
      });
      if (res.ok || res.status === 204 || res.status === 404) {
        deleted += 1;
      }
    } catch {
      // ignore individual object deletion errors
    }
  }

  return deleted;
}

export interface R2StorageStats {
  configured: boolean;
  bucket: string;
  totalObjects: number;
  totalBytes: number;
  freeTierBytes: number;
  folders: {
    library: { count: number; bytes: number };
    updates: { count: number; bytes: number };
    ads: { count: number; bytes: number };
    map: { count: number; bytes: number };
    other: { count: number; bytes: number };
  };
}

/**
 * Lists objects in Cloudflare R2 via AWS SigV4 ListObjectsV2 to compute real live storage usage.
 */
export async function getR2BucketUsageStats(): Promise<R2StorageStats> {
  const accountId = process.env.R2_ACCOUNT_ID;
  const bucket = process.env.R2_BUCKET_NAME || "futian-library";
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;

  const stats: R2StorageStats = {
    configured: Boolean(accountId && accessKeyId && secretAccessKey),
    bucket,
    totalObjects: 0,
    totalBytes: 0,
    freeTierBytes: 10 * 1024 * 1024 * 1024, // 10 GB Cloudflare R2 free tier
    folders: {
      library: { count: 0, bytes: 0 },
      updates: { count: 0, bytes: 0 },
      ads: { count: 0, bytes: 0 },
      map: { count: 0, bytes: 0 },
      other: { count: 0, bytes: 0 },
    },
  };

  if (!accountId || !accessKeyId || !secretAccessKey) {
    return stats;
  }

  const host = `${accountId}.r2.cloudflarestorage.com`;
  const region = "auto";
  const service = "s3";
  let continuationToken: string | null = null;
  let pages = 0;

  while (pages < 10) {
    pages += 1;
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const canonicalUri = `/${encodeRfc3986(bucket)}`;
    const payloadHash = sha256Hex("");

    const queryPairs: [string, string][] = [["list-type", "2"]];
    if (continuationToken) {
      queryPairs.push(["continuation-token", continuationToken]);
    }
    const canonicalQuery = queryPairs
      .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
      .sort()
      .join("&");

    const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
    const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
    const canonicalRequest = [
      "GET",
      canonicalUri,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n");

    const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, region);
    const kService = hmacSha256(kRegion, service);
    const kSigning = hmacSha256(kService, "aws4_request");
    const signature = crypto
      .createHmac("sha256", kSigning)
      .update(stringToSign, "utf8")
      .digest("hex");

    const authHeader = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    try {
      const res = await fetch(`https://${host}${canonicalUri}?${canonicalQuery}`, {
        method: "GET",
        headers: {
          Host: host,
          "x-amz-date": amzDate,
          "x-amz-content-sha256": payloadHash,
          Authorization: authHeader,
        },
      });
      if (!res.ok) break;
      const xml = await res.text();

      const itemRegex = /<Contents>([\s\S]*?)<\/Contents>/g;
      let match: RegExpExecArray | null;
      while ((match = itemRegex.exec(xml)) !== null) {
        const block = match[1];
        const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(block);
        const sizeMatch = /<Size>(\d+)<\/Size>/.exec(block);
        const key = keyMatch ? keyMatch[1] : "";
        const size = sizeMatch ? Number(sizeMatch[1]) : 0;

        stats.totalObjects += 1;
        stats.totalBytes += size;

        if (key.startsWith("library/")) {
          stats.folders.library.count += 1;
          stats.folders.library.bytes += size;
        } else if (key.startsWith("updates/")) {
          stats.folders.updates.count += 1;
          stats.folders.updates.bytes += size;
        } else if (key.startsWith("ads/")) {
          stats.folders.ads.count += 1;
          stats.folders.ads.bytes += size;
        } else if (key.startsWith("map/")) {
          stats.folders.map.count += 1;
          stats.folders.map.bytes += size;
        } else {
          stats.folders.other.count += 1;
          stats.folders.other.bytes += size;
        }
      }

      const truncatedMatch = /<IsTruncated>true<\/IsTruncated>/.exec(xml);
      const tokenMatch = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml);
      if (truncatedMatch && tokenMatch?.[1]) {
        continuationToken = tokenMatch[1];
      } else {
        break;
      }
    } catch {
      break;
    }
  }

  return stats;
}
