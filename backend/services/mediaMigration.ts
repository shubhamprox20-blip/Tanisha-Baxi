import { createHash } from "node:crypto";
import path from "node:path";
import sharp from "sharp";
import { cloudflareConfigured } from "../config/env.js";
import { execute, query } from "../db/pool.js";
import { invalidateCache } from "../utils/responseCache.js";
import {
  buildMediaUrl,
  extractCloudflareKey,
  getCloudflareMedia,
  isWebpBuffer,
  objectExistsInCloudflare,
  putBufferToCloudflareAtKey,
  type MediaFolder,
} from "./cloudflare.js";

const MAX_REMOTE_IMAGE_BYTES = 25 * 1024 * 1024;
const REMOTE_FETCH_TIMEOUT_MS = 25_000;
const UUID_STEM_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface MediaMigrationReport {
  configured: boolean;
  running: boolean;
  startedAt: string;
  finishedAt: string | null;
  totalExternalUrls: number;
  migratedCount: number;
  reusedCount: number;
  alreadyCloudflareWebpCount: number;
  failedCount: number;
  updatedProducts: number;
  heroMigrated: boolean;
  originalBytesTotal: number;
  webpBytesTotal: number;
  failures: Array<{ url: string; reason: string }>;
  message: string;
}

let inFlightMigration: Promise<MediaMigrationReport> | null = null;
let lastReport: MediaMigrationReport = {
  configured: cloudflareConfigured,
  running: false,
  startedAt: "",
  finishedAt: null,
  totalExternalUrls: 0,
  migratedCount: 0,
  reusedCount: 0,
  alreadyCloudflareWebpCount: 0,
  failedCount: 0,
  updatedProducts: 0,
  heroMigrated: false,
  originalBytesTotal: 0,
  webpBytesTotal: 0,
  failures: [],
  message: cloudflareConfigured
    ? "Ready to migrate external images to Cloudflare WebP."
    : "Cloudflare R2 credentials are not set yet.",
};

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  // IPv4 literal check
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [, aStr, bStr] = ipv4;
    const a = Number(aStr);
    const b = Number(bStr);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

