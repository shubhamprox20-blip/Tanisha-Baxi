import { assetUrl } from "./api";

export interface ImageInfo {
  isUploaded: boolean;
  /** Resolved URL of the primary (cover) image when uploaded. */
  url: string;
  /** All resolved image URLs in display order. */
  urls: string[];
  /** CSS swatch class name when not an uploaded file (e.g. "cherry"). */
  cssClass: string;
}

function isUploadedEntry(entry: string): boolean {
  return (
    entry.includes(".") || entry.startsWith("http") || entry.startsWith("/")
  );
}

/**
 * Parses a product `img` field (comma-separated image paths/URLs or a CSS swatch keyword).
 */
export function getProductImages(img: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of img.split(",")) {
    const trimmed = raw.trim();
    if (!trimmed || !isUploadedEntry(trimmed)) continue;
    const resolved = assetUrl(trimmed);
    if (resolved && !seen.has(resolved)) {
      seen.add(resolved);
      out.push(resolved);
    }
  }
  return out;
}

/**
 * Mirrors the original storefront logic: a product `img` is either a
 * comma-separated list of uploaded image paths, or a colour swatch keyword
 * (e.g. "cherry", "gold2") that maps to a CSS-painted placeholder.
 */
export function getImageInfo(img: string): ImageInfo {
  const urls = getProductImages(img);
  const isUploaded = urls.length > 0;
  const first = (img.split(",")[0] || "").trim();
  return {
    isUploaded,
    url: urls[0] ?? "",
    urls,
    cssClass: isUploaded ? "" : first,
  };
}
