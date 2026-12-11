import type { Request, Response } from "express";
import { env, razorpayConfigured } from "../config/env.js";
import { query, withTransaction } from "../db/pool.js";
import { ensureOrderSchema } from "../db/schemaSync.js";
import { ApiError } from "../utils/ApiError.js";
import {
  getRazorpay,
  verifyCheckoutSignature,
  verifyWebhookSignature,
} from "../services/razorpay.js";
import {
  assertWithinPaymentLimit,
  markOrderPaid,
  resolveLineItems,
  totalPaise,
} from "../services/orders.js";
import { resolveProductImgField } from "../services/cloudflare.js";

interface ShippingAddressPayload {
  recipient_name: string;
  phone: string;
  house: string;
  street: string;
  landmark?: string;
  city: string;
  state: string;
  pincode: string;
  country?: string;
}

interface ProfileRow {
  first_name: string;
  last_name: string;
  phone: string;
  house: string;
  street: string;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
  country: string;
}

function formatAddressString(addr: {
  house: string;
  street: string;
  landmark?: string | null;
  city: string;
  state: string;
  pincode: string;
  country?: string;
}): string {
  const statePin = [addr.state, addr.pincode].filter(Boolean).join(" - ");
  return [
    addr.house,
    addr.street,
    addr.landmark,
    addr.city,
    statePin,
    addr.country || "India",
  ]
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

interface PendingCheckoutIntent {
  userId: number;
  email: string;
  clientName: string;
  clientPhone: string;
  formattedAddress: string;
  amount: number;
  items: Awaited<ReturnType<typeof resolveLineItems>>;
  createdAt: number;
}

const PENDING_INTENT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const pendingCheckouts = new Map<string, PendingCheckoutIntent>();

function pruneExpiredIntents(): void {
  const now = Date.now();
  for (const [key, val] of pendingCheckouts.entries()) {
    if (now - val.createdAt > PENDING_INTENT_TTL_MS) {
      pendingCheckouts.delete(key);
    }
  }
}

async function finalizePaidOrder(params: {
  razorpayOrderId: string;
  paymentId: string;
  signature: string | null;
  intent: PendingCheckoutIntent;
}): Promise<{ dbOrderId: number }> {
  const { razorpayOrderId, paymentId, signature, intent } = params;
  const hasDispatch = await ensureOrderSchema();
  let dbOrderId = 0;

  await withTransaction(async (client) => {
    const existing = await client.query<{ id: number; status: string }>(
      "SELECT id, status FROM orders WHERE razorpay_order_id = $1 FOR UPDATE",
      [razorpayOrderId],
    );

    if (existing.rows.length > 0) {
      dbOrderId = existing.rows[0].id;
      if (existing.rows[0].status === "paid") {
        return;
      }
      await client.query(
        `UPDATE orders
            SET status = 'paid', razorpay_payment_id = $1, razorpay_signature = $2,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $3`,
        [paymentId, signature, dbOrderId],
      );
      for (const it of intent.items) {
        await client.query(
          "UPDATE products SET stock = GREATEST(stock - $1, 0) WHERE id = $2",
          [it.quantity, it.product_id],
        );
      }
      await client.query("DELETE FROM cart WHERE user_id = $1", [
        intent.userId,
      ]);
      return;
    }

    const { rows } = hasDispatch
      ? await client.query<{ id: number }>(
          `INSERT INTO orders (
             user_id, client_email, client_name, client_phone, shipping_address,
             dispatch_status, amount, currency, status,
             razorpay_order_id, razorpay_payment_id, razorpay_signature
           )
           VALUES ($1, $2, $3, $4, $5, 'pending', $6, 'INR', 'paid', $7, $8, $9)
           RETURNING id`,
          [
            intent.userId,
            intent.email,
            intent.clientName,
            intent.clientPhone,
            intent.formattedAddress,
            intent.amount,
            razorpayOrderId,
            paymentId,
            signature,
          ],
        )
      : await client.query<{ id: number }>(
          `INSERT INTO orders (
             user_id, client_email, amount, currency, status,
             razorpay_order_id, razorpay_payment_id, razorpay_signature
           )
           VALUES ($1, $2, $3, 'INR', 'paid', $4, $5, $6)
           RETURNING id`,
          [
            intent.userId,
            intent.email,
            intent.amount,
            razorpayOrderId,
            paymentId,
            signature,
          ],
        );
    dbOrderId = rows[0].id;

    for (const it of intent.items) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, size, unit_price, quantity)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          dbOrderId,
          it.product_id,
          it.product_name,
          it.size,
          it.unit_price,
          it.quantity,
        ],
      );
      await client.query(
        "UPDATE products SET stock = GREATEST(stock - $1, 0) WHERE id = $2",
        [it.quantity, it.product_id],
      );
    }

    await client.query("DELETE FROM cart WHERE user_id = $1", [intent.userId]);
  });

  pendingCheckouts.delete(razorpayOrderId);
  return { dbOrderId };
}

