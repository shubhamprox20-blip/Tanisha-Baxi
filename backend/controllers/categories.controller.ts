import type { Request, Response } from "express";
import { execute, isMemoryMode, query, withTransaction } from "../db/pool.js";
import { ApiError } from "../utils/ApiError.js";
import {
  getCached,
  invalidateCache,
  setCached,
} from "../utils/responseCache.js";

export interface CategoryRow {
  id: number;
  slug: string;
  label: string;
  sort_order: number;
}

let categoriesReady = false;
let categoriesInitPromise: Promise<void> | null = null;

function parseCategoryId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw ApiError.badRequest("Invalid category ID");
  }
  return id;
}

async function ensureCategoriesTable(): Promise<void> {
  if (categoriesReady || isMemoryMode()) return;
  if (categoriesInitPromise) return categoriesInitPromise;

  categoriesInitPromise = (async () => {
    await execute(`
      CREATE TABLE IF NOT EXISTS categories (
        id SERIAL PRIMARY KEY,
        slug VARCHAR(80) NOT NULL UNIQUE,
        label VARCHAR(120) NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    const countRows = await query<{ count: number }>(
      "SELECT COUNT(*) AS count FROM categories",
    );
    if (Number(countRows[0]?.count ?? 0) === 0) {
      await execute(`
        INSERT INTO categories (slug, label, sort_order) VALUES
          ('featured', 'Featured', 1),
          ('cherry', 'Tops', 2),
          ('sage', 'Bottoms', 3),
          ('dust', 'Add Ons', 4)
        ON CONFLICT (slug) DO NOTHING
      `);
    }
    categoriesReady = true;
  })().finally(() => {
    categoriesInitPromise = null;
  });

  return categoriesInitPromise;
}

function toSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function splitFilterTokens(filters: string): string[] {
  return filters
    .toLowerCase()
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export async function listCategories(
  _req: Request,
  res: Response,
): Promise<void> {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const cached = getCached<CategoryRow[]>("categories:all");
  if (cached) {
    res.json({ status: "success", data: cached });
    return;
  }
  await ensureCategoriesTable();
  const rows = await query<CategoryRow>(
    "SELECT id, slug, label, sort_order FROM categories ORDER BY sort_order ASC, id ASC",
  );
  setCached("categories:all", rows, 30_000);
  res.json({ status: "success", data: rows });
}

export async function createCategory(
  req: Request,
  res: Response,
): Promise<void> {
  await ensureCategoriesTable();
  const b = req.body as { label: string; slug?: string; sort_order?: number };
  const slug = toSlug(b.slug && b.slug.trim() ? b.slug : b.label);
  if (!slug) {
    throw ApiError.badRequest("Please provide a valid category name.");
  }

  const existing = await query<{ id: number }>(
    "SELECT id FROM categories WHERE slug = $1",
    [slug],
  );
  if (existing.length > 0) {
    throw ApiError.conflict(`A category with key "${slug}" already exists.`);
  }

  const rows = await query<CategoryRow>(
    `INSERT INTO categories (slug, label, sort_order)
     VALUES ($1, $2, $3)
     RETURNING id, slug, label, sort_order`,
    [slug, b.label.trim(), b.sort_order ?? 0],
  );
  invalidateCache("categories:");
  res.status(201).json({
    status: "success",
    message: "Category added successfully",
    data: rows[0],
  });
}

export async function updateCategory(
  req: Request,
  res: Response,
): Promise<void> {
  await ensureCategoriesTable();
  const id = parseCategoryId(req.params.id);
  const existingRows = await query<CategoryRow>(
    "SELECT id, slug, label, sort_order FROM categories WHERE id = $1",
    [id],
  );
  if (existingRows.length === 0) {
    throw ApiError.notFound("Category not found");
  }
  const prev = existingRows[0];

  const b = req.body as { label: string; slug?: string; sort_order?: number };
  const nextSlug = toSlug(b.slug && b.slug.trim() ? b.slug : prev.slug);
  if (!nextSlug) {
    throw ApiError.badRequest("Please provide a valid category key.");
  }

  const conflict = await query<{ id: number }>(
    "SELECT id FROM categories WHERE slug = $1 AND id <> $2",
    [nextSlug, id],
  );
  if (conflict.length > 0) {
    throw ApiError.conflict(
      `A category with key "${nextSlug}" already exists.`,
    );
  }

  const rows = await query<CategoryRow>(
    `UPDATE categories SET slug = $1, label = $2, sort_order = $3 WHERE id = $4
     RETURNING id, slug, label, sort_order`,
    [nextSlug, b.label.trim(), b.sort_order ?? prev.sort_order, id],
  );

  // If the category slug changed, migrate matching product filter tokens automatically.
  if (prev.slug !== nextSlug) {
    const products = await query<{ id: number; filters: string }>(
      "SELECT id, name, meta, description, price, filters, img, stock FROM products ORDER BY id ASC",
    );
    for (const p of products) {
      const tokens = splitFilterTokens(p.filters);
      if (tokens.includes(prev.slug)) {
        const nextTokens = Array.from(
          new Set(tokens.map((t) => (t === prev.slug ? nextSlug : t))),
        );
        await execute("UPDATE products SET filters = $1 WHERE id = $2", [
          nextTokens.join(" "),
          p.id,
        ]);
      }
    }
  }

  invalidateCache("categories:");
  invalidateCache("products:");
  res.json({
    status: "success",
    message: "Category updated successfully",
    data: rows[0],
  });
}

export async function deleteCategory(
  req: Request,
  res: Response,
): Promise<void> {
  await ensureCategoriesTable();
  const id = parseCategoryId(req.params.id);

  await withTransaction(async (client) => {
    const existingRes = await client.query(
      "SELECT id, slug, label, sort_order FROM categories WHERE id = $1",
      [id],
    );
    const existingRows = existingRes.rows as CategoryRow[];
    if (existingRows.length === 0) {
      throw ApiError.notFound("Category not found");
    }
    const cat = existingRows[0];

    await client.query("DELETE FROM categories WHERE id = $1", [id]);

    // Cleanly detach the deleted category token from products without touching other tags.
    const productsRes = await client.query(
      "SELECT id, name, meta, description, price, filters, img, stock FROM products ORDER BY id ASC",
    );
    const products = productsRes.rows as Array<{ id: number; filters: string }>;
    for (const p of products) {
      const tokens = splitFilterTokens(p.filters ?? "");
      if (tokens.includes(cat.slug)) {
        const remaining = tokens.filter((t) => t !== cat.slug);
        await client.query("UPDATE products SET filters = $1 WHERE id = $2", [
          remaining.join(" "),
          p.id,
        ]);
      }
    }
  });

  invalidateCache("categories:");
  invalidateCache("products:");
  res.json({ status: "success", message: "Category deleted successfully" });
}
