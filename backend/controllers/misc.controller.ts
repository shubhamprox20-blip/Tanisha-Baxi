import type { Request, Response } from "express";
import { execute, isMemoryMode, query } from "../db/pool.js";
import { ApiError } from "../utils/ApiError.js";
import {
  deleteFromCloudflare,
  getCloudflareMedia,
  isWebpBuffer,
  listCloudflareMedia,
  resolveStoredImageUrl,
  uploadToCloudflare,
} from "../services/cloudflare.js";
import {
  getMediaMigrationStatus,
  migrateExternalImagesToCloudflareWebp,
} from "../services/mediaMigration.js";
import {
  getCached,
  invalidateCache,
  setCached,
} from "../utils/responseCache.js";

function isWebpOnlyRequested(req: Request): boolean {
  const raw = (req.body as { webp_only?: unknown } | undefined)?.webp_only;
  return raw === "true" || raw === "1" || raw === true;
}

export async function createAppointment(
  req: Request,
  res: Response,
): Promise<void> {
  const { client_name, consultation_type, appointment_date } = req.body as {
    client_name: string;
    consultation_type: string;
    appointment_date: string;
  };
  await execute(
    "INSERT INTO appointments (client_name, consultation_type, appointment_date) VALUES ($1, $2, $3)",
    [client_name, consultation_type, appointment_date],
  );
  res.json({
    status: "success",
    message: `Appointment booked for ${client_name}.`,
  });
}

export async function subscribeNewsletter(
  req: Request,
  res: Response,
): Promise<void> {
  const { email } = req.body as { email: string };
  await execute(
    "INSERT INTO newsletter_subscribers (email) VALUES ($1) ON CONFLICT (email) DO NOTHING",
    [email],
  );
  res.json({
    status: "success",
    message: "Thank you for subscribing to Tanesha Baxi news.",
  });
}

/**
 * Look up an order by its public display id (e.g. "#TXN-1005") and email.
 * Public ids are the DB id + 1000, matching the storefront's formatting.
 */
export async function trackOrder(req: Request, res: Response): Promise<void> {
  const { order_id, email } = req.body as { order_id: string; email: string };

  const digits = order_id.replace(/\D/g, "");
  if (!digits) throw ApiError.badRequest("Invalid Order ID format.");
  let dbId = Number(digits);
  if (dbId >= 1000) dbId -= 1000;

  const rows = await query(
    `SELECT o.id, o.amount, o.currency, o.status, o.created_at AS ordered_at,
            STRING_AGG(oi.product_name, ', ') AS product_name
       FROM orders o
       LEFT JOIN order_items oi ON oi.order_id = o.id
      WHERE o.id = $1 AND LOWER(o.client_email) = LOWER($2)
      GROUP BY o.id`,
    [dbId, email],
  );

  if (rows.length === 0) {
    throw ApiError.notFound(
      "No order found matching the provided ID and email.",
    );
  }
  res.json({ status: "success", data: rows[0] });
}

/** Upload a buffered product image to Cloudflare R2 and return its public URL. */
export async function uploadFile(req: Request, res: Response): Promise<void> {
  if (!req.file) throw ApiError.badRequest("No file uploaded");
  if (isWebpOnlyRequested(req) && !isWebpBuffer(req.file.buffer)) {
    throw ApiError.badRequest("Auto-WebP mode requires a valid WebP image.");
  }

  const uploaded = await uploadToCloudflare(
    req.file.buffer,
    req.file.originalname,
    "products",
  );

  res.json({
    status: "success",
    url: uploaded.url,
    key: uploaded.key,
    storage: uploaded.storage,
  });
}

/** Upload multiple buffered product images to Cloudflare R2 and return their ordered URLs. */
export async function uploadMultipleFiles(
  req: Request,
  res: Response,
): Promise<void> {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (files.length === 0) throw ApiError.badRequest("No files uploaded");
  if (
    isWebpOnlyRequested(req) &&
    files.some((file) => !isWebpBuffer(file.buffer))
  ) {
    throw ApiError.badRequest(
      "Auto-WebP mode requires all uploaded files to be valid WebP images.",
    );
  }

  const results = await Promise.all(
    files.map((file) =>
      uploadToCloudflare(file.buffer, file.originalname, "products"),
    ),
  );

  res.json({
    status: "success",
    urls: results.map((r) => r.url),
    keys: results.map((r) => r.key),
    storage: results[0]?.storage ?? "local-preview",
  });
}

