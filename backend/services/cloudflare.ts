import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { cloudflareConfigured, env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

export type MediaFolder = "products" | "hero" | "about";

export interface StoredMediaObject {
  key: string;
  url: string;
  size: number;
  lastModified: string;
}

export interface FetchedMediaObject {
  body: Buffer | Readable;
  mime: string;
  etag?: string;
  contentLength?: number;
}

const ALLOWED_EXT_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
};

const MAX_LOCAL_UPLOADS = 200;
const localUploads = new Map<
  string,
  { buffer: Buffer; mime: string; etag: string; createdAt: string }
>();

const MAX_HOT_MEDIA_ITEMS = 40;
const MAX_HOT_MEDIA_BYTES = 2 * 1024 * 1024; // 2 MB
const hotMediaCache = new Map<
  string,
  { buffer: Buffer; mime: string; etag?: string }
>();

function cacheHotMedia(
  key: string,
  entry: { buffer: Buffer; mime: string; etag?: string },
): void {
  if (entry.buffer.length > MAX_HOT_MEDIA_BYTES) return;
  if (hotMediaCache.has(key)) hotMediaCache.delete(key);
  while (hotMediaCache.size >= MAX_HOT_MEDIA_ITEMS) {
    const oldest = hotMediaCache.keys().next().value;
    if (!oldest) break;
    hotMediaCache.delete(oldest);
  }
  hotMediaCache.set(key, entry);
}

let cachedClient: S3Client | null = null;
let cachedPublicBase: string | null | undefined;

function getValidatedPublicBase(): string | null {
  if (cachedPublicBase !== undefined) return cachedPublicBase;
  const raw = env.cloudflare.publicUrl;
  if (!raw) {
    cachedPublicBase = null;
    return null;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") {
      console.warn(
        "[cloudflare] CLOUDFLARE_R2_PUBLIC_URL must use https:// — falling back to /api/media proxy.",
      );
      cachedPublicBase = null;
      return null;
    }
    // Strip trailing slash and any query/hash.
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    cachedPublicBase = `${parsed.origin}${cleanPath}`;
    return cachedPublicBase;
  } catch {
    console.warn(
      "[cloudflare] Invalid CLOUDFLARE_R2_PUBLIC_URL — falling back to /api/media proxy.",
    );
    cachedPublicBase = null;
    return null;
  }
}

function getR2Client(): S3Client | null {
  if (!cloudflareConfigured) return null;
  if (cachedClient) return cachedClient;

  const { accountId, accessKeyId, secretAccessKey } = env.cloudflare;
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(accountId)) {
    throw new Error("Invalid CLOUDFLARE_ACCOUNT_ID format.");
  }

  cachedClient = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
    // Avoid default AWS SDK v3 flexible checksum headers rejected by Cloudflare R2.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

  return cachedClient;
}

/**
 * Inspect magic bytes so spoofed HTML/SVG/scripts with an image extension are rejected.
 * Returns the canonical extension and MIME type derived from the actual bytes.
 */
function detectImageType(buffer: Buffer): { ext: string; mime: string } | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: "png", mime: "image/png" };
  }

  // GIF: GIF87a / GIF89a
  const gifSig = buffer.subarray(0, 6).toString("ascii");
  if (gifSig === "GIF87a" || gifSig === "GIF89a") {
    return { ext: "gif", mime: "image/gif" };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { ext: "webp", mime: "image/webp" };
  }

  // AVIF / ISOBMFF: ....ftyp(avif|avis|mif1|msf1)
  if (buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii");
    if (
      brand === "avif" ||
      brand === "avis" ||
      brand === "mif1" ||
      brand === "msf1"
    ) {
      return { ext: "avif", mime: "image/avif" };
    }
  }

  return null;
}

/** Verify actual magic bytes belong to a valid WebP container (RIFF....WEBP). */
export function isWebpBuffer(buffer: Buffer): boolean {
  return detectImageType(buffer)?.ext === "webp";
}

/**
 * Strictly validate an R2 object key so only safe image paths are ever accessed.
 * Prevents path traversal, backslash tricks, null bytes, and non-image content types.
 */
export function sanitizeMediaKey(
  rawKey: string,
): { key: string; mime: string } | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawKey);
  } catch {
    return null;
  }

  if (!decoded || decoded.includes("\0") || decoded.includes("\\")) return null;
  const trimmed = decoded.replace(/^\/+/, "");
  const segments = trimmed.split("/");
  if (segments.length === 0 || segments.length > 4) return null;

  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || seg.length > 160) return null;
    if (!/^[a-zA-Z0-9._ -]+$/.test(seg)) return null;
  }

  const fileName = segments[segments.length - 1];
  const ext = fileName.includes(".")
    ? fileName.split(".").pop()!.toLowerCase()
    : "";
  const mime = ALLOWED_EXT_MIME[ext];
  if (!mime) return null;

  return { key: segments.join("/"), mime };
}

