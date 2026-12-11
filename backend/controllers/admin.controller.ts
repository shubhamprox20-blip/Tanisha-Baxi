import type { Request, Response } from "express";
import { execute, query } from "../db/pool.js";
import { ensureOrderSchema } from "../db/schemaSync.js";
import { ApiError } from "../utils/ApiError.js";

export async function getDashboard(
  _req: Request,
  res: Response,
): Promise<void> {
  const hasDispatch = await ensureOrderSchema();
  const orders = hasDispatch
    ? await query(
        `SELECT o.id,
                o.client_email,
                COALESCE(NULLIF(o.client_name, ''), NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), o.client_email) AS client_name,
                COALESCE(NULLIF(o.client_phone, ''), NULLIF(u.phone, ''), '') AS client_phone,
                COALESCE(NULLIF(o.shipping_address, ''), NULLIF(TRIM(BOTH ', ' FROM CONCAT_WS(', ', NULLIF(u.house, ''), NULLIF(u.street, ''), NULLIF(u.landmark, ''), NULLIF(u.city, ''), NULLIF(u.state, ''), NULLIF(u.pincode, ''), NULLIF(u.country, ''))), '')) AS shipping_address,
                COALESCE(o.dispatch_status, 'pending') AS dispatch_status,
                o.amount,
                o.currency,
                o.status,
                o.created_at AS ordered_at,
                STRING_AGG(oi.product_name || ' (' || oi.size || ' ×' || oi.quantity || ')', ', ') AS product_name
           FROM orders o
           LEFT JOIN users u ON u.id = o.user_id
           LEFT JOIN order_items oi ON oi.order_id = o.id
          GROUP BY o.id, u.first_name, u.last_name, u.phone, u.house, u.street, u.landmark, u.city, u.state, u.pincode, u.country
          ORDER BY o.id DESC`,
      )
    : await query(
        `SELECT o.id,
                o.client_email,
                COALESCE(NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), o.client_email) AS client_name,
                COALESCE(NULLIF(u.phone, ''), '') AS client_phone,
                NULLIF(TRIM(BOTH ', ' FROM CONCAT_WS(', ', NULLIF(u.house, ''), NULLIF(u.street, ''), NULLIF(u.landmark, ''), NULLIF(u.city, ''), NULLIF(u.state, ''), NULLIF(u.pincode, ''), NULLIF(u.country, ''))), '') AS shipping_address,
                'pending' AS dispatch_status,
                o.amount,
                o.currency,
                o.status,
                o.created_at AS ordered_at,
                STRING_AGG(oi.product_name || ' (' || oi.size || ' ×' || oi.quantity || ')', ', ') AS product_name
           FROM orders o
           LEFT JOIN users u ON u.id = o.user_id
           LEFT JOIN order_items oi ON oi.order_id = o.id
          GROUP BY o.id, u.first_name, u.last_name, u.phone, u.house, u.street, u.landmark, u.city, u.state, u.pincode, u.country
          ORDER BY o.id DESC`,
      );
  const appointments = await query(
    "SELECT id, client_name, consultation_type, appointment_date FROM appointments ORDER BY id DESC",
  );
  const traffic = await query(
    "SELECT id, date_logged, unique_visitors, page_views FROM traffic ORDER BY id DESC LIMIT 7",
  );

  // Revenue counts only successfully paid orders (amount is in paise).
  const [rev] = await query<{ total: number | null }>(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM orders WHERE status = 'paid'",
  );
  const [ordCount] = await query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM orders WHERE status = 'paid'",
  );

  res.json({
    status: "success",
    metrics: {
      total_revenue: Math.round((rev?.total ?? 0) / 100), // paise → rupees
      total_orders: ordCount?.n ?? 0,
      today_visitors:
        (traffic[0] as { unique_visitors?: number })?.unique_visitors ?? 0,
    },
    orders,
    appointments,
    traffic,
  });
}