function parseSafeHttpsUrl(raw: string): URL | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:") return null;
    if (isPrivateOrBlockedHost(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

function buildDeterministicWebpKey(
  sourceUrl: string,
  folder: MediaFolder,
): string {
  const parsed = new URL(sourceUrl);
  const rawBase = path.posix.basename(parsed.pathname) || "image";
  const ext = path.posix.extname(rawBase);
  const rawStem = ext ? rawBase.slice(0, -ext.length) : rawBase;
  const safeStem =
    rawStem.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "image";

  if (UUID_STEM_RE.test(safeStem)) {
    return `${folder}/${safeStem.toLowerCase()}.webp`;
  }

  const shortHash = createHash("sha256")
    .update(sourceUrl)
    .digest("hex")
    .slice(0, 8);
  return `${folder}/${safeStem.slice(0, 64)}-${shortHash}.webp`;
}

async function readStreamToBuffer(
  stream: NodeJS.ReadableStream,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function fetchRemoteBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url, {
    method: "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS),
    headers: {
      Accept:
        "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.9,*/*;q=0.8",
      "User-Agent": "TaneshaBaxi-MediaSync/1.0",
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching source image`);
  }

  const contentLengthHeader = res.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > MAX_REMOTE_IMAGE_BYTES) {
      throw new Error(
        `Image exceeds ${Math.round(MAX_REMOTE_IMAGE_BYTES / (1024 * 1024))} MB limit`,
      );
    }
  }

  const ab = await res.arrayBuffer();
  if (ab.byteLength === 0) {
    throw new Error("Empty image response");
  }
  if (ab.byteLength > MAX_REMOTE_IMAGE_BYTES) {
    throw new Error(
      `Image exceeds ${Math.round(MAX_REMOTE_IMAGE_BYTES / (1024 * 1024))} MB limit`,
    );
  }
  return Buffer.from(ab);
}

async function convertBufferToWebp(rawBuffer: Buffer): Promise<Buffer> {
  const meta = await sharp(rawBuffer, { animated: true }).metadata();
  const isAnimated = (meta.pages ?? 1) > 1;
  const webpBuffer = await sharp(rawBuffer, { animated: isAnimated })
    .rotate()
    .webp({ quality: 84, effort: 4 })
    .toBuffer();

  if (!isWebpBuffer(webpBuffer)) {
    throw new Error("Encoded output did not produce valid WebP bytes");
  }
  return webpBuffer;
}

interface MigratedEntryResult {
  targetUrl: string;
  reused: boolean;
  originalBytes: number;
  webpBytes: number;
}

async function migrateSingleEntry(
  rawEntry: string,
  folder: MediaFolder,
): Promise<MigratedEntryResult> {
  const trimmed = rawEntry.trim();
  const existingKey = extractCloudflareKey(trimmed);

  // Case A: Already stored in Cloudflare R2
  if (existingKey) {
    if (existingKey.toLowerCase().endsWith(".webp")) {
      return {
        targetUrl: buildMediaUrl(existingKey),
        reused: true,
        originalBytes: 0,
        webpBytes: 0,
      };
    }

    // Legacy non-WebP object in R2: convert to .webp alongside the same stem
    const ext = path.posix.extname(existingKey);
    const webpKey = `${ext ? existingKey.slice(0, -ext.length) : existingKey}.webp`;
    if (await objectExistsInCloudflare(webpKey)) {
      return {
        targetUrl: buildMediaUrl(webpKey),
        reused: true,
        originalBytes: 0,
        webpBytes: 0,
      };
    }

    const media = await getCloudflareMedia(existingKey);
    if (!media) {
      throw new Error(`Cloudflare R2 object not found: ${existingKey}`);
    }
    const rawBuffer = Buffer.isBuffer(media.body)
      ? media.body
      : await readStreamToBuffer(media.body);
    const webpBuffer = await convertBufferToWebp(rawBuffer);
    const targetUrl = await putBufferToCloudflareAtKey(
      webpKey,
      webpBuffer,
      "image/webp",
    );
    return {
      targetUrl,
      reused: false,
      originalBytes: rawBuffer.length,
      webpBytes: webpBuffer.length,
    };
  }

  // Case B: External HTTPS URL (e.g., raw.githubusercontent.com)
  const parsed = parseSafeHttpsUrl(trimmed);
  if (!parsed) {
    throw new Error("Skipped non-HTTPS or disallowed URL");
  }

  const targetKey = buildDeterministicWebpKey(parsed.toString(), folder);
  if (await objectExistsInCloudflare(targetKey)) {
    return {
      targetUrl: buildMediaUrl(targetKey),
      reused: true,
      originalBytes: 0,
      webpBytes: 0,
    };
  }

  const rawBuffer = await fetchRemoteBuffer(parsed.toString());
  const webpBuffer = await convertBufferToWebp(rawBuffer);
  const targetUrl = await putBufferToCloudflareAtKey(
    targetKey,
    webpBuffer,
    "image/webp",
  );

  return {
    targetUrl,
    reused: false,
    originalBytes: rawBuffer.length,
    webpBytes: webpBuffer.length,
  };
}

function isMigratedCandidate(entry: string): boolean {
  const trimmed = entry.trim();
  if (!trimmed) return false;
  const r2Key = extractCloudflareKey(trimmed);
  if (r2Key) {
    return !r2Key.toLowerCase().endsWith(".webp");
  }
  return /^https:\/\//i.test(trimmed);
}

export function getMediaMigrationStatus(): MediaMigrationReport {
  return { ...lastReport, configured: cloudflareConfigured };
}

/**
 * Download external product images (e.g. GitHub raw URLs), convert them to WebP
 * preserving their original aspect ratio & framing, upload them to Cloudflare R2,
 * and update product rows to fetch directly from Cloudflare R2.
 */
export async function migrateExternalImagesToCloudflareWebp(options?: {
  includeHero?: boolean;
  concurrency?: number;
}): Promise<MediaMigrationReport> {
  if (inFlightMigration) {
    return inFlightMigration;
  }

  if (!cloudflareConfigured) {
    lastReport = {
      configured: false,
      running: false,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      totalExternalUrls: 0,
      migratedCount: 0,
      reusedCount: 0,
      alreadyCloudflareWebpCount: 0,
      failedCount: 0,
      updatedProducts: 0,
      heroMigrated: false,
      originalBytesTotal: 0,
      webpBytesTotal: 0,
      failures: [],
      message:
        "Cloudflare R2 credentials are not configured. Set CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_R2_ACCESS_KEY_ID, CLOUDFLARE_R2_SECRET_ACCESS_KEY, and CLOUDFLARE_R2_BUCKET in Secrets first.",
    };
    return lastReport;
  }

  const startedAt = new Date().toISOString();
  const includeHero = Boolean(options?.includeHero);
  const concurrency = Math.max(1, Math.min(8, options?.concurrency ?? 5));

  inFlightMigration = (async (): Promise<MediaMigrationReport> => {
    lastReport = {
      ...lastReport,
      configured: true,
      running: true,
      startedAt,
      finishedAt: null,
      failures: [],
      message: "Migrating product images to Cloudflare R2 WebP…",
    };

    try {
      const products = await query<{ id: number; name: string; img: string }>(
        "SELECT id, name, img FROM products ORDER BY id ASC",
      );

      const candidateSet = new Set<string>();
      let alreadyCloudflareWebpCount = 0;

      for (const p of products) {
        for (const rawPart of (p.img ?? "").split(",")) {
          const part = rawPart.trim();
          if (!part) continue;
          const r2Key = extractCloudflareKey(part);
          if (r2Key && r2Key.toLowerCase().endsWith(".webp")) {
            alreadyCloudflareWebpCount += 1;
            continue;
          }
          if (isMigratedCandidate(part)) {
            candidateSet.add(part);
          }
        }
      }

      const candidates = Array.from(candidateSet);
      const urlMap = new Map<string, string>();
      const failures: Array<{ url: string; reason: string }> = [];
      let migratedCount = 0;
      let reusedCount = 0;
      let originalBytesTotal = 0;
      let webpBytesTotal = 0;

      let cursor = 0;
      const worker = async () => {
        while (true) {
          const idx = cursor++;
          if (idx >= candidates.length) break;
          const sourceUrl = candidates[idx];
          try {
            const res = await migrateSingleEntry(sourceUrl, "products");
            urlMap.set(sourceUrl, res.targetUrl);
            if (res.reused) {
              reusedCount += 1;
            } else {
              migratedCount += 1;
              originalBytesTotal += res.originalBytes;
              webpBytesTotal += res.webpBytes;
            }
          } catch (err) {
            failures.push({
              url: sourceUrl,
              reason: (err as Error).message || "Migration failed",
            });
          }
        }
      };

      await Promise.all(
        Array.from(
          { length: Math.min(concurrency, Math.max(1, candidates.length)) },
          () => worker(),
        ),
      );

      let updatedProducts = 0;
      for (const p of products) {
        const parts = (p.img ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (parts.length === 0) continue;

        let changed = false;
        const nextParts = parts.map((part) => {
          const mapped = urlMap.get(part);
          if (mapped && mapped !== part) {
            changed = true;
            return mapped;
          }
          return part;
        });

        if (changed) {
          await execute("UPDATE products SET img = $1 WHERE id = $2", [
            nextParts.join(","),
            p.id,
          ]);
          updatedProducts += 1;
        }
      }

      if (updatedProducts > 0) {
        invalidateCache("products:");
      }

      let heroMigrated = false;
      if (includeHero) {
        const heroRows = await query<{ hero_image_url: string | null }>(
          "SELECT hero_image_url FROM site_settings WHERE id = 1",
        );
        const heroUrl = heroRows[0]?.hero_image_url?.trim() ?? "";
        if (heroUrl && isMigratedCandidate(heroUrl)) {
          try {
            const heroRes = await migrateSingleEntry(heroUrl, "hero");
            if (heroRes.targetUrl !== heroUrl) {
              await execute(
                `UPDATE site_settings
                    SET hero_image_url = $1,
                        updated_at = CURRENT_TIMESTAMP
                  WHERE id = 1`,
                [heroRes.targetUrl],
              );
              invalidateCache("hero:");
              heroMigrated = true;
              if (!heroRes.reused) {
                migratedCount += 1;
                originalBytesTotal += heroRes.originalBytes;
                webpBytesTotal += heroRes.webpBytes;
              } else {
                reusedCount += 1;
              }
            }
          } catch (err) {
            failures.push({
              url: heroUrl,
              reason: (err as Error).message || "Hero migration failed",
            });
          }
        }
      }

      const message =
        candidates.length === 0 && !heroMigrated
          ? "All product images are already stored as WebP on Cloudflare R2."
          : `Migrated ${migratedCount} new WebP image${migratedCount === 1 ? "" : "s"} (${reusedCount} reused from R2) across ${updatedProducts} product${updatedProducts === 1 ? "" : "s"}${failures.length > 0 ? ` (${failures.length} failed)` : ""}.`;

      lastReport = {
        configured: true,
        running: false,
        startedAt,
        finishedAt: new Date().toISOString(),
        totalExternalUrls: candidates.length,
        migratedCount,
        reusedCount,
        alreadyCloudflareWebpCount,
        failedCount: failures.length,
        updatedProducts,
        heroMigrated,
        originalBytesTotal,
        webpBytesTotal,
        failures,
        message,
      };
      return lastReport;
    } catch (err) {
      const msg = (err as Error).message || "Unexpected migration error";
      lastReport = {
        ...lastReport,
        configured: true,
        running: false,
        finishedAt: new Date().toISOString(),
        message: msg,
      };
      throw err;
    } finally {
      inFlightMigration = null;
    }
  })();

  return inFlightMigration;
}