/** Create a Razorpay payment order first without placing an order in the database until payment succeeds. */
export async function createOrder(req: Request, res: Response): Promise<void> {
  if (!razorpayConfigured) {
    throw new ApiError(
      422,
      "Razorpay is not configured yet. Please add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Secrets to accept payments.",
    );
  }

  const userId = req.user!.sub;
  const email = req.user!.email;
  const {
    product_id,
    size = "XS",
    shipping_address,
  } = req.body as {
    product_id?: number;
    size?: string;
    shipping_address?: ShippingAddressPayload;
  };

  let clientName = shipping_address?.recipient_name?.trim() ?? "";
  let clientPhone = shipping_address?.phone?.trim() ?? "";
  let formattedAddress = shipping_address
    ? formatAddressString(shipping_address)
    : "";

  if (!shipping_address) {
    const profileRows = await query<ProfileRow>(
      "SELECT first_name, last_name, phone, house, street, landmark, city, state, pincode, country FROM users WHERE id = $1",
      [userId],
    );
    const p = profileRows[0];
    if (!p || !p.house || !p.city || !p.pincode) {
      throw ApiError.badRequest(
        "Please provide your shipping address to proceed to payment.",
      );
    }
    clientName = `${p.first_name} ${p.last_name}`.trim() || email;
    clientPhone = p.phone || "";
    formattedAddress = formatAddressString(p);
  }

  const items = await resolveLineItems(userId, product_id, size);
  const amount = totalPaise(items);
  assertWithinPaymentLimit(amount);

  const itemSummary =
    items.length === 1 ? items[0].product_name : `${items.length} items`;
  const receipt = `TB-${userId}-${Date.now()}`;

  let rzpOrder: { id: string };
  try {
    rzpOrder = await getRazorpay().orders.create({
      amount,
      currency: "INR",
      receipt,
      notes: {
        user_id: String(userId),
        client_email: email,
        product_id: product_id ? String(product_id) : "",
        size,
      },
    });
  } catch (err) {
    const desc = (err as { error?: { description?: string } })?.error
      ?.description;
    console.error("[razorpay] order.create failed:", err);
    throw new ApiError(
      422,
      desc
        ? `Payment gateway error: ${desc}`
        : "Could not reach Razorpay. Please try again.",
    );
  }

  pruneExpiredIntents();
  pendingCheckouts.set(rzpOrder.id, {
    userId,
    email,
    clientName,
    clientPhone,
    formattedAddress,
    amount,
    items,
    createdAt: Date.now(),
  });

  res.status(200).json({
    status: "success",
    key_id: env.razorpay.keyId,
    order_id: rzpOrder.id,
    amount,
    currency: "INR",
    name: itemSummary,
    shipping_address_text: formattedAddress,
    items,
  });
}

/** Verify the Razorpay checkout signature and only then place the paid order in the database. */
export async function verifyPayment(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = req.user!.sub;
  const email = req.user!.email;
  const {
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
    product_id,
    size = "XS",
    shipping_address,
  } = req.body as {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
    product_id?: number;
    size?: string;
    shipping_address?: ShippingAddressPayload;
  };

  if (
    !verifyCheckoutSignature(
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    )
  ) {
    throw ApiError.badRequest("Payment signature verification failed.");
  }

  let intent = pendingCheckouts.get(razorpay_order_id);
  if (intent && intent.userId !== userId) {
    throw ApiError.forbidden(
      "This payment session does not belong to your account.",
    );
  }

  if (!intent) {
    // Fallback if server restarted while Razorpay modal was open: rebuild from DB/request.
    const alreadyPlaced = await query<{ id: number }>(
      "SELECT id FROM orders WHERE razorpay_order_id = $1 AND status = 'paid'",
      [razorpay_order_id],
    );
    if (alreadyPlaced.length > 0) {
      res.json({
        status: "success",
        message: "Payment verified and order confirmed.",
        db_order_id: alreadyPlaced[0].id,
      });
      return;
    }

    const items = await resolveLineItems(userId, product_id, size);
    const amount = totalPaise(items);
    let clientName = shipping_address?.recipient_name?.trim() ?? "";
    let clientPhone = shipping_address?.phone?.trim() ?? "";
    let formattedAddress = shipping_address
      ? formatAddressString(shipping_address)
      : "";
    if (!formattedAddress) {
      const profileRows = await query<ProfileRow>(
        "SELECT first_name, last_name, phone, house, street, landmark, city, state, pincode, country FROM users WHERE id = $1",
        [userId],
      );
      const p = profileRows[0];
      if (p) {
        clientName =
          clientName || `${p.first_name} ${p.last_name}`.trim() || email;
        clientPhone = clientPhone || p.phone || "";
        formattedAddress = formatAddressString(p);
      }
    }
    intent = {
      userId,
      email,
      clientName: clientName || email,
      clientPhone,
      formattedAddress,
      amount,
      items,
      createdAt: Date.now(),
    };
  }

  const { dbOrderId } = await finalizePaidOrder({
    razorpayOrderId: razorpay_order_id,
    paymentId: razorpay_payment_id,
    signature: razorpay_signature,
    intent,
  });

  res.status(201).json({
    status: "success",
    message: "Payment verified and order placed.",
    db_order_id: dbOrderId,
    amount: intent.amount,
    shipping_address_text: intent.formattedAddress,
    items: intent.items,
  });
}