function encodeKeyForUrl(key: string): string {
  return key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/** Build the public fetch URL for an object key stored in Cloudflare R2 (or local fallback). */
export function buildMediaUrl(key: string): string {
  const encoded = encodeKeyForUrl(key);
  const publicBase = cloudflareConfigured ? getValidatedPublicBase() : null;
  if (publicBase) {
    return `${publicBase}/${encoded}`;
  }
  return `/api/media/${encoded}`;
}

/**
 * Extract the validated R2 object key from a stored URL if it belongs to our media store.
 * Returns null for bundled `/assets/...` files, swatches, or third-party URLs.
 */
export function extractCloudflareKey(imageUrl: string): string | null {
  const trimmed = imageUrl.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("/api/media/")) {
    return sanitizeMediaKey(trimmed.slice("/api/media/".length))?.key ?? null;
  }

  if (trimmed.startsWith("/uploads/")) {
    return sanitizeMediaKey(trimmed.slice("/uploads/".length))?.key ?? null;
  }

  const publicBase = getValidatedPublicBase();
  if (publicBase && trimmed.startsWith(`${publicBase}/`)) {
    const rest = trimmed.slice(publicBase.length + 1).split(/[?#]/)[0];
    return sanitizeMediaKey(rest)?.key ?? null;
  }

  return null;
}

/**
 * Resolve a single stored image value into a fast fetch URL.
 * If `CLOUDFLARE_R2_PUBLIC_URL` is configured, relative `/api/media/...` paths are
 * automatically promoted to direct Cloudflare CDN URLs so existing products benefit immediately.
 */
export function resolveStoredImageUrl(entry: string): string {
  const trimmed = entry.trim();
  if (!trimmed) return trimmed;
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return "";

  if (cloudflareConfigured) {
    const publicBase = getValidatedPublicBase();
    if (publicBase) {
      if (trimmed.startsWith("/api/media/")) {
        const clean = sanitizeMediaKey(trimmed.slice("/api/media/".length));
        if (clean) return `${publicBase}/${encodeKeyForUrl(clean.key)}`;
      }
      if (trimmed.startsWith("/uploads/")) {
        const clean = sanitizeMediaKey(trimmed.slice("/uploads/".length));
        if (clean) return `${publicBase}/${encodeKeyForUrl(clean.key)}`;
      }
      // Bare R2 keys stored directly like "products/gown.webp", "hero/banner.jpg", or "about/brand.webp"
      if (
        trimmed.startsWith("products/") ||
        trimmed.startsWith("hero/") ||
        trimmed.startsWith("about/")
      ) {
        const clean = sanitizeMediaKey(trimmed);
        if (clean) return `${publicBase}/${encodeKeyForUrl(clean.key)}`;
      }
    } else if (
      trimmed.startsWith("products/") ||
      trimmed.startsWith("hero/") ||
      trimmed.startsWith("about/")
    ) {
      const clean = sanitizeMediaKey(trimmed);
      if (clean) return `/api/media/${encodeKeyForUrl(clean.key)}`;
    }
  }

  return trimmed;
}

/** Resolve a comma-separated product `img` column value. */
export function resolveProductImgField(img: string): string {
  if (!img) return img;
  return img
    .split(",")
    .map((part) => resolveStoredImageUrl(part))
    .filter(Boolean)
    .join(",");
}

/**
 * Upload an image buffer to Cloudflare R2 (or bounded in-memory preview storage if unset).
 * Returns the public Cloudflare CDN URL (when CLOUDFLARE_R2_PUBLIC_URL is set) or `/api/media/...`.
 */
export async function uploadToCloudflare(
  buffer: Buffer,
  originalName: string,
  folder: MediaFolder = "products",
): Promise<{
  url: string;
  key: string;
  storage: "cloudflare-r2" | "local-preview";
}> {
  const detected = detectImageType(buffer);
  if (!detected) {
    throw ApiError.badRequest(
      "Unsupported or invalid image file. Please upload a valid JPG, PNG, WebP, GIF, or AVIF image.",
    );
  }

  // Keep user's explicit `.jpeg` check harmless; always use canonical verified ext + mime.
  const rawExt = originalName.split(".").pop()?.toLowerCase() ?? "";
  if (rawExt && !ALLOWED_EXT_MIME[rawExt]) {
    throw ApiError.badRequest(
      "Unsupported image extension. Use JPG, PNG, WebP, GIF, or AVIF.",
    );
  }

  const fileName = `${randomUUID()}.${detected.ext}`;
  const key = `${folder}/${fileName}`;
  const client = getR2Client();

  if (!client) {
    // Bounded FIFO eviction so preview memory never grows unbounded.
    if (localUploads.size >= MAX_LOCAL_UPLOADS) {
      const oldestKey = localUploads.keys().next().value;
      if (oldestKey) localUploads.delete(oldestKey);
    }
    localUploads.set(key, {
      buffer,
      mime: detected.mime,
      etag: `"local-${fileName}"`,
      createdAt: new Date().toISOString(),
    });
    return {
      url: `/api/media/${key}`,
      key,
      storage: "local-preview",
    };
  }

  try {
    await client.send(
      new PutObjectCommand({
        Bucket: env.cloudflare.bucket,
        Key: key,
        Body: buffer,
        ContentType: detected.mime,
        CacheControl: "public, max-age=31536000, immutable",
      }),
    );
  } catch (err) {
    console.error("[cloudflare] R2 upload failed:", (err as Error).message);
    throw new ApiError(
      502,
      "Cloudflare R2 upload failed. Please check your R2 bucket credentials and permissions.",
    );
  }

  cacheHotMedia(key, { buffer, mime: detected.mime });

  return {
    url: buildMediaUrl(key),
    key,
    storage: "cloudflare-r2",
  };
}

/** Check whether an object key already exists in the configured Cloudflare R2 bucket. */
export async function objectExistsInCloudflare(
  rawKey: string,
): Promise<boolean> {
  const clean = sanitizeMediaKey(rawKey);
  if (!clean) return false;
  const client = getR2Client();
  if (!client) return false;

  try {
    await client.send(
      new HeadObjectCommand({
        Bucket: env.cloudflare.bucket,
        Key: clean.key,
      }),
    );
    return true;
  } catch (err) {
    const status = (
      err as { $metadata?: { httpStatusCode?: number }; name?: string }
    )?.$metadata?.httpStatusCode;
    const name = (err as { name?: string })?.name;
    if (status === 404 || name === "NotFound" || name === "NoSuchKey") {
      return false;
    }
    throw err;
  }
}

/**
 * Upload a validated image buffer to a deterministic Cloudflare R2 key.
 * Requires real Cloudflare R2 configuration so persistent DB URLs never point to ephemeral memory.
 */
export async function putBufferToCloudflareAtKey(
  rawKey: string,
  buffer: Buffer,
  mime: string,
): Promise<string> {
  const clean = sanitizeMediaKey(rawKey);
  if (!clean) {
    throw ApiError.badRequest("Invalid Cloudflare R2 target key.");
  }
  const client = getR2Client();
  if (!client) {
    throw new ApiError(
      422,
      "Cloudflare R2 credentials are not configured. Set CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_R2_ACCESS_KEY_ID, CLOUDFLARE_R2_SECRET_ACCESS_KEY, and CLOUDFLARE_R2_BUCKET.",
    );
  }

  await client.send(
    new PutObjectCommand({
      Bucket: env.cloudflare.bucket,
      Key: clean.key,
      Body: buffer,
      ContentType: mime,
      CacheControl: "public, max-age=31536000, immutable",
    }),
  );

  cacheHotMedia(clean.key, { buffer, mime });
  return buildMediaUrl(clean.key);
}

/**
 * Fetch an image object from Cloudflare R2 (or local in-memory preview storage).
 * Returns null if the key is invalid or the object does not exist.
 */
export async function getCloudflareMedia(
  rawKey: string,
): Promise<FetchedMediaObject | null> {
  const clean = sanitizeMediaKey(rawKey);
  if (!clean) return null;

  const client = getR2Client();
  if (!client) {
    // Support both "products/uuid.jpg" and legacy bare "uuid.jpg" lookups.
    const hit =
      localUploads.get(clean.key) ??
      localUploads.get(`products/${clean.key}`) ??
      localUploads.get(`hero/${clean.key}`);
    if (!hit) return null;
    return {
      body: hit.buffer,
      mime: hit.mime,
      etag: hit.etag,
      contentLength: hit.buffer.length,
    };
  }

  const hot = hotMediaCache.get(clean.key);
  if (hot) {
    // Refresh LRU order.
    hotMediaCache.delete(clean.key);
    hotMediaCache.set(clean.key, hot);
    return {
      body: hot.buffer,
      mime: hot.mime,
      etag: hot.etag,
      contentLength: hot.buffer.length,
    };
  }

  try {
    const result = await client.send(
      new GetObjectCommand({
        Bucket: env.cloudflare.bucket,
        Key: clean.key,
      }),
    );
    if (!result.Body) return null;

    // Buffer modest image objects (<= 2MB) into RAM cache for <1ms repeat loads.
    if (
      typeof result.ContentLength === "number" &&
      result.ContentLength > 0 &&
      result.ContentLength <= MAX_HOT_MEDIA_BYTES &&
      typeof (
        result.Body as { transformToByteArray?: () => Promise<Uint8Array> }
      ).transformToByteArray === "function"
    ) {
      const bytes = await (
        result.Body as { transformToByteArray: () => Promise<Uint8Array> }
      ).transformToByteArray();
      const buffer = Buffer.from(bytes);
      cacheHotMedia(clean.key, { buffer, mime: clean.mime, etag: result.ETag });
      return {
        body: buffer,
        mime: clean.mime,
        etag: result.ETag,
        contentLength: buffer.length,
      };
    }

    // In Node.js AWS SDK v3, result.Body is a Readable stream (IncomingMessage).
    const bodyStream = result.Body as unknown as Readable;
    return {
      body: bodyStream,
      // Always serve the allowlisted MIME derived from the validated image extension.
      mime: clean.mime,
      etag: result.ETag,
      contentLength: result.ContentLength,
    };
  } catch (err) {
    const status = (
      err as { $metadata?: { httpStatusCode?: number }; name?: string }
    )?.$metadata?.httpStatusCode;
    const name = (err as { name?: string })?.name;
    if (status === 404 || name === "NoSuchKey" || name === "NotFound") {
      return null;
    }
    console.error("[cloudflare] R2 fetch failed:", (err as Error).message);
    throw new ApiError(502, "Failed to fetch image from Cloudflare R2.");
  }
}

/**
 * List image objects currently stored in Cloudflare R2 (or local preview memory).
 * Admin-only helper for picking existing bucket images inside the Inventory panel.
 */
export async function listCloudflareMedia(
  prefix?: string,
  maxKeys = 100,
): Promise<{
  configured: boolean;
  items: StoredMediaObject[];
}> {
  const safeMax = Math.max(1, Math.min(200, maxKeys));
  const cleanPrefix =
    prefix && (prefix === "products/" || prefix === "hero/")
      ? prefix
      : undefined;

  const client = getR2Client();
  if (!client) {
    const items: StoredMediaObject[] = [];
    for (const [key, entry] of localUploads.entries()) {
      if (cleanPrefix && !key.startsWith(cleanPrefix)) continue;
      items.push({
        key,
        url: buildMediaUrl(key),
        size: entry.buffer.length,
        lastModified: entry.createdAt,
      });
    }
    items.sort((a, b) => b.lastModified.localeCompare(a.lastModified));
    return { configured: false, items: items.slice(0, safeMax) };
  }

  try {
    const result = await client.send(
      new ListObjectsV2Command({
        Bucket: env.cloudflare.bucket,
        Prefix: cleanPrefix,
        MaxKeys: safeMax,
      }),
    );

    const items: StoredMediaObject[] = [];
    for (const obj of result.Contents ?? []) {
      if (!obj.Key) continue;
      const clean = sanitizeMediaKey(obj.Key);
      if (!clean) continue;
      items.push({
        key: clean.key,
        url: buildMediaUrl(clean.key),
        size: obj.Size ?? 0,
        lastModified: obj.LastModified ? obj.LastModified.toISOString() : "",
      });
    }

    items.sort((a, b) => b.lastModified.localeCompare(a.lastModified));
    return { configured: true, items };
  } catch (err) {
    console.error("[cloudflare] R2 list failed:", (err as Error).message);
    throw new ApiError(
      502,
      "Unable to list images from Cloudflare R2. Please verify your R2 bucket credentials.",
    );
  }
}

/**
 * Best-effort deletion of an image object from Cloudflare R2 (or local preview memory).
 * Safely ignores bundled `/assets/...` or external third-party URLs.
 */
export async function deleteFromCloudflare(imageUrl: string): Promise<void> {
  const key = extractCloudflareKey(imageUrl);
  if (!key) return;

  hotMediaCache.delete(key);

  const client = getR2Client();
  if (!client) {
    localUploads.delete(key);
    return;
  }

  try {
    await client.send(
      new DeleteObjectCommand({
        Bucket: env.cloudflare.bucket,
        Key: key,
      }),
    );
  } catch (err) {
    console.warn("[cloudflare] R2 delete skipped:", (err as Error).message);
  }
}
