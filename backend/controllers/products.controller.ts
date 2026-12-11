import type { Request, Response } from "express";
import { execute, query, withTransaction } from "../db/pool.js";
import { ensureProductSchema } from "../db/schemaSync.js";
import { ApiError } from "../utils/ApiError.js";
import {
  deleteFromCloudflare,
  extractCloudflareKey,
  resolveProductImgField,
} from "../services/cloudflare.js";
import {
  getCached,
  invalidateCache,
  setCached,
} from "../utils/responseCache.js";

interface ProductRow {
  id: number;
  name: string;
  meta: string;
  description: string;
  price: number;
  filters: string;
  img: string;
  stock: number;
  sort_order?: number;
}

function parseProductId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw ApiError.badRequest("Invalid product ID");
  }
  return id;
}

function mapProduct(row: ProductRow, index?: number): ProductRow {
  return {
    ...row,
    sort_order:
      typeof row.sort_order === "number"
        ? row.sort_order
        : index !== undefined
          ? index + 1
          : row.id,
    img: resolveProductImgField(row.img),
  };
}

/** Delete Cloudflare R2 objects that are no longer referenced by any product row. */
async function cleanupRemovedImages(candidateUrls: string[]): Promise<void> {
  const uniqueKeys = new Map<string, string>();
  for (const url of candidateUrls) {
    const key = extractCloudflareKey(url);
    if (key && !uniqueKeys.has(key)) {
      uniqueKeys.set(key, url);
    }
  }
  if (uniqueKeys.size === 0) return;

  const remaining = await query<{ img: string }>(
    "SELECT img FROM products ORDER BY id ASC",
  );
  const stillReferenced = new Set<string>();
  for (const row of remaining) {
    for (const part of (row.img ?? "").split(",")) {
      const key = extractCloudflareKey(part);
      if (key) stillReferenced.add(key);
    }
  }

  for (const [key, url] of uniqueKeys.entries()) {
    if (!stillReferenced.has(key)) {
      void deleteFromCloudflare(url);
    }
  }
}

/** Move `targetId` to 1-based position `desiredPosition` and renumber all rows 1..N. */
async function placeProductAtPosition(
  targetId: number,
  desiredPosition: number,
): Promise<void> {
  await withTransaction(async (client) => {
    const res = await client.query(
      "SELECT id FROM products ORDER BY COALESCE(sort_order, id) ASC, id ASC",
    );
    const orderedIds = (res.rows as Array<{ id: number }>)
      .map((r) => Number(r.id))
      .filter((id) => id !== targetId);
    const insertIdx = Math.max(
      0,
      Math.min(desiredPosition - 1, orderedIds.length),
    );
    orderedIds.splice(insertIdx, 0, targetId);

    for (let i = 0; i < orderedIds.length; i++) {
      await client.query("UPDATE products SET sort_order = $1 WHERE id = $2", [
        i + 1,
        orderedIds[i],
      ]);
    }
  });
}

export async function listProducts(
  _req: Request,
  res: Response,
): Promise<void> {
  res.setHeader("Cache-Control", "no-cache");
  const cached = getCached<ProductRow[]>("products:all");
  if (cached) {
    res.json({ status: "success", data: cached });
    return;
  }
  const hasSortOrder = await ensureProductSchema();
  const rows = hasSortOrder
    ? await query<ProductRow>(
        "SELECT id, name, meta, description, price, filters, img, stock, COALESCE(sort_order, id) AS sort_order FROM products ORDER BY COALESCE(sort_order, id) ASC, id ASC",
      )
    : await query<ProductRow>(
        "SELECT id, name, meta, description, price, filters, img, stock FROM products ORDER BY id ASC",
      );
  const mapped = rows.map((row, idx) => mapProduct(row, idx));
  setCached("products:all", mapped, 30_000);
  res.json({ status: "success", data: mapped });
}

export async function getProduct(req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "no-cache");
  const id = parseProductId(req.params.id);
  const cacheKey = `products:${id}`;
  const cached = getCached<ProductRow>(cacheKey);
  if (cached) {
    res.json({ status: "success", data: cached });
    return;
  }
  const hasSortOrder = await ensureProductSchema();
  const rows = await query<ProductRow>(
    hasSortOrder
      ? "SELECT id, name, meta, description, price, filters, img, stock, COALESCE(sort_order, id) AS sort_order FROM products WHERE id = $1"
      : "SELECT id, name, meta, description, price, filters, img, stock FROM products WHERE id = $1",
    [id],
  );
  if (rows.length === 0) throw ApiError.notFound("Product not found");
  const mapped = mapProduct(rows[0]);
  setCached(cacheKey, mapped, 30_000);
  res.json({ status: "success", data: mapped });
}