export async function getClients(_req: Request, res: Response): Promise<void> {
  const clients = await query(
    `SELECT client_email,
            COUNT(id)       AS total_orders,
            ROUND(SUM(amount)::numeric / 100) AS ltv,
            MAX(created_at) AS last_active
       FROM orders
      WHERE status = 'paid'
      GROUP BY client_email
      ORDER BY ltv DESC`,
  );
  res.json({ status: "success", data: clients });
}
export async function getClientDetails(
  _req: Request,
  res: Response,
): Promise<void> {
  const hasDispatch = await ensureOrderSchema();

  const rows = await query(
    hasDispatch
      ? `
    SELECT
      u.id,
      u.first_name,
      u.last_name,
      u.email,
      u.phone,

      u.house,
      u.street,
      u.landmark,
      u.city,
      u.state,
      u.pincode,
      u.country,

      o.id AS order_id,
      o.amount,
      o.status,
      COALESCE(o.dispatch_status, 'pending') AS dispatch_status,
      o.shipping_address,
      o.created_at,

      oi.product_name,
      oi.size,
      oi.quantity,
      oi.unit_price

    FROM users u

    LEFT JOIN orders o
      ON o.user_id = u.id

    LEFT JOIN order_items oi
      ON oi.order_id = o.id

    WHERE u.role = 'customer'

    ORDER BY o.created_at DESC
    `
      : `
    SELECT
      u.id,
      u.first_name,
      u.last_name,
      u.email,
      u.phone,

      u.house,
      u.street,
      u.landmark,
      u.city,
      u.state,
      u.pincode,
      u.country,

      o.id AS order_id,
      o.amount,
      o.status,
      'pending' AS dispatch_status,
      NULL::text AS shipping_address,
      o.created_at,

      oi.product_name,
      oi.size,
      oi.quantity,
      oi.unit_price

    FROM users u

    LEFT JOIN orders o
      ON o.user_id = u.id

    LEFT JOIN order_items oi
      ON oi.order_id = o.id

    WHERE u.role = 'customer'

    ORDER BY o.created_at DESC
    `,
  );

  const clients: Record<number, any> = {};

  for (const row of rows as any[]) {
    if (!clients[row.id]) {
      clients[row.id] = {
        id: row.id,

        name: `${row.first_name} ${row.last_name}`,

        email: row.email,

        phone: row.phone,

        address: {
          house: row.house,
          street: row.street,
          landmark: row.landmark,
          city: row.city,
          state: row.state,
          pincode: row.pincode,
          country: row.country,
        },

        orders: [],
      };
    }

    if (row.order_id) {
      clients[row.id].orders.push({
        id: row.order_id,

        amount: row.amount,

        status: row.status,

        dispatch_status: row.dispatch_status,

        shipping_address: row.shipping_address,

        date: row.created_at,

        product: {
          name: row.product_name,

          size: row.size,

          quantity: row.quantity,

          price: row.unit_price,
        },
      });
    }
  }

  res.json({
    status: "success",
    data: Object.values(clients),
  });
}

export async function getUsers(_req: Request, res: Response): Promise<void> {
  // Note: password_hash is deliberately never selected.
  const users = await query(
    `SELECT id, first_name, last_name, email, phone, house, street, landmark,
            city, state, pincode, country, role, created_at
       FROM users
      ORDER BY id DESC`,
  );
  res.json({ status: "success", data: users });
}

export async function updateOrderDispatch(
  req: Request,
  res: Response,
): Promise<void> {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw ApiError.badRequest("Invalid order id");
  }

  const hasDispatch = await ensureOrderSchema();
  if (!hasDispatch) {
    throw new ApiError(
      422,
      "Order dispatch tracking column is unavailable on this database role.",
    );
  }

  const { dispatch_status } = req.body as {
    dispatch_status: "pending" | "processing" | "dispatched" | "delivered";
  };

  const result = await execute(
    "UPDATE orders SET dispatch_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING id, dispatch_status",
    [dispatch_status, id],
  );
  if (result.rowCount === 0) {
    throw ApiError.notFound("Order not found");
  }

  res.json({
    status: "success",
    message: `Order #TXN-${1000 + id} marked as ${dispatch_status}.`,
    data: result.rows[0],
  });
}
