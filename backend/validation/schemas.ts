import { z } from "zod";

const trimmed = (max: number) => z.string().trim().min(1).max(max);

export const registerSchema = z.object({
  first_name: trimmed(80),
  last_name: trimmed(80),
  email: z.string().trim().toLowerCase().email().max(190),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128),

  phone: z.string().trim().max(30).optional().default(""),
  house: z.string().trim().max(120).optional().default(""),
  street: z.string().trim().max(190).optional().default(""),
  landmark: z.string().trim().max(190).optional().default(""),
  city: z.string().trim().max(120).optional().default(""),
  state: z.string().trim().max(120).optional().default(""),
  pincode: z.string().trim().max(20).optional().default(""),
  country: z.string().trim().max(80).optional().default("India"),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1, "Password is required"),
});

export const googleAuthSchema = z.object({
  idToken: trimmed(4096),
});

export const profileUpdateSchema = z.object({
  first_name: trimmed(80),
  last_name: trimmed(80),
  email: z.string().trim().toLowerCase().email().max(190),
  phone: trimmed(30),
  house: trimmed(120),
  street: trimmed(190),
  landmark: z.string().trim().max(190).optional().default(""),
  city: trimmed(120),
  state: trimmed(120),
  pincode: trimmed(20),
  country: z.string().trim().max(80).optional().default("India"),
  new_password: z.string().min(8).max(128).optional().or(z.literal("")),
  confirm_password: z.string().optional().or(z.literal("")),
});

export const productSchema = z.object({
  name: trimmed(190),
  meta: trimmed(190),
  description: trimmed(4000),
  price: z.coerce.number().int().nonnegative(),
  filters: z
    .string()
    .trim()
    .min(1)
    .max(190)
    .transform((s) => s.toLowerCase()),
  img: trimmed(8000)
    .transform((s) =>
      s
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .join(","),
    )
    .refine(
      (s) =>
        s.length > 0 &&
        s
          .split(",")
          .every((part) => !/^(javascript|data|vbscript):/i.test(part)),
      "Invalid image path or URL",
    ),
  stock: z.coerce.number().int().nonnegative().optional().default(0),
  sort_order: z.coerce.number().int().min(1).max(99999).optional(),
});

export const reorderProductsSchema = z.object({
  orderedIds: z.array(z.coerce.number().int().positive()).min(1).max(500),
});

export const categorySchema = z.object({
  label: trimmed(80),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9-]+$/,
      "Category key can only contain lowercase letters, numbers, and hyphens",
    )
    .min(1)
    .max(60)
    .optional()
    .or(z.literal("")),
  sort_order: z.coerce.number().int().min(0).max(9999).optional().default(0),
});

export const cartItemSchema = z.object({
  product_id: z.coerce.number().int().positive(),
  quantity: z.coerce.number().int().positive().max(99).optional(),
});

export const cartUpdateSchema = z.object({
  product_id: z.coerce.number().int().positive(),
  quantity: z.coerce.number().int().min(0).max(99),
});

export const favoriteSchema = z.object({
  product_id: z.coerce.number().int().positive(),
});

export const appointmentSchema = z.object({
  client_name: trimmed(190),
  consultation_type: trimmed(120),
  appointment_date: trimmed(60),
});

export const newsletterSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Please enter a valid email address."),
});

export const orderTrackSchema = z.object({
  order_id: z.string().trim().min(1),
  email: z.string().trim().toLowerCase().email(),
});

export const shippingAddressSchema = z.object({
  recipient_name: trimmed(160),
  phone: trimmed(30),
  house: trimmed(120),
  street: trimmed(190),
  landmark: z.string().trim().max(190).optional().default(""),
  city: trimmed(120),
  state: trimmed(120),
  pincode: trimmed(20),
  country: z.string().trim().min(1).max(80).optional().default("India"),
});

export const createOrderSchema = z.object({
  product_id: z.coerce.number().int().positive().optional(),
  size: z
    .enum(["XS", "S", "M", "L", "XL", "XXL", "XXXL"])
    .optional()
    .default("XS"),
  shipping_address: shippingAddressSchema.optional(),
});

export const dispatchStatusSchema = z.object({
  dispatch_status: z.enum(["pending", "processing", "dispatched", "delivered"]),
});

export const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().trim().min(1),
  razorpay_payment_id: z.string().trim().min(1),
  razorpay_signature: z.string().trim().min(1),
  product_id: z.coerce.number().int().positive().optional(),
  size: z
    .enum(["XS", "S", "M", "L", "XL", "XXL", "XXXL"])
    .optional()
    .default("XS"),
  shipping_address: shippingAddressSchema.optional(),
});

export const heroSettingsSchema = z.object({
  hero_title: trimmed(80),
  hero_subtitle: z.string().trim().max(80).optional().default(""),
  hero_sublabel: z.string().trim().max(60).optional().default(""),
  hero_description: z.string().trim().max(600).optional().default(""),
  hero_cta_text: z
    .string()
    .trim()
    .max(60)
    .optional()
    .default("Open collection →"),
  hero_text_align: z.enum(["left", "right"]).optional().default("left"),
});
