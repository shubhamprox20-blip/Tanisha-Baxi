import { execute, isMemoryMode, query } from "./pool.js";

let orderColumnsEnsured = false;
let hasOrderDispatchColumns = true;

/**
 * Safely ensure additive dispatch & shipping columns exist on `orders`
 * for pre-existing PostgreSQL/Neon databases without touching existing rows.
 * Falls back gracefully if DDL permissions are restricted.
 */
export async function ensureOrderSchema(): Promise<boolean> {
  if (isMemoryMode()) return true;
  if (orderColumnsEnsured) return hasOrderDispatchColumns;

  try {
    await execute(
      `ALTER TABLE orders
         ADD COLUMN IF NOT EXISTS client_name VARCHAR(190),
         ADD COLUMN IF NOT EXISTS client_phone VARCHAR(40),
         ADD COLUMN IF NOT EXISTS shipping_address TEXT,
         ADD COLUMN IF NOT EXISTS dispatch_status VARCHAR(30) NOT NULL DEFAULT 'pending'`,
    );
    hasOrderDispatchColumns = true;
    orderColumnsEnsured = true;
    return true;
  } catch (err) {
    // Check whether columns already exist even if ALTER TABLE isn't allowed
    try {
      const cols = await query<{ column_name: string }>(
        `SELECT column_name
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'orders'
            AND column_name IN ('client_name', 'client_phone', 'shipping_address', 'dispatch_status')`,
      );
      const found = new Set(cols.map((c) => c.column_name));
      hasOrderDispatchColumns =
        found.has("client_name") &&
        found.has("client_phone") &&
        found.has("shipping_address") &&
        found.has("dispatch_status");
    } catch {
      hasOrderDispatchColumns = false;
    }
    orderColumnsEnsured = true;
    if (!hasOrderDispatchColumns) {
      console.warn(
        "[db] Could not add dispatch columns to orders table:",
        (err as Error).message,
      );
    }
    return hasOrderDispatchColumns;
  }
}

let productSchemaEnsured = false;
let hasProductSortOrder = true;
let productSchemaPromise: Promise<boolean> | null = null;

/**
 * Safely ensure additive `sort_order` column exists on `products`
 * and backfill NULL rows once in existing ID order.
 */
export async function ensureProductSchema(): Promise<boolean> {
  if (isMemoryMode()) return true;
  if (productSchemaEnsured) return hasProductSortOrder;
  if (productSchemaPromise) return productSchemaPromise;

  productSchemaPromise = (async () => {
    try {
      await execute(
        `ALTER TABLE products
           ADD COLUMN IF NOT EXISTS sort_order INTEGER`,
      );
      await execute(
        `UPDATE products AS p
            SET sort_order = sub.rn
           FROM (
             SELECT id,
                    ROW_NUMBER() OVER (
                      ORDER BY COALESCE(sort_order, 2147483647) ASC, id ASC
                    ) AS rn
               FROM products
           ) AS sub
          WHERE p.id = sub.id
            AND p.sort_order IS NULL`,
      );
      hasProductSortOrder = true;
      productSchemaEnsured = true;
      return true;
    } catch (err) {
      try {
        const cols = await query<{ column_name: string }>(
          `SELECT column_name
             FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'products'
              AND column_name = 'sort_order'`,
        );
        hasProductSortOrder = cols.length > 0;
      } catch {
        hasProductSortOrder = false;
      }
      productSchemaEnsured = true;
      if (!hasProductSortOrder) {
        console.warn(
          "[db] Could not add sort_order column to products table:",
          (err as Error).message,
        );
      }
      return hasProductSortOrder;
    } finally {
      productSchemaPromise = null;
    }
  })();

  return productSchemaPromise;
}
