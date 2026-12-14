import { Router } from "express";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { attachUser, requireAdmin, requireAuth } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { authLimiter, paymentLimiter } from "../middleware/rateLimit.js";
import { uploadImage, uploadImages } from "../middleware/upload.js";
import * as auth from "../controllers/auth.controller.js";
import * as user from "../controllers/user.controller.js";
import * as products from "../controllers/products.controller.js";
import * as categories from "../controllers/categories.controller.js";
import * as cart from "../controllers/cart.controller.js";
import * as favorites from "../controllers/favorites.controller.js";
import * as misc from "../controllers/misc.controller.js";
import * as admin from "../controllers/admin.controller.js";
import * as orders from "../controllers/orders.controller.js";
import * as schema from "../validation/schemas.js";
import {
  cloudflareConfigured,
  env,
  razorpayConfigured,
} from "../config/env.js";
import { getMediaMigrationStatus } from "../services/mediaMigration.js";

export const router = Router();

// Every route can read the current user (best-effort) for role-aware behavior.
router.use(attachUser);

router.get("/health", (_req, res) =>
  res.json({
    status: "success",
    message: "ok",
    payments: {
      razorpay: razorpayConfigured,
      mode: env.razorpay.keyId.startsWith("rzp_live_")
        ? "live"
        : env.razorpay.keyId.startsWith("rzp_test_")
          ? "test"
          : "unconfigured",
    },
    storage: {
      cloudflare: cloudflareConfigured,
      publicUrl: Boolean(env.cloudflare.publicUrl),
      migration: getMediaMigrationStatus(),
    },
  }),
);

// ── Auth ──────────────────────────────────────────────────────────────────
router.post(
  "/auth/google",
  authLimiter,
  validateBody(schema.googleAuthSchema),
  asyncHandler(auth.googleAuth),
);
router.post(
  "/auth/login",
  authLimiter,
  validateBody(schema.loginSchema),
  asyncHandler(auth.login),
);
router.post("/auth/logout", auth.logout);
router.get("/me", auth.me);

// ── Profile ────────────────────────────────────────────────────────────────
router.get("/profile", requireAuth, asyncHandler(user.getProfile));
router.post(
  "/profile/update",
  requireAuth,
  validateBody(schema.profileUpdateSchema),
  asyncHandler(user.updateProfile),
);

// ── Products (public reads; admin-gated writes) ─────────────────────────────
router.get("/products", asyncHandler(products.listProducts));
router.put(
  "/products/reorder",
  requireAdmin,
  validateBody(schema.reorderProductsSchema),
  asyncHandler(products.reorderProducts),
);
router.get("/products/:id", asyncHandler(products.getProduct));
router.post(
  "/products",
  requireAdmin,
  validateBody(schema.productSchema),
  asyncHandler(products.createProduct),
);
router.put(
  "/products/:id",
  requireAdmin,
  validateBody(schema.productSchema),
  asyncHandler(products.updateProduct),
);
router.delete(
  "/products/:id",
  requireAdmin,
  asyncHandler(products.deleteProduct),
);

// ── Categories (public reads; admin-gated writes) ───────────────────────────
router.get("/categories", asyncHandler(categories.listCategories));
router.post(
  "/categories",
  requireAdmin,
  validateBody(schema.categorySchema),
  asyncHandler(categories.createCategory),
);
router.put(
  "/categories/:id",
  requireAdmin,
  validateBody(schema.categorySchema),
  asyncHandler(categories.updateCategory),
);
router.delete(
  "/categories/:id",
  requireAdmin,
  asyncHandler(categories.deleteCategory),
);

// ── Cart (auth) ─────────────────────────────────────────────────────────────
router.get("/cart", requireAuth, asyncHandler(cart.getCart));
router.post(
  "/cart/add",
  requireAuth,
  validateBody(schema.cartItemSchema),
  asyncHandler(cart.addToCart),
);
router.post(
  "/cart/update",
  requireAuth,
  validateBody(schema.cartUpdateSchema),
  asyncHandler(cart.updateCartQuantity),
);
router.post(
  "/cart/remove",
  requireAuth,
  validateBody(schema.favoriteSchema),
  asyncHandler(cart.removeFromCart),
);

// ── Favorites (auth) ────────────────────────────────────────────────────────
router.get("/favorites", requireAuth, asyncHandler(favorites.getFavorites));
router.post(
  "/favorites/toggle",
  requireAuth,
  validateBody(schema.favoriteSchema),
  asyncHandler(favorites.toggleFavorite),
);

// ── Orders & payments ───────────────────────────────────────────────────────
router.post(
  "/orders",
  requireAuth,
  paymentLimiter,
  validateBody(schema.createOrderSchema),
  asyncHandler(orders.createOrder),
);
router.get("/orders/mine", requireAuth, asyncHandler(orders.listMyOrders));
router.post(
  "/orders/track",
  validateBody(schema.orderTrackSchema),
  asyncHandler(misc.trackOrder),
);
router.post(
  "/payments/verify",
  requireAuth,
  paymentLimiter,
  validateBody(schema.verifyPaymentSchema),
  asyncHandler(orders.verifyPayment),
);

// ── Misc ────────────────────────────────────────────────────────────────────
router.post(
  "/appointments/create",
  validateBody(schema.appointmentSchema),
  asyncHandler(misc.createAppointment),
);
router.post(
  "/newsletter",
  validateBody(schema.newsletterSchema),
  asyncHandler(misc.subscribeNewsletter),
);
router.post(
  "/upload",
  requireAdmin,
  uploadImage.single("file"),
  asyncHandler(misc.uploadFile),
);
router.post(
  "/upload-multiple",
  requireAdmin,
  uploadImages.array("files", 12),
  asyncHandler(misc.uploadMultipleFiles),
);

// ── Admin ─────────────────────────────────────────────────────────────────
router.get("/admin/dashboard", requireAdmin, asyncHandler(admin.getDashboard));
router.put(
  "/admin/orders/:id/dispatch",
  requireAdmin,
  validateBody(schema.dispatchStatusSchema),
  asyncHandler(admin.updateOrderDispatch),
);
router.get("/admin/clients", requireAdmin, asyncHandler(admin.getClients));
router.get(
  "/admin/clients/details",
  requireAdmin,
  asyncHandler(admin.getClientDetails),
);
router.get("/admin/users", requireAdmin, asyncHandler(admin.getUsers));
router.get("/admin/media", requireAdmin, asyncHandler(misc.listMedia));
router.get(
  "/admin/media/migrate-status",
  requireAdmin,
  asyncHandler(misc.getMediaMigrationStatusHandler),
);
router.post(
  "/admin/media/migrate-webp",
  requireAdmin,
  asyncHandler(misc.migrateMediaWebpHandler),
);
router.post(
  "/admin/upload-hero",
  requireAdmin,
  uploadImage.single("file"),
  asyncHandler(misc.uploadHero),
);
router.put(
  "/admin/hero-settings",
  requireAdmin,
  validateBody(schema.heroSettingsSchema),
  asyncHandler(misc.updateHeroSettings),
);
router.get("/hero-image", asyncHandler(misc.getHeroImage));
router.get("/about-images", asyncHandler(misc.getAboutImages));
router.post(
  "/admin/upload-about-image",
  requireAdmin,
  uploadImage.single("file"),
  asyncHandler(misc.uploadAboutImage),
);
router.delete(
  "/admin/about-image/:target",
  requireAdmin,
  asyncHandler(misc.resetAboutImage),
);
