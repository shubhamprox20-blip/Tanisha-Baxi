import pg from "pg";
import type { PoolClient } from "pg";
import bcrypt from "bcryptjs";
import { env } from "../config/env.js";

const { Pool, types } = pg;

types.setTypeParser(20, (v) => Number(v)); // int8
types.setTypeParser(1700, (v) => Number(v)); // numeric

// ── In-memory fallback store (used when DATABASE_URL is unset or unreachable) ──
interface MemUser {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  password_hash: string;
  house: string;
  street: string;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
  country: string;
  role: "customer" | "admin";
  created_at: string;
}

interface MemProduct {
  id: number;
  name: string;
  meta: string;
  description: string;
  price: number;
  filters: string;
  img: string;
  stock: number;
  sort_order: number;
  created_at: string;
}

interface MemCartRow {
  id: number;
  user_id: number;
  product_id: number;
  quantity: number;
  created_at: string;
}

interface MemFavRow {
  id: number;
  user_id: number;
  product_id: number;
  created_at: string;
}

interface MemOrder {
  id: number;
  user_id: number | null;
  client_email: string;
  client_name: string | null;
  client_phone: string | null;
  shipping_address: string | null;
  dispatch_status: "pending" | "processing" | "dispatched" | "delivered";
  amount: number;
  currency: string;
  status: "pending" | "paid" | "failed" | "cancelled";
  razorpay_order_id: string | null;
  razorpay_payment_id: string | null;
  razorpay_signature: string | null;
  created_at: string;
  updated_at: string;
}

interface MemOrderItem {
  id: number;
  order_id: number;
  product_id: number | null;
  product_name: string;
  size: string;
  unit_price: number;
  quantity: number;
}

interface MemAppointment {
  id: number;
  client_name: string;
  consultation_type: string;
  appointment_date: string;
  created_at: string;
}

interface MemTraffic {
  id: number;
  date_logged: string;
  unique_visitors: number;
  page_views: number;
}

interface MemCategory {
  id: number;
  slug: string;
  label: string;
  sort_order: number;
  created_at: string;
}

const nowIso = () => new Date().toISOString();
const daysAgoIso = (days: number) =>
  new Date(Date.now() - days * 86400000).toISOString();

const SEED_PRODUCTS: Omit<MemProduct, "created_at" | "sort_order">[] = [
  {
    id: 1,
    name: "Imperial Drape Gown",
    meta: "Couture · Cherry Red",
    description:
      "Structured shoulders meet an elongated silhouette and a fluid lower drape crafted for commanding red-carpet presence.\n\nCut from heavy double-faced mulberry silk in our signature cherry hue, each fold is hand-pinned on the stand to skim the waist before cascading cleanly to the floor. Subtle internal boning maintains sculptural poise from entrance to final toast.\n\nFinished with French seams, a concealed back zip, and custom hem tailoring included upon order. Dry clean only; store on the provided padded atelier hanger.",
    price: 42000,
    filters: "cherry featured",
    img: "/assets/products/imperial-drape-gown.jpg,/assets/products/imperial-drape-gown-2.jpg",
    stock: 10,
  },
  {
    id: 2,
    name: "Sage Corridor Set",
    meta: "Tailoring · Sage Green",
    description:
      "Sharply cut blazer-and-trouser dialogue with soft waist drape — boardroom to evening.",
    price: 28500,
    filters: "sage featured",
    img: "/assets/products/sage-corridor-set.jpg,/assets/products/sage-corridor-set-2.jpg",
    stock: 10,
  },
  {
    id: 3,
    name: "Petal Form Dress",
    meta: "Evening · Dust Pink",
    description:
      "Petal folds in dust pink that open as the body turns — soft sculpture in motion.",
    price: 24800,
    filters: "dust featured",
    img: "/assets/products/petal-form-dress.jpg,/assets/products/petal-form-dress-2.jpg",
    stock: 10,
  },
  {
    id: 4,
    name: "Aureate Lehenga",
    meta: "Bridal · Gold",
    description:
      "Gold-toned silk lehenga with monogram embroidery and an architectural blouse silhouette.",
    price: 85000,
    filters: "gold featured",
    img: "/assets/products/aureate-lehenga.jpg,/assets/products/aureate-lehenga-2.jpg",
    stock: 10,
  },
  {
    id: 5,
    name: "The Ivory Edit",
    meta: "Resort · Ivory",
    description:
      "Three-piece ivory resort set — wide-leg trousers, structured top, and a draped jacket.",
    price: 32000,
    filters: "dark sage featured",
    img: "/assets/products/ivory-resort-edit.jpg,/assets/products/ivory-resort-edit-2.jpg",
    stock: 10,
  },
  {
    id: 6,
    name: "Midnight Column",
    meta: "Evening · Midnight",
    description:
      "A deep navy column gown with gold-thread detail at the neckline — minimal and dramatic.",
    price: 38500,
    filters: "dark featured",
    img: "/assets/products/midnight-column-gown.jpg,/assets/products/midnight-column-gown-2.jpg",
    stock: 10,
  },
  {
    id: 7,
    name: "Crimson Velvet Train",
    meta: "Evening · Cherry Red",
    description:
      "A heavy velvet sweeping gown with a dramatic floor-trailing cape.",
    price: 54000,
    filters: "cherry featured",
    img: "/assets/products/crimson-velvet-train.jpg,/assets/products/crimson-velvet-train-2.jpg",
    stock: 10,
  },
  {
    id: 8,
    name: "Bloodline Corset Dress",
    meta: "Archival · Cherry Red",
    description:
      "Exposed structuring beneath sheer cherry organza with sharp hip panniers.",
    price: 48200,
    filters: "cherry",
    img: "/assets/products/bloodline-corset-dress.jpg,/assets/products/bloodline-corset-dress-2.jpg",
    stock: 10,
  },
  {
    id: 9,
    name: "Olive Silk Wrap",
    meta: "Resort · Sage Green",
    description:
      "A fluid, bias-cut silk dress in washed olive that falls like water.",
    price: 22000,
    filters: "sage",
    img: "/assets/products/olive-silk-wrap.jpg,/assets/products/olive-silk-wrap-2.jpg",
    stock: 10,
  },
  {
    id: 10,
    name: "Rosewater Tulle Skirt",
    meta: "Couture · Dust Pink",
    description:
      "Thirty layers of hand-gathered dust-pink tulle over a structured silk base.",
    price: 65000,
    filters: "dust",
    img: "/assets/products/rosewater-tulle-skirt.jpg,/assets/products/rosewater-tulle-skirt-2.jpg",
    stock: 10,
  },
  {
    id: 11,
    name: "Onyx Draped Blazer",
    meta: "Tailoring · Midnight",
    description:
      "An oversized tailored blazer featuring an asymmetrical silk sash detail.",
    price: 31500,
    filters: "dark dust",
    img: "/assets/products/onyx-draped-blazer.jpg,/assets/products/onyx-draped-blazer-2.jpg",
    stock: 10,
  },
  {
    id: 12,
    name: "Gilded Hourglass Gown",
    meta: "Evening · Gold",
    description:
      "Hand-sequined gold geometric patterns contouring an extreme hourglass form.",
    price: 92000,
    filters: "gold featured",
    img: "/assets/products/gilded-hourglass-gown.jpg,/assets/products/gilded-hourglass-gown-2.jpg",
    stock: 10,
  },
];