/** Upload a new homepage hero image to Cloudflare R2 and clean up the replaced object. */
export async function uploadHero(req: Request, res: Response): Promise<void> {
  if (!req.file) throw ApiError.badRequest("No file uploaded");
  if (isWebpOnlyRequested(req) && !isWebpBuffer(req.file.buffer)) {
    throw ApiError.badRequest("Auto-WebP mode requires a valid WebP image.");
  }

  const previousRows = await query<{ hero_image_url: string | null }>(
    "SELECT hero_image_url FROM site_settings WHERE id = 1",
  );
  const previousUrl = previousRows[0]?.hero_image_url ?? null;

  const uploaded = await uploadToCloudflare(
    req.file.buffer,
    req.file.originalname,
    "hero",
  );

  await execute(
    `UPDATE site_settings
     SET hero_image_url = $1,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`,
    [uploaded.url],
  );

  if (previousUrl && previousUrl !== uploaded.url) {
    void deleteFromCloudflare(previousUrl);
  }

  invalidateCache("hero:");
  res.json({
    status: "success",
    url: uploaded.url,
    key: uploaded.key,
    storage: uploaded.storage,
  });
}

interface HeroSettingsRow {
  hero_image_url: string | null;
  hero_title: string | null;
  hero_subtitle: string | null;
  hero_sublabel: string | null;
  hero_description: string | null;
  hero_cta_text: string | null;
  hero_text_align: string | null;
}

const DEFAULT_HERO = {
  hero_title: "BECOMING",
  hero_subtitle: "a better you",
  hero_sublabel: "Drop 1",
  hero_description:
    "Fluid demi-couture silhouettes crafted for effortless presence.",
  hero_cta_text: "Open collection →",
  hero_text_align: "left" as "left" | "right",
};

let heroColumnsEnsured = false;

async function ensureHeroColumns(): Promise<void> {
  if (heroColumnsEnsured || isMemoryMode()) return;
  try {
    await execute(
      `ALTER TABLE site_settings
         ADD COLUMN IF NOT EXISTS about_brand_image_url TEXT,
         ADD COLUMN IF NOT EXISTS about_founder_image_url TEXT,
         ADD COLUMN IF NOT EXISTS hero_title TEXT,
         ADD COLUMN IF NOT EXISTS hero_subtitle TEXT,
         ADD COLUMN IF NOT EXISTS hero_sublabel TEXT,
         ADD COLUMN IF NOT EXISTS hero_description TEXT,
         ADD COLUMN IF NOT EXISTS hero_cta_text TEXT,
         ADD COLUMN IF NOT EXISTS hero_text_align TEXT DEFAULT 'left'`,
    );
    await execute(
      "INSERT INTO site_settings (id, hero_image_url) VALUES (1, NULL) ON CONFLICT (id) DO NOTHING",
    );
    heroColumnsEnsured = true;
  } catch {
    // Allow fallback to read-only if column already exists or schema permissions restrict DDL
  }
}

type AboutImageTarget = "brand" | "founder";

function parseAboutTarget(raw: unknown): AboutImageTarget {
  const val = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (val === "brand" || val === "founder") return val;
  throw ApiError.badRequest(
    'Invalid target image slot. Expected "brand" or "founder".',
  );
}

interface AboutImagesRow {
  about_brand_image_url: string | null;
  about_founder_image_url: string | null;
}

export async function getAboutImages(
  _req: Request,
  res: Response,
): Promise<void> {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const cached = getCached<{
    brand_image_url: string | null;
    founder_image_url: string | null;
  }>("about:images");
  if (cached) {
    res.json({ status: "success", data: cached });
    return;
  }

  await ensureHeroColumns();
  const rows = await query<AboutImagesRow>(
    `SELECT about_brand_image_url, about_founder_image_url
       FROM site_settings
      WHERE id = 1`,
  );
  const row = rows[0];
  const data = {
    brand_image_url: row?.about_brand_image_url
      ? resolveStoredImageUrl(row.about_brand_image_url)
      : null,
    founder_image_url: row?.about_founder_image_url
      ? resolveStoredImageUrl(row.about_founder_image_url)
      : null,
  };
  setCached("about:images", data, 30_000);
  res.json({ status: "success", data });
}

