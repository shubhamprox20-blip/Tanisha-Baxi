import express from "express";
import compression from "compression";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import { router } from "./routes/index.js";
import { attachUser } from "./middleware/auth.js";
import { asyncHandler } from "./middleware/asyncHandler.js";
import { generalLimiter } from "./middleware/rateLimit.js";
import { errorHandler, notFound } from "./middleware/error.js";
import { razorpayWebhook } from "./controllers/orders.controller.js";
import { serveMedia } from "./controllers/misc.controller.js";

export function createApp(options?: { mountNotFound?: boolean }) {
  const app = express();

  app.set("trust proxy", 1);
  app.use(compression());

  const corsOptions: cors.CorsOptions = {
    origin: true,
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  };
  app.use(cors(corsOptions));
  app.options("*", cors(corsOptions));

  // Allow Firebase Google sign-in popups and AI Studio preview iframe to function cleanly.
  app.use(
    (helmet as any)({
      contentSecurityPolicy: false,
      xFrameOptions: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );
  app.use(morgan(env.isProd ? "combined" : "dev"));

  app.post(
    "/api/webhooks/razorpay",
    express.raw({ type: "application/json" }),
    attachUser,
    asyncHandler(razorpayWebhook),
  );

  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  // Serve Cloudflare R2 (or local preview) images with immutable browser caching outside API rate limits.
  app.get("/api/media/*", asyncHandler(serveMedia));
  app.get("/uploads/*", asyncHandler(serveMedia));

  app.use("/api", generalLimiter);

  app.use("/api", router);
  app.use("/api", notFound);

  if (options?.mountNotFound !== false) {
    app.use(notFound);
    app.use(errorHandler);
  }

  return app;
}

export default createApp();