const SEED_CATEGORIES: Array<Omit<MemCategory, "created_at">> = [
  { id: 1, slug: "featured", label: "Featured", sort_order: 1 },
  { id: 2, slug: "cherry", label: "Tops", sort_order: 2 },
  { id: 3, slug: "sage", label: "Bottoms", sort_order: 3 },
  { id: 4, slug: "dust", label: "Add Ons", sort_order: 4 },
];

const mem = {
  seq: {
    users: 3,
    products: 12,
    categories: 4,
    cart: 1,
    favorites: 1,
    orders: 2,
    orderItems: 2,
    appointments: 2,
    newsletter: 0,
    traffic: 7,
  },
  users: [
    {
      id: 1,
      first_name: "Tanesha",
      last_name: "Baxi",
      email: env.seed.adminEmail.toLowerCase(),
      phone: "0000000000",
      password_hash: bcrypt.hashSync(env.seed.adminPassword, 10),
      house: "Atelier",
      street: "Studio",
      landmark: null,
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400001",
      country: "India",
      role: "admin",
      created_at: daysAgoIso(30),
    },
    {
      id: 2,
      first_name: "Ananya",
      last_name: "Mehra",
      email: "ananya@example.com",
      phone: "9820112233",
      password_hash: bcrypt.hashSync("password123", 10),
      house: "14 Seaface Villa",
      street: "Worli Sea Face",
      landmark: "Near Worli Fort",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400018",
      country: "India",
      role: "customer",
      created_at: daysAgoIso(12),
    },
  ] as MemUser[],
  products: SEED_PRODUCTS.map((p, idx) => ({
    ...p,
    sort_order: idx + 1,
    created_at: daysAgoIso(20),
  })) as MemProduct[],
  categories: SEED_CATEGORIES.map((c) => ({
    ...c,
    created_at: daysAgoIso(20),
  })) as MemCategory[],
  cart: [] as MemCartRow[],
  favorites: [] as MemFavRow[],
  orders: [
    {
      id: 1,
      user_id: 2,
      client_email: "ananya@example.com",
      client_name: "Ananya Mehra",
      client_phone: "9820112233",
      shipping_address:
        "14 Seaface Villa, Worli Sea Face, Near Worli Fort, Mumbai, Maharashtra - 400018, India",
      dispatch_status: "dispatched",
      amount: 4200000,
      currency: "INR",
      status: "paid",
      razorpay_order_id: "order_demo_1001",
      razorpay_payment_id: "pay_demo_1001",
      razorpay_signature: null,
      created_at: daysAgoIso(4),
      updated_at: daysAgoIso(4),
    },
    {
      id: 2,
      user_id: 2,
      client_email: "ananya@example.com",
      client_name: "Ananya Mehra",
      client_phone: "9820112233",
      shipping_address:
        "14 Seaface Villa, Worli Sea Face, Near Worli Fort, Mumbai, Maharashtra - 400018, India",
      dispatch_status: "pending",
      amount: 8500000,
      currency: "INR",
      status: "paid",
      razorpay_order_id: "order_demo_1002",
      razorpay_payment_id: "pay_demo_1002",
      razorpay_signature: null,
      created_at: daysAgoIso(1),
      updated_at: daysAgoIso(1),
    },
  ] as MemOrder[],
  orderItems: [
    {
      id: 1,
      order_id: 1,
      product_id: 1,
      product_name: "Imperial Drape Gown",
      size: "S",
      unit_price: 42000,
      quantity: 1,
    },
    {
      id: 2,
      order_id: 2,
      product_id: 4,
      product_name: "Aureate Lehenga",
      size: "M",
      unit_price: 85000,
      quantity: 1,
    },
  ] as MemOrderItem[],
  appointments: [
    {
      id: 1,
      client_name: "Ananya Mehra",
      consultation_type: "Bridal Couture Fitting",
      appointment_date: "2026-12-05",
      created_at: daysAgoIso(2),
    },
    {
      id: 2,
      client_name: "Rhea Kapoor",
      consultation_type: "Private Atelier Viewing",
      appointment_date: "2026-12-09",
      created_at: daysAgoIso(1),
    },
  ] as MemAppointment[],
  newsletter: new Set<string>(),
  traffic: [
    { id: 1, date_logged: "Mon", unique_visitors: 184, page_views: 642 },
    { id: 2, date_logged: "Tue", unique_visitors: 212, page_views: 790 },
    { id: 3, date_logged: "Wed", unique_visitors: 249, page_views: 880 },
    { id: 4, date_logged: "Thu", unique_visitors: 230, page_views: 810 },
    { id: 5, date_logged: "Fri", unique_visitors: 318, page_views: 1120 },
    { id: 6, date_logged: "Sat", unique_visitors: 405, page_views: 1490 },
    { id: 7, date_logged: "Sun", unique_visitors: 362, page_views: 1280 },
  ] as MemTraffic[],
  siteSettings: {
    hero_image_url: null as string | null,
    about_brand_image_url: null as string | null,
    about_founder_image_url: null as string | null,
    hero_title: null as string | null,
    hero_subtitle: null as string | null,
    hero_sublabel: null as string | null,
    hero_description: null as string | null,
    hero_cta_text: null as string | null,
    hero_text_align: "left" as "left" | "right",
    updated_at: nowIso(),
  },
};