export async function uploadAboutImage(
  req: Request,
  res: Response,
): Promise<void> {
  if (!req.file) throw ApiError.badRequest("No file uploaded");
  if (isWebpOnlyRequested(req) && !isWebpBuffer(req.file.buffer)) {
    throw ApiError.badRequest("Auto-WebP mode requires a valid WebP image.");
  }

  const target = parseAboutTarget((req.body as { target?: unknown })?.target);
  await ensureHeroColumns();

  const previousRows = await query<AboutImagesRow>(
    `SELECT about_brand_image_url, about_founder_image_url
       FROM site_settings
      WHERE id = 1`,
  );
  const previousUrl =
    target === "brand"
      ? (previousRows[0]?.about_brand_image_url ?? null)
      : (previousRows[0]?.about_founder_image_url ?? null);

  const uploaded = await uploadToCloudflare(
    req.file.buffer,
    req.file.originalname,
    "about",
  );

  if (target === "brand") {
    await execute(
      `UPDATE site_settings
          SET about_brand_image_url = $1,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = 1`,
      [uploaded.url],
    );
  } else {
    await execute(
      `UPDATE site_settings
          SET about_founder_image_url = $1,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = 1`,
      [uploaded.url],
    );
  }

  if (previousUrl && previousUrl !== uploaded.url) {
    void deleteFromCloudflare(previousUrl);
  }

  invalidateCache("about:");
  res.json({
    status: "success",
    target,
    url: resolveStoredImageUrl(uploaded.url),
    key: uploaded.key,
    storage: uploaded.storage,
  });
}

export async function resetAboutImage(
  req: Request,
  res: Response,
): Promise<void> {
  const target = parseAboutTarget(req.params.target);
  await ensureHeroColumns();

  const previousRows = await query<AboutImagesRow>(
    `SELECT about_brand_image_url, about_founder_image_url
       FROM site_settings
      WHERE id = 1`,
  );
  const previousUrl =
    target === "brand"
      ? (previousRows[0]?.about_brand_image_url ?? null)
      : (previousRows[0]?.about_founder_image_url ?? null);

  if (target === "brand") {
    await execute(
      `UPDATE site_settings
          SET about_brand_image_url = NULL,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = 1`,
    );
  } else {
    await execute(
      `UPDATE site_settings
          SET about_founder_image_url = NULL,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = 1`,
    );
  }

  if (previousUrl) {
    void deleteFromCloudflare(previousUrl);
  }

  invalidateCache("about:");
  res.json({
    status: "success",
    message: "Restored default image.",
    target,
  });
}

function formatHeroSettings(row?: Partial<HeroSettingsRow> | null) {
  const rawUrl = row?.hero_image_url ?? null;
  return {
    hero_image_url: rawUrl ? resolveStoredImageUrl(rawUrl) : null,
    hero_title:
      row?.hero_title !== null &&
      row?.hero_title !== undefined &&
      row.hero_title !== ""
        ? row.hero_title
        : DEFAULT_HERO.hero_title,
    hero_subtitle:
      row?.hero_subtitle !== null && row?.hero_subtitle !== undefined
        ? row.hero_subtitle
        : DEFAULT_HERO.hero_subtitle,
    hero_sublabel:
      row?.hero_sublabel !== null && row?.hero_sublabel !== undefined
        ? row.hero_sublabel
        : DEFAULT_HERO.hero_sublabel,
    hero_description:
      row?.hero_description !== null && row?.hero_description !== undefined
        ? row.hero_description
        : DEFAULT_HERO.hero_description,
    hero_cta_text:
      row?.hero_cta_text !== null &&
      row?.hero_cta_text !== undefined &&
      row.hero_cta_text !== ""
        ? row.hero_cta_text
        : DEFAULT_HERO.hero_cta_text,
    hero_text_align:
      row?.hero_text_align === "right" ? ("right" as const) : ("left" as const),
  };
}

export async function getHeroImage(
  _req: Request,
  res: Response,
): Promise<void> {
  res.setHeader(
    "Cache-Control",
    "public, max-age=30, stale-while-revalidate=120",
  );
  const cached =
    getCached<ReturnType<typeof formatHeroSettings>>("hero:settings");
  if (cached) {
    res.json({
      status: "success",
      url: cached.hero_image_url,
      settings: cached,
    });
    return;
  }

  await ensureHeroColumns();
  const rows = await query<HeroSettingsRow>(
    `SELECT hero_image_url, hero_title, hero_subtitle, hero_sublabel,
            hero_description, hero_cta_text, hero_text_align
       FROM site_settings
      WHERE id = 1`,
  );
  const settings = formatHeroSettings(rows[0]);
  setCached("hero:settings", settings, 30_000);

  res.json({
    status: "success",
    url: settings.hero_image_url,
    settings,
  });
}

