import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./backend/app.js";
import {
  cloudflareConfigured,
  env,
  razorpayConfigured,
} from "./backend/config/env.js";
import {
  assertDbConnection,
  enableMemoryFallback,
  isMemoryMode,
  pool,
} from "./backend/db/pool.js";
import {
  ensureOrderSchema,
  ensureProductSchema,
} from "./backend/db/schemaSync.js";
import { errorHandler } from "./backend/middleware/error.js";
import { migrateExternalImagesToCloudflareWebp } from "./backend/services/mediaMigration.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main(): Promise<void> {
  if (!isMemoryMode()) {
    try {
      await assertDbConnection();
      console.log("[db] connected to PostgreSQL.");
      await Promise.all([ensureOrderSchema(), ensureProductSchema()]);
    } catch (err) {
      enableMemoryFallback(
        `PostgreSQL connection failed (${(err as Error).message})`,
      );
    }
  } else {
    console.log(
      "[db] DATABASE_URL not set — running with seeded in-memory store.",
    );
  }

  if (!razorpayConfigured) {
    console.warn(
      "[razorpay] not configured — set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to enable payments.",
    );
  }

  if (cloudflareConfigured) {
    console.log(
      `[cloudflare] R2 image storage connected (bucket: ${env.cloudflare.bucket}).`,
    );
    if (!isMemoryMode()) {
      void migrateExternalImagesToCloudflareWebp({ includeHero: false })
        .then((report) => {
          console.log(`[cloudflare] WebP sync: ${report.message}`);
        })
        .catch((err) => {
          console.warn(
            "[cloudflare] Background WebP sync failed:",
            (err as Error).message,
          );
        });
    }
  } else {
    console.log(
      "[cloudflare] R2 not configured — using in-memory preview storage until CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_R2_ACCESS_KEY_ID, CLOUDFLARE_R2_SECRET_ACCESS_KEY, and CLOUDFLARE_R2_BUCKET are set.",
    );
  }

  const app = createApp({ mountNotFound: false });
  const port = Number(process.env.PORT || env.port || 3000);

  if (process.env.NODE_ENV === "production") {
    const distDir = path.resolve(__dirname, "dist");
    app.use(
      express.static(distDir, {
        maxAge: "7d",
        setHeaders(res, filePath) {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      }),
    );
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.use(errorHandler);

  const server = app.listen(port, "0.0.0.0", () => {
    console.log(
      `[start] Tanesha Baxi running on http://0.0.0.0:${port} (${env.nodeEnv})`,
    );
  });

  const shutdown = async (signal: string) => {
    console.log(`[stop] ${signal} received, shutting down...`);
    server.close(async () => {
      await pool.end().catch(() => undefined);
      process.exit(0);
    });
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void main();