function memQuery(
  sql: string,
  params: unknown[] = [],
): { rowCount: number; rows: Record<string, unknown>[] } {
  const s = sql.replace(/\s+/g, " ").trim();

  // Health / ping
  if (s === "SELECT 1") return { rowCount: 1, rows: [{ "?column?": 1 }] };

  // ── Users ──
  if (s.startsWith("SELECT id FROM users WHERE email = $1 AND id <> $2")) {
    const email = String(params[0]).toLowerCase();
    const uid = Number(params[1]);
    const rows = mem.users
      .filter((u) => u.email.toLowerCase() === email && u.id !== uid)
      .map((u) => ({ id: u.id }));
    return { rowCount: rows.length, rows };
  }
  if (s.startsWith("SELECT id FROM users WHERE email = $1")) {
    const email = String(params[0]).toLowerCase();
    const rows = mem.users
      .filter((u) => u.email.toLowerCase() === email)
      .map((u) => ({ id: u.id }));
    return { rowCount: rows.length, rows };
  }
  if (s.includes("FROM users WHERE email = $1")) {
    const email = String(params[0]).toLowerCase();
    const rows = mem.users
      .filter((u) => u.email.toLowerCase() === email)
      .map((u) => ({
        id: u.id,
        first_name: u.first_name,
        last_name: u.last_name,
        email: u.email,
        phone: u.phone,
        password_hash: u.password_hash,
        role: u.role,
      }));
    return { rowCount: rows.length, rows };
  }
  if (s.includes("FROM users WHERE id = $1")) {
    const id = Number(params[0]);
    const rows = mem.users
      .filter((u) => u.id === id)
      .map(({ password_hash: _ph, ...rest }) => rest);
    return { rowCount: rows.length, rows };
  }
  if (s.startsWith("INSERT INTO users")) {
    const id = ++mem.seq.users;
    const isAdmin = s.includes("'admin')");
    const u: MemUser = {
      id,
      first_name: String(params[0]),
      last_name: String(params[1]),
      email: String(params[2]).toLowerCase(),
      phone: String(params[3] ?? ""),
      password_hash: String(params[4]),
      house: String(params[5] ?? ""),
      street: String(params[6] ?? ""),
      landmark: isAdmin ? null : params[7] ? String(params[7]) : null,
      city: String(isAdmin ? params[7] : (params[8] ?? "")),
      state: String(isAdmin ? params[8] : (params[9] ?? "")),
      pincode: String(isAdmin ? params[9] : (params[10] ?? "")),
      country: String((isAdmin ? params[10] : params[11]) || "India"),
      role: isAdmin ? "admin" : "customer",
      created_at: nowIso(),
    };
    mem.users.push(u);
    return { rowCount: 1, rows: [{ id }] };
  }
  if (s.startsWith("UPDATE users SET password_hash = $1 WHERE id = $2")) {
    const u = mem.users.find((x) => x.id === Number(params[1]));
    if (!u) return { rowCount: 0, rows: [] };
    u.password_hash = String(params[0]);
    return { rowCount: 1, rows: [] };
  }
  if (s.startsWith("UPDATE users SET")) {
    const u = mem.users.find((x) => x.id === Number(params[11]));
    if (!u) return { rowCount: 0, rows: [] };
    u.first_name = String(params[0]);
    u.last_name = String(params[1]);
    u.email = String(params[2]).toLowerCase();
    u.phone = String(params[3]);
    u.house = String(params[4]);
    u.street = String(params[5]);
    u.landmark = params[6] ? String(params[6]) : null;
    u.city = String(params[7]);
    u.state = String(params[8]);
    u.pincode = String(params[9]);
    u.country = String(params[10] || "India");
    return { rowCount: 1, rows: [] };
  }
  if (s.includes("FROM users u LEFT JOIN orders o")) {
    const rows: Record<string, unknown>[] = [];
    for (const u of mem.users.filter((x) => x.role === "customer")) {
      const userOrders = mem.orders
        .filter((o) => o.user_id === u.id)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      if (userOrders.length === 0) {
        rows.push({
          id: u.id,
          first_name: u.first_name,
          last_name: u.last_name,
          email: u.email,
          phone: u.phone,
          house: u.house,
          street: u.street,
          landmark: u.landmark,
          city: u.city,
          state: u.state,
          pincode: u.pincode,
          country: u.country,
          order_id: null,
        });
      } else {
        for (const o of userOrders) {
          const items = mem.orderItems.filter((oi) => oi.order_id === o.id);
          if (items.length === 0) {
            rows.push({
              id: u.id,
              first_name: u.first_name,
              last_name: u.last_name,
              email: u.email,
              phone: u.phone,
              house: u.house,
              street: u.street,
              landmark: u.landmark,
              city: u.city,
              state: u.state,
              pincode: u.pincode,
              country: u.country,
              order_id: o.id,
              amount: o.amount,
              status: o.status,
              dispatch_status: o.dispatch_status,
              shipping_address: o.shipping_address,
              created_at: o.created_at,
            });
          } else {
            for (const oi of items) {
              rows.push({
                id: u.id,
                first_name: u.first_name,
                last_name: u.last_name,
                email: u.email,
                phone: u.phone,
                house: u.house,
                street: u.street,
                landmark: u.landmark,
                city: u.city,
                state: u.state,
                pincode: u.pincode,
                country: u.country,
                order_id: o.id,
                amount: o.amount,
                status: o.status,
                dispatch_status: o.dispatch_status,
                shipping_address: o.shipping_address,
                created_at: o.created_at,
                product_name: oi.product_name,
                size: oi.size,
                quantity: oi.quantity,
                unit_price: oi.unit_price,
              });
            }
          }
        }
      }
    }
    return { rowCount: rows.length, rows };
  }
  if (s.includes("FROM users ORDER BY id DESC")) {
    const rows = [...mem.users]
      .sort((a, b) => b.id - a.id)
      .map(({ password_hash: _ph, ...rest }) => rest);
    return { rowCount: rows.length, rows };
  }

  // ── Products ──
  if (s.startsWith("SELECT COUNT(*) AS count FROM products")) {
    return { rowCount: 1, rows: [{ count: mem.products.length }] };
  }
  if (
    s.startsWith(
      "SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM products",
    )
  ) {
    const maxOrder = mem.products.reduce(
      (max, p) => Math.max(max, p.sort_order ?? 0),
      0,
    );
    return { rowCount: 1, rows: [{ max_order: maxOrder }] };
  }
  if (s.includes("FROM products ORDER BY")) {
    const rows = [...mem.products]
      .sort(
        (a, b) =>
          (a.sort_order ?? a.id) - (b.sort_order ?? b.id) || a.id - b.id,
      )
      .map((p) => ({ ...p }));
    return { rowCount: rows.length, rows };
  }
  if (s.startsWith("SELECT") && s.includes("FROM products WHERE id = $1")) {
    const p = mem.products.find((x) => x.id === Number(params[0]));
    return { rowCount: p ? 1 : 0, rows: p ? [{ ...p }] : [] };
  }
  if (s.startsWith("INSERT INTO products")) {
    const id = ++mem.seq.products;
    const maxOrder = mem.products.reduce(
      (max, item) => Math.max(max, item.sort_order ?? 0),
      0,
    );
    const p: MemProduct = {
      id,
      name: String(params[0]),
      meta: String(params[1]),
      description: String(params[2]),
      price: Number(params[3]),
      filters: String(params[4]),
      img: String(params[5]),
      stock: Number(params[6] ?? 0),
      sort_order: params[7] != null ? Number(params[7]) : maxOrder + 1,
      created_at: nowIso(),
    };
    mem.products.push(p);
    return { rowCount: 1, rows: [{ id }] };
  }
  if (s.startsWith("UPDATE products SET sort_order = $1 WHERE id = $2")) {
    const p = mem.products.find((x) => x.id === Number(params[1]));
    if (!p) return { rowCount: 0, rows: [] };
    p.sort_order = Number(params[0]);
    return { rowCount: 1, rows: [] };
  }
  if (s.startsWith("UPDATE products SET name = $1")) {
    const hasSortOrder = s.includes("sort_order = $8");
    const idParamIndex = hasSortOrder ? 8 : 7;
    const p = mem.products.find((x) => x.id === Number(params[idParamIndex]));
    if (!p) return { rowCount: 0, rows: [] };
    p.name = String(params[0]);
    p.meta = String(params[1]);
    p.description = String(params[2]);
    p.price = Number(params[3]);
    p.filters = String(params[4]);
    p.img = String(params[5]);
    p.stock = Number(params[6] ?? 0);
    if (hasSortOrder && params[7] != null) {
      p.sort_order = Number(params[7]);
    }
    return { rowCount: 1, rows: [] };
  }
  if (s.startsWith("UPDATE products SET stock = GREATEST")) {
    const p = mem.products.find((x) => x.id === Number(params[1]));
    if (!p) return { rowCount: 0, rows: [] };
    p.stock = Math.max(p.stock - Number(params[0]), 0);
    return { rowCount: 1, rows: [] };
  }
  if (s.startsWith("DELETE FROM products WHERE id = $1")) {
    const idx = mem.products.findIndex((x) => x.id === Number(params[0]));
    if (idx === -1) return { rowCount: 0, rows: [] };
    mem.products.splice(idx, 1);
    return { rowCount: 1, rows: [] };
  }

  // ── Categories ──
  if (s.startsWith("SELECT COUNT(*) AS count FROM categories")) {
    return { rowCount: 1, rows: [{ count: mem.categories.length }] };
  }
  if (s.includes("FROM categories ORDER BY sort_order ASC")) {
    const rows = [...mem.categories]
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
      .map((c) => ({ ...c }));
    return { rowCount: rows.length, rows };
  }
  if (
    s.startsWith(
      "SELECT id, slug, label, sort_order FROM categories WHERE id = $1",
    )
  ) {
    const c = mem.categories.find((x) => x.id === Number(params[0]));
    return { rowCount: c ? 1 : 0, rows: c ? [{ ...c }] : [] };
  }
  if (s.startsWith("SELECT id FROM categories WHERE slug = $1 AND id <> $2")) {
    const slug = String(params[0]).toLowerCase();
    const cid = Number(params[1]);
    const rows = mem.categories
      .filter((c) => c.slug.toLowerCase() === slug && c.id !== cid)
      .map((c) => ({ id: c.id }));
    return { rowCount: rows.length, rows };
  }
  if (s.startsWith("SELECT id FROM categories WHERE slug = $1")) {
    const slug = String(params[0]).toLowerCase();
    const rows = mem.categories
      .filter((c) => c.slug.toLowerCase() === slug)
      .map((c) => ({ id: c.id }));
    return { rowCount: rows.length, rows };
  }
  if (s.startsWith("INSERT INTO categories")) {
    const id = ++mem.seq.categories;
    const c: MemCategory = {
      id,
      slug: String(params[0]).toLowerCase(),
      label: String(params[1]),
      sort_order: Number(params[2] ?? 0),
      created_at: nowIso(),
    };
    mem.categories.push(c);
    return { rowCount: 1, rows: [{ ...c }] };
  }
  if (
    s.startsWith(
      "UPDATE categories SET slug = $1, label = $2, sort_order = $3 WHERE id = $4",
    )
  ) {
    const c = mem.categories.find((x) => x.id === Number(params[3]));
    if (!c) return { rowCount: 0, rows: [] };
    c.slug = String(params[0]).toLowerCase();
    c.label = String(params[1]);
    c.sort_order = Number(params[2] ?? 0);
    return { rowCount: 1, rows: [{ ...c }] };
  }
  if (s.startsWith("DELETE FROM categories WHERE id = $1")) {
    const idx = mem.categories.findIndex((x) => x.id === Number(params[0]));
    if (idx === -1) return { rowCount: 0, rows: [] };
    mem.categories.splice(idx, 1);
    return { rowCount: 1, rows: [] };
  }
  if (s.startsWith("UPDATE products SET filters = $1 WHERE id = $2")) {
    const p = mem.products.find((x) => x.id === Number(params[1]));
    if (!p) return { rowCount: 0, rows: [] };
    p.filters = String(params[0]);
    return { rowCount: 1, rows: [] };
  }

  // ── Cart ──
  if (s.includes("FROM cart c JOIN products p")) {
    const uid = Number(params[0]);
    const rows = mem.cart
      .filter((c) => c.user_id === uid)
      .map((c) => {
        const p = mem.products.find((x) => x.id === c.product_id);
        return p
          ? {
              id: p.id,
              name: p.name,
              price: p.price,
              img: p.img,
              stock: p.stock,
              quantity: c.quantity,
            }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    return { rowCount: rows.length, rows };
  }
  if (s.startsWith("INSERT INTO cart")) {
    const uid = Number(params[0]);
    const pid = Number(params[1]);
    const qty = Number(params[2] ?? 1);
    const existing = mem.cart.find(
      (c) => c.user_id === uid && c.product_id === pid,
    );
    if (existing) {
      if (s.includes("DO UPDATE SET quantity = EXCLUDED.quantity")) {
        existing.quantity = qty;
      } else {
        existing.quantity += qty;
      }
    } else {
      mem.cart.push({
        id: ++mem.seq.cart,
        user_id: uid,
        product_id: pid,
        quantity: qty,
        created_at: nowIso(),
      });
    }
    return { rowCount: 1, rows: [] };
  }
  if (s.startsWith("DELETE FROM cart WHERE user_id = $1 AND product_id = $2")) {
    const uid = Number(params[0]);
    const pid = Number(params[1]);
    const before = mem.cart.length;
    mem.cart = mem.cart.filter(
      (c) => !(c.user_id === uid && c.product_id === pid),
    );
    return { rowCount: before - mem.cart.length, rows: [] };
  }
  if (s.startsWith("DELETE FROM cart WHERE user_id = $1")) {
    const uid = Number(params[0]);
    const before = mem.cart.length;
    mem.cart = mem.cart.filter((c) => c.user_id !== uid);
    return { rowCount: before - mem.cart.length, rows: [] };
  }

  // ── Favorites ──
  if (s.startsWith("SELECT COUNT(*) AS n FROM favorites WHERE user_id = $1")) {
    const uid = Number(params[0]);
    return {
      rowCount: 1,
      rows: [{ n: mem.favorites.filter((f) => f.user_id === uid).length }],
    };
  }
  if (s.includes("FROM favorites f JOIN products p")) {
    const uid = Number(params[0]);
    const rows = mem.favorites
      .filter((f) => f.user_id === uid)
      .reverse()
      .map((f) => mem.products.find((p) => p.id === f.product_id))
      .filter((p): p is MemProduct => Boolean(p))
      .map((p) => ({ ...p }));
    return { rowCount: rows.length, rows };
  }
  if (
    s.startsWith("DELETE FROM favorites WHERE user_id = $1 AND product_id = $2")
  ) {
    const uid = Number(params[0]);
    const pid = Number(params[1]);
    const before = mem.favorites.length;
    mem.favorites = mem.favorites.filter(
      (f) => !(f.user_id === uid && f.product_id === pid),
    );
    return { rowCount: before - mem.favorites.length, rows: [] };
  }
  if (s.startsWith("INSERT INTO favorites")) {
    const uid = Number(params[0]);
    const pid = Number(params[1]);
    if (!mem.favorites.some((f) => f.user_id === uid && f.product_id === pid)) {
      mem.favorites.push({
        id: ++mem.seq.favorites,
        user_id: uid,
        product_id: pid,
        created_at: nowIso(),
      });
    }
    return { rowCount: 1, rows: [] };
  }

  // ── Orders & Order Items ──
  if (s.startsWith("SELECT COUNT(*) AS n FROM orders WHERE user_id = $1")) {
    const uid = Number(params[0]);
    return {
      rowCount: 1,
      rows: [
        {
          n: mem.orders.filter((o) => o.user_id === uid && o.status === "paid")
            .length,
        },
      ],
    };
  }
  if (s.startsWith("SELECT COUNT(*) AS n FROM orders WHERE status = 'paid'")) {
    return {
      rowCount: 1,
      rows: [{ n: mem.orders.filter((o) => o.status === "paid").length }],
    };
  }
  if (
    s.startsWith(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM orders WHERE status = 'paid'",
    )
  ) {
    const total = mem.orders
      .filter((o) => o.status === "paid")
      .reduce((sum, o) => sum + o.amount, 0);
    return { rowCount: 1, rows: [{ total }] };
  }
  if (s.includes("FROM orders WHERE razorpay_order_id = $1")) {
    const rzpId = String(params[0]);
    const o = mem.orders.find((x) => x.razorpay_order_id === rzpId);
    return {
      rowCount: o ? 1 : 0,
      rows: o ? [{ id: o.id, user_id: o.user_id, status: o.status }] : [],
    };
  }
  if (s.startsWith("INSERT INTO orders")) {
    const id = ++mem.seq.orders;
    const o: MemOrder = {
      id,
      user_id: params[0] != null ? Number(params[0]) : null,
      client_email: String(params[1]),
      client_name: params[2] ? String(params[2]) : null,
      client_phone: params[3] ? String(params[3]) : null,
      shipping_address: params[4] ? String(params[4]) : null,
      dispatch_status: "pending",
      amount: Number(params[5]),
      currency: "INR",
      status: "pending",
      razorpay_order_id: params[6] ? String(params[6]) : null,
      razorpay_payment_id: null,
      razorpay_signature: null,
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    mem.orders.push(o);
    return { rowCount: 1, rows: [{ id }] };
  }
  if (s.startsWith("INSERT INTO order_items")) {
    const id = ++mem.seq.orderItems;
    mem.orderItems.push({
      id,
      order_id: Number(params[0]),
      product_id: params[1] != null ? Number(params[1]) : null,
      product_name: String(params[2]),
      size: String(params[3] || "XS"),
      unit_price: Number(params[4]),
      quantity: Number(params[5]),
    });
    return { rowCount: 1, rows: [] };
  }
  if (s.startsWith("UPDATE orders SET status = 'paid'")) {
    const o = mem.orders.find((x) => x.id === Number(params[2]));
    if (!o) return { rowCount: 0, rows: [] };
    o.status = "paid";
    o.razorpay_payment_id = params[0] ? String(params[0]) : null;
    o.razorpay_signature = params[1] ? String(params[1]) : null;
    o.updated_at = nowIso();
    return { rowCount: 1, rows: [] };
  }
  if (s.startsWith("UPDATE orders SET dispatch_status = $1")) {
    const o = mem.orders.find((x) => x.id === Number(params[1]));
    if (!o) return { rowCount: 0, rows: [] };
    o.dispatch_status = String(params[0]) as MemOrder["dispatch_status"];
    o.updated_at = nowIso();
    return {
      rowCount: 1,
      rows: [{ id: o.id, dispatch_status: o.dispatch_status }],
    };
  }
  if (
    s.startsWith(
      "SELECT product_id, quantity FROM order_items WHERE order_id = $1",
    )
  ) {
    const rows = mem.orderItems
      .filter((oi) => oi.order_id === Number(params[0]))
      .map((oi) => ({ product_id: oi.product_id, quantity: oi.quantity }));
    return { rowCount: rows.length, rows };
  }
  if (
    s.includes("FROM orders o JOIN order_items oi") &&
    s.includes("WHERE (o.user_id = $1")
  ) {
    const uid = Number(params[0]);
    const email = String(params[1] ?? "").toLowerCase();
    const rows: Record<string, unknown>[] = [];
    for (const o of mem.orders
      .filter(
        (x) =>
          x.user_id === uid ||
          (email !== "" && x.client_email.toLowerCase() === email),
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at))) {
      for (const oi of mem.orderItems.filter((x) => x.order_id === o.id)) {
        const p = mem.products.find((pr) => pr.id === oi.product_id);
        const expected = new Date(
          new Date(o.created_at).getTime() + 5 * 86400000,
        ).toISOString();
        rows.push({
          id: o.id,
          amount: o.amount,
          currency: o.currency,
          status: o.status,
          dispatch_status: o.dispatch_status,
          shipping_address: o.shipping_address,
          ordered_at: o.created_at,
          product_id: oi.product_id,
          product_name: oi.product_name,
          size: oi.size,
          unit_price: oi.unit_price,
          quantity: oi.quantity,
          img: p?.img ?? null,
          expected_delivery: expected,
        });
      }
    }
    return { rowCount: rows.length, rows };
  }
  if (s.includes("WHERE o.id = $1 AND LOWER(o.client_email) = LOWER($2)")) {
    const id = Number(params[0]);
    const email = String(params[1]).toLowerCase();
    const o = mem.orders.find(
      (x) => x.id === id && x.client_email.toLowerCase() === email,
    );
    if (!o) return { rowCount: 0, rows: [] };
    const productName = mem.orderItems
      .filter((oi) => oi.order_id === o.id)
      .map((oi) => oi.product_name)
      .join(", ");
    return {
      rowCount: 1,
      rows: [
        {
          id: o.id,
          amount: o.amount,
          currency: o.currency,
          status: o.status,
          dispatch_status: o.dispatch_status,
          ordered_at: o.created_at,
          product_name: productName,
        },
      ],
    };
  }
  if (s.includes("FROM orders o") && s.includes("LEFT JOIN order_items oi")) {
    const rows = [...mem.orders]
      .sort((a, b) => b.id - a.id)
      .map((o) => {
        const u = mem.users.find((x) => x.id === o.user_id);
        const fallbackAddress = u
          ? [
              u.house,
              u.street,
              u.landmark,
              u.city,
              u.state,
              u.pincode,
              u.country,
            ]
              .filter(Boolean)
              .join(", ")
          : null;
        return {
          id: o.id,
          client_email: o.client_email,
          client_name:
            o.client_name ||
            (u ? `${u.first_name} ${u.last_name}`.trim() : o.client_email),
          client_phone: o.client_phone || u?.phone || "",
          shipping_address: o.shipping_address || fallbackAddress || null,
          dispatch_status: o.dispatch_status || "pending",
          amount: o.amount,
          currency: o.currency,
          status: o.status,
          ordered_at: o.created_at,
          product_name: mem.orderItems
            .filter((oi) => oi.order_id === o.id)
            .map((oi) => `${oi.product_name} (${oi.size} ×${oi.quantity})`)
            .join(", "),
        };
      });
    return { rowCount: rows.length, rows };
  }
  if (s.includes("AS ltv") && s.includes("FROM orders")) {
    const map = new Map<
      string,
      {
        client_email: string;
        total_orders: number;
        ltvPaise: number;
        last_active: string;
      }
    >();
    for (const o of mem.orders.filter((x) => x.status === "paid")) {
      const prev = map.get(o.client_email);
      if (!prev) {
        map.set(o.client_email, {
          client_email: o.client_email,
          total_orders: 1,
          ltvPaise: o.amount,
          last_active: o.created_at,
        });
      } else {
        prev.total_orders += 1;
        prev.ltvPaise += o.amount;
        if (o.created_at > prev.last_active) prev.last_active = o.created_at;
      }
    }
    const rows = Array.from(map.values())
      .map((c) => ({
        client_email: c.client_email,
        total_orders: c.total_orders,
        ltv: Math.round(c.ltvPaise / 100),
        last_active: c.last_active,
      }))
      .sort((a, b) => b.ltv - a.ltv);
    return { rowCount: rows.length, rows };
  }

  // ── Appointments, Newsletter, Traffic, Site Settings ──
  if (s.startsWith("INSERT INTO appointments")) {
    mem.appointments.push({
      id: ++mem.seq.appointments,
      client_name: String(params[0]),
      consultation_type: String(params[1]),
      appointment_date: String(params[2]),
      created_at: nowIso(),
    });
    return { rowCount: 1, rows: [] };
  }
  if (s.includes("FROM appointments ORDER BY id DESC")) {
    const rows = [...mem.appointments]
      .sort((a, b) => b.id - a.id)
      .map((a) => ({ ...a }));
    return { rowCount: rows.length, rows };
  }
  if (s.startsWith("INSERT INTO newsletter_subscribers")) {
    mem.newsletter.add(String(params[0]).toLowerCase());
    return { rowCount: 1, rows: [] };
  }
  if (s.includes("FROM traffic ORDER BY id DESC LIMIT 7")) {
    const rows = [...mem.traffic]
      .sort((a, b) => b.id - a.id)
      .slice(0, 7)
      .map((t) => ({ ...t }));
    return { rowCount: rows.length, rows };
  }
  if (s.startsWith("UPDATE site_settings SET hero_image_url = $1")) {
    mem.siteSettings.hero_image_url = params[0] ? String(params[0]) : null;
    mem.siteSettings.updated_at = nowIso();
    return { rowCount: 1, rows: [] };
  }
  if (s.startsWith("UPDATE site_settings SET about_brand_image_url = $1")) {
    mem.siteSettings.about_brand_image_url = params[0]
      ? String(params[0])
      : null;
    mem.siteSettings.updated_at = nowIso();
    return { rowCount: 1, rows: [] };
  }
  if (s.startsWith("UPDATE site_settings SET about_founder_image_url = $1")) {
    mem.siteSettings.about_founder_image_url = params[0]
      ? String(params[0])
      : null;
    mem.siteSettings.updated_at = nowIso();
    return { rowCount: 1, rows: [] };
  }
  if (s.startsWith("UPDATE site_settings SET hero_title = $1")) {
    mem.siteSettings.hero_title = params[0] ? String(params[0]) : null;
    mem.siteSettings.hero_subtitle = params[1] ? String(params[1]) : "";
    mem.siteSettings.hero_sublabel = params[2] ? String(params[2]) : "";
    mem.siteSettings.hero_description = params[3] ? String(params[3]) : "";
    mem.siteSettings.hero_cta_text = params[4] ? String(params[4]) : "";
    mem.siteSettings.hero_text_align = params[5] === "right" ? "right" : "left";
    mem.siteSettings.updated_at = nowIso();
    return { rowCount: 1, rows: [] };
  }
  if (s.includes("FROM site_settings WHERE id = 1")) {
    return {
      rowCount: 1,
      rows: [
        {
          hero_image_url: mem.siteSettings.hero_image_url,
          about_brand_image_url: mem.siteSettings.about_brand_image_url,
          about_founder_image_url: mem.siteSettings.about_founder_image_url,
          hero_title: mem.siteSettings.hero_title,
          hero_subtitle: mem.siteSettings.hero_subtitle,
          hero_sublabel: mem.siteSettings.hero_sublabel,
          hero_description: mem.siteSettings.hero_description,
          hero_cta_text: mem.siteSettings.hero_cta_text,
          hero_text_align: mem.siteSettings.hero_text_align,
        },
      ],
    };
  }

  return { rowCount: 0, rows: [] };
}

// ── Real PG Pool or In-Memory Mode ──
let useMemory = !env.databaseUrl;

const isLocalDb = /@(localhost|127\.0\.0\.1)/.test(env.databaseUrl);
export const pool = env.databaseUrl
  ? new Pool({
      connectionString: env.databaseUrl,
      ssl: isLocalDb
        ? undefined
        : { rejectUnauthorized: env.dbSslRejectUnauthorized },
      max: env.dbPoolMax,
    })
  : ({
      query: async (sql: string, params?: unknown[]) => memQuery(sql, params),
      connect: async () => ({
        query: async (sql: string, params?: unknown[]) => memQuery(sql, params),
        release: () => undefined,
      }),
      end: async () => undefined,
      on: () => undefined,
    } as unknown as InstanceType<typeof Pool>);

if (env.databaseUrl) {
  pool.on("error", (err) => {
    console.error("[db] idle client error:", err.message);
  });
}

export function enableMemoryFallback(reason: string): void {
  if (!useMemory) {
    useMemory = true;
    console.warn(`[db] ${reason} — falling back to seeded in-memory store.`);
  }
}

export function isMemoryMode(): boolean {
  return useMemory;
}

/** Run a SELECT and get the rows back. Params are `$1, $2, …` placeholders. */
export async function query<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
): Promise<T[]> {
  if (useMemory) {
    return memQuery(sql, params).rows as T[];
  }
  const result = await pool.query(sql, params as never);
  return result.rows as T[];
}

/**
 * Run a mutating statement. `rowCount` is how many rows were affected, and
 * `rows` carries anything named in a `RETURNING` clause.
 */
export async function execute(
  sql: string,
  params?: unknown[],
): Promise<{ rowCount: number; rows: Record<string, unknown>[] }> {
  if (useMemory) {
    return memQuery(sql, params);
  }
  const result = await pool.query(sql, params as never);
  return { rowCount: result.rowCount ?? 0, rows: result.rows };
}

/**
 * Run `fn` inside a transaction on a single dedicated client, committing on
 * success and rolling back on any throw.
 */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  if (useMemory) {
    const fakeClient = {
      query: async (sql: string, params?: unknown[]) => memQuery(sql, params),
      release: () => undefined,
    } as unknown as PoolClient;
    return fn(fakeClient);
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function assertDbConnection(): Promise<void> {
  if (useMemory) return;
  const client = await pool.connect();
  try {
    await client.query("SELECT 1");
  } finally {
    client.release();
  }
}