/** Admin-only update for homepage hero headline, description, CTA, and text alignment. */
export async function updateHeroSettings(
  req: Request,
  res: Response,
): Promise<void> {
  await ensureHeroColumns();
  const body = req.body as {
    hero_title: string;
    hero_subtitle: string;
    hero_sublabel: string;
    hero_description: string;
    hero_cta_text: string;
    hero_text_align: "left" | "right";
  };

  await execute(
    `UPDATE site_settings
        SET hero_title = $1,
            hero_subtitle = $2,
            hero_sublabel = $3,
            hero_description = $4,
            hero_cta_text = $5,
            hero_text_align = $6,
            updated_at = CURRENT_TIMESTAMP
      WHERE id = 1`,
    [
      body.hero_title,
      body.hero_subtitle ?? "",
      body.hero_sublabel ?? "",
      body.hero_description ?? "",
      body.hero_cta_text || DEFAULT_HERO.hero_cta_text,
      body.hero_text_align === "right" ? "right" : "left",
    ],
  );

  const rows = await query<HeroSettingsRow>(
    `SELECT hero_image_url, hero_title, hero_subtitle, hero_sublabel,
            hero_description, hero_cta_text, hero_text_align
       FROM site_settings
      WHERE id = 1`,
  );

  invalidateCache("hero:");
  const formatted = formatHeroSettings(rows[0]);
  setCached("hero:settings", formatted, 30_000);

  res.json({
    status: "success",
    message: "Hero text updated successfully.",
    settings: formatted,
  });
}

/** Stream a stored image from Cloudflare R2 (or local preview memory) with strong caching. */
export async function serveMedia(req: Request, res: Response): Promise<void> {
  const rawKey =
    (req.params as Record<string, string | undefined>)[0] ??
    req.params.fileName ??
    "";
  const media = await getCloudflareMedia(rawKey);
  if (!media) {
    res.status(404).json({ status: "error", message: "Image not found" });
    return;
  }

  res.setHeader("Content-Type", media.mime);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  if (media.etag) {
    res.setHeader("ETag", media.etag);
    if (req.headers["if-none-match"] === media.etag) {
      if (!Buffer.isBuffer(media.body)) {
        media.body.destroy();
      }
      res.status(304).end();
      return;
    }
  }
  if (typeof media.contentLength === "number" && media.contentLength >= 0) {
    res.setHeader("Content-Length", String(media.contentLength));
  }

  if (Buffer.isBuffer(media.body)) {
    res.send(media.body);
    return;
  }

  media.body.on("error", () => {
    if (!res.headersSent) {
      res
        .status(502)
        .json({ status: "error", message: "Failed to stream image" });
    } else {
      res.end();
    }
  });
  media.body.pipe(res);
}

/** Admin-only listing of images stored in the connected Cloudflare R2 bucket. */
export async function listMedia(req: Request, res: Response): Promise<void> {
  const rawFolder =
    typeof req.query.folder === "string"
      ? req.query.folder.trim().toLowerCase()
      : "";
  const prefix =
    rawFolder === "products"
      ? "products/"
      : rawFolder === "hero"
        ? "hero/"
        : rawFolder === "about"
          ? "about/"
          : undefined;

  const result = await listCloudflareMedia(prefix, 100);
  res.json({
    status: "success",
    configured: result.configured,
    data: result.items,
  });
}

/** Admin-only status of external image → Cloudflare WebP migration. */
export async function getMediaMigrationStatusHandler(
  _req: Request,
  res: Response,
): Promise<void> {
  res.json({
    status: "success",
    data: getMediaMigrationStatus(),
  });
}

/** Admin-only trigger to fetch external product/hero images, convert to WebP, and upload to Cloudflare R2. */
export async function migrateMediaWebpHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const body = (req.body ?? {}) as { includeHero?: unknown };
  const includeHero = body.includeHero === true || body.includeHero === "true";
  const report = await migrateExternalImagesToCloudflareWebp({ includeHero });
  if (!report.configured) {
    res.status(422).json({
      status: "error",
      message: report.message,
      data: report,
    });
    return;
  }
  res.json({
    status: "success",
    message: report.message,
    data: report,
  });
}
