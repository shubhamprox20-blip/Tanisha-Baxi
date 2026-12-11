const AUTO_WEBP_STORAGE_KEY = "tb_auto_webp_uploads";

export function getAutoWebpEnabled(): boolean {
  try {
    const val = window.localStorage.getItem(AUTO_WEBP_STORAGE_KEY);
    return val === null ? true : val === "true";
  } catch {
    return true;
  }
}

export function setAutoWebpEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(
      AUTO_WEBP_STORAGE_KEY,
      enabled ? "true" : "false",
    );
  } catch {
    // Ignore storage errors in private mode
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface OptimizedImageResult {
  file: File;
  originalBytes: number;
  finalBytes: number;
  isWebp: boolean;
}

async function decodeImageDimensions(file: File): Promise<{
  width: number;
  height: number;
  draw: (
    ctx: CanvasRenderingContext2D,
    targetW: number,
    targetH: number,
  ) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall through to HTMLImageElement decoder
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image"));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function canvasToWebpBlob(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) =>
    canvas.toBlob(
      (blob) => {
        if (!blob || blob.type !== "image/webp") {
          resolve(null);
          return;
        }
        resolve(blob);
      },
      "image/webp",
      quality,
    ),
  );
}

/**
 * Resize and convert an image file to WebP in the browser before uploading to Cloudflare R2.
 * When `webpOnly` is true (default), all supported raster formats (JPG, PNG, AVIF, etc.)
 * are automatically converted to `.webp` for smaller file sizes and faster loading.
 */
export async function optimizeImageWithStats(
  file: File,
  options: {
    maxWidth?: number;
    maxHeight?: number;
    quality?: number;
    webpOnly?: boolean;
  } = {},
): Promise<OptimizedImageResult> {
  const {
    maxWidth = 1400,
    maxHeight = 1600,
    quality = 0.82,
    webpOnly = true,
  } = options;

  const isAlreadyWebp =
    file.type === "image/webp" || /\.webp$/i.test(file.name);

  if (!webpOnly) {
    return {
      file,
      originalBytes: file.size,
      finalBytes: file.size,
      isWebp: isAlreadyWebp,
    };
  }

  let decoded: Awaited<ReturnType<typeof decodeImageDimensions>> | null = null;
  try {
    decoded = await decodeImageDimensions(file);
    const { width, height } = decoded;
    if (!width || !height) {
      return {
        file,
        originalBytes: file.size,
        finalBytes: file.size,
        isWebp: isAlreadyWebp,
      };
    }

    const ratio = Math.min(1, maxWidth / width, maxHeight / height);

    // If it is already a compact WebP within dimension bounds, avoid unnecessary re-encoding loss.
    if (isAlreadyWebp && ratio === 1 && file.size <= 450 * 1024) {
      return {
        file,
        originalBytes: file.size,
        finalBytes: file.size,
        isWebp: true,
      };
    }

    const targetW = Math.max(1, Math.round(width * ratio));
    const targetH = Math.max(1, Math.round(height * ratio));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return {
        file,
        originalBytes: file.size,
        finalBytes: file.size,
        isWebp: isAlreadyWebp,
      };
    }
    decoded.draw(ctx, targetW, targetH);

    let blob = await canvasToWebpBlob(canvas, quality);
    if (!blob) {
      return {
        file,
        originalBytes: file.size,
        finalBytes: file.size,
        isWebp: isAlreadyWebp,
      };
    }

    // If WebP came out larger than the source file, step quality down once to keep size small.
    if (blob.size >= file.size && quality > 0.72) {
      const smaller = await canvasToWebpBlob(canvas, 0.72);
      if (smaller && smaller.size < blob.size) {
        blob = smaller;
      }
    }

    // For an already-WebP file that stayed larger after re-encoding at the same size, keep original WebP.
    if (isAlreadyWebp && ratio === 1 && blob.size >= file.size) {
      return {
        file,
        originalBytes: file.size,
        finalBytes: file.size,
        isWebp: true,
      };
    }

    const baseName = file.name.replace(/\.[^.]+$/, "") || "image";
    const webpFile = new File([blob], `${baseName}.webp`, {
      type: "image/webp",
      lastModified: Date.now(),
    });

    return {
      file: webpFile,
      originalBytes: file.size,
      finalBytes: webpFile.size,
      isWebp: true,
    };
  } catch {
    return {
      file,
      originalBytes: file.size,
      finalBytes: file.size,
      isWebp: isAlreadyWebp,
    };
  } finally {
    decoded?.cleanup();
  }
}

export async function optimizeImageForUpload(
  file: File,
  options: {
    maxWidth?: number;
    maxHeight?: number;
    quality?: number;
    webpOnly?: boolean;
  } = {},
): Promise<File> {
  const result = await optimizeImageWithStats(file, options);
  return result.file;
}