/**
 * Razorpay webhook — source of truth. Mounted with a raw body parser so the
 * signature can be verified over the exact bytes received.
 */
export async function razorpayWebhook(
  req: Request,
  res: Response,
): Promise<void> {
  const signature = req.header("x-razorpay-signature") ?? "";
  const rawBody = req.body as Buffer; // express.raw()

  if (!verifyWebhookSignature(rawBody, signature)) {
    throw ApiError.unauthorized("Invalid webhook signature.");
  }

  const event = JSON.parse(rawBody.toString("utf8"));
  const type = event?.event as string | undefined;

  if (type === "payment.captured" || type === "order.paid") {
    const payment = event?.payload?.payment?.entity;
    const orderEntity = event?.payload?.order?.entity;
    const razorpayOrderId = payment?.order_id ?? orderEntity?.id;
    const paymentId = payment?.id ?? null;
    if (razorpayOrderId && paymentId) {
      const intent = pendingCheckouts.get(razorpayOrderId);
      if (intent) {
        await finalizePaidOrder({
          razorpayOrderId,
          paymentId,
          signature: null,
          intent,
        });
      } else {
        await markOrderPaid(razorpayOrderId, paymentId, null).catch(
          () => undefined,
        );
      }
    }
  }

  // Always 200 quickly so Razorpay doesn't retry a handled event.
  res.json({ status: "success" });
}

/** Orders belonging to the logged-in user (for the orders page). */
export async function listMyOrders(req: Request, res: Response): Promise<void> {
  const userId = req.user!.sub;
  const userEmail = req.user!.email;
  const hasDispatch = await ensureOrderSchema();

  const orders = await query(
    hasDispatch
      ? `SELECT
          o.id,
          o.amount,
          o.currency,
          o.status,
          COALESCE(o.dispatch_status, 'pending') AS dispatch_status,
          o.shipping_address,
          o.created_at AS ordered_at,

          oi.product_id,
          oi.product_name,
          oi.size,
          oi.unit_price,
          oi.quantity,

          p.img,

          (o.created_at + INTERVAL '5 days') AS expected_delivery

        FROM orders o
        JOIN order_items oi ON oi.order_id = o.id
        LEFT JOIN products p ON p.id = oi.product_id

        WHERE (o.user_id = $1 OR LOWER(o.client_email) = LOWER($2))
        ORDER BY o.created_at DESC`
      : `SELECT
          o.id,
          o.amount,
          o.currency,
          o.status,
          'pending' AS dispatch_status,
          NULL::text AS shipping_address,
          o.created_at AS ordered_at,

          oi.product_id,
          oi.product_name,
          oi.size,
          oi.unit_price,
          oi.quantity,

          p.img,

          (o.created_at + INTERVAL '5 days') AS expected_delivery

        FROM orders o
        JOIN order_items oi ON oi.order_id = o.id
        LEFT JOIN products p ON p.id = oi.product_id

        WHERE (o.user_id = $1 OR LOWER(o.client_email) = LOWER($2))
        ORDER BY o.created_at DESC`,
    [userId, userEmail],
  );

  res.json({
    status: "success",
    data: orders.map((row) => {
      const rec = row as Record<string, unknown>;
      return typeof rec.img === "string"
        ? { ...rec, img: resolveProductImgField(rec.img) }
        : rec;
    }),
  });
}