export async function createProduct(
  req: Request,
  res: Response,
): Promise<void> {
  const b = req.body as ProductRow;
  const hasSortOrder = await ensureProductSchema();

  let newId: number;
  if (hasSortOrder) {
    const maxRows = await query<{ max_order: number }>(
      "SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM products",
    );
    const nextOrder = Number(maxRows[0]?.max_order ?? 0) + 1;
    const inserted = await query<{ id: number }>(
      `INSERT INTO products (name, meta, description, price, filters, img, stock, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        b.name,
        b.meta,
        b.description,
        b.price,
        b.filters,
        b.img,
        b.stock ?? 0,
        nextOrder,
      ],
    );
    newId = inserted[0].id;
    if (typeof b.sort_order === "number" && b.sort_order > 0) {
      await placeProductAtPosition(newId, b.sort_order);
    }
  } else {
    const inserted = await query<{ id: number }>(
      `INSERT INTO products (name, meta, description, price, filters, img, stock)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [b.name, b.meta, b.description, b.price, b.filters, b.img, b.stock ?? 0],
    );
    newId = inserted[0].id;
  }

  invalidateCache("products:");
  res
    .status(201)
    .json({
      status: "success",
      message: "Product added successfully",
      id: newId,
    });
}

export async function updateProduct(
  req: Request,
  res: Response,
): Promise<void> {
  const id = parseProductId(req.params.id);
  const b = req.body as ProductRow;
  const hasSortOrder = await ensureProductSchema();

  const existing = await query<{ img: string; sort_order?: number }>(
    hasSortOrder
      ? "SELECT id, img, COALESCE(sort_order, id) AS sort_order FROM products WHERE id = $1"
      : "SELECT id, img FROM products WHERE id = $1",
    [id],
  );
  if (existing.length === 0) throw ApiError.notFound("Product not found");

  const result = hasSortOrder
    ? await execute(
        `UPDATE products SET name = $1, meta = $2, description = $3, price = $4, filters = $5, img = $6, stock = $7, sort_order = $8
         WHERE id = $9`,
        [
          b.name,
          b.meta,
          b.description,
          b.price,
          b.filters,
          b.img,
          b.stock ?? 0,
          b.sort_order ?? existing[0].sort_order ?? id,
          id,
        ],
      )
    : await execute(
        `UPDATE products SET name = $1, meta = $2, description = $3, price = $4, filters = $5, img = $6, stock = $7
         WHERE id = $8`,
        [
          b.name,
          b.meta,
          b.description,
          b.price,
          b.filters,
          b.img,
          b.stock ?? 0,
          id,
        ],
      );
  if (result.rowCount === 0) throw ApiError.notFound("Product not found");

  if (
    hasSortOrder &&
    typeof b.sort_order === "number" &&
    b.sort_order > 0 &&
    b.sort_order !== existing[0].sort_order
  ) {
    await placeProductAtPosition(id, b.sort_order);
  }

  const oldUrls = (existing[0].img ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const newKeys = new Set(
    b.img
      .split(",")
      .map((s) => extractCloudflareKey(s))
      .filter((k): k is string => Boolean(k)),
  );
  const removed = oldUrls.filter((u) => {
    const k = extractCloudflareKey(u);
    return k && !newKeys.has(k);
  });
  if (removed.length > 0) {
    void cleanupRemovedImages(removed).catch(() => undefined);
  }

  invalidateCache("products:");
  res.json({ status: "success", message: "Product updated successfully" });
}

export async function reorderProducts(
  req: Request,
  res: Response,
): Promise<void> {
  const hasSortOrder = await ensureProductSchema();
  if (!hasSortOrder) {
    throw new ApiError(
      500,
      "Product sequence column could not be initialized.",
    );
  }
  const { orderedIds } = req.body as { orderedIds: number[] };

  const uniqueRequested: number[] = [];
  const seen = new Set<number>();
  for (const rawId of orderedIds) {
    const id = Number(rawId);
    if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id);
      uniqueRequested.push(id);
    }
  }

  const finalOrder = await withTransaction(async (client) => {
    const resRows = await client.query(
      "SELECT id FROM products ORDER BY COALESCE(sort_order, id) ASC, id ASC",
    );
    const existingIds = (resRows.rows as Array<{ id: number }>).map((r) =>
      Number(r.id),
    );
    const existingSet = new Set(existingIds);

    const head = uniqueRequested.filter((id) => existingSet.has(id));
    const headSet = new Set(head);
    const tail = existingIds.filter((id) => !headSet.has(id));
    const combined = [...head, ...tail];

    for (let i = 0; i < combined.length; i++) {
      await client.query("UPDATE products SET sort_order = $1 WHERE id = $2", [
        i + 1,
        combined[i],
      ]);
    }
    return combined;
  });

  invalidateCache("products:");
  res.json({
    status: "success",
    message: "Product display sequence updated",
    data: finalOrder.map((id, index) => ({ id, sort_order: index + 1 })),
  });
}

export async function deleteProduct(
  req: Request,
  res: Response,
): Promise<void> {
  const id = parseProductId(req.params.id);
  const existing = await query<{ img: string }>(
    "SELECT id, name, meta, description, price, filters, img, stock FROM products WHERE id = $1",
    [id],
  );
  if (existing.length === 0) throw ApiError.notFound("Product not found");

  const result = await execute("DELETE FROM products WHERE id = $1", [id]);
  if (result.rowCount === 0) throw ApiError.notFound("Product not found");

  const oldUrls = (existing[0].img ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (oldUrls.length > 0) {
    void cleanupRemovedImages(oldUrls).catch(() => undefined);
  }

  invalidateCache("products:");
  res.json({ status: "success", message: "Product deleted successfully" });
}
