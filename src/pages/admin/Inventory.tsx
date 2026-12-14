import { useEffect, useState, type FormEvent } from "react";
import inventoryCss from "../../styles/inventory.css?inline";
import { usePageStyle } from "../../hooks/usePageStyle";
import { api, assetUrl } from "../../lib/api";
import {
  formatBytes,
  getAutoWebpEnabled,
  optimizeImageWithStats,
  setAutoWebpEnabled,
} from "../../lib/optimizeImage";
import { getProductImages } from "../../lib/productImage";
import { showToast } from "../../lib/toast";
import { useStore } from "../../context/StoreContext";
import { AdminGate } from "../../components/admin/AdminGate";
import { AdminNav } from "../../components/admin/AdminNav";

interface Product {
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

interface Category {
  id: number;
  slug: string;
  label: string;
  sort_order: number;
}

interface MediaItem {
  key: string;
  url: string;
  size: number;
  lastModified: string;
}

const SWATCHES = [
  { value: "gold2", label: "Gold (gold2)" },
  { value: "cherry", label: "Cherry (cherry)" },
  { value: "sage", label: "Sage (sage)" },
  { value: "dust", label: "Dust (dust)" },
  { value: "dark", label: "Midnight Black (dark)" },
  { value: "ivory", label: "Ivory White (ivory)" },
];

const EMPTY = {
  name: "",
  meta: "",
  price: "",
  filters: "",
  img: "gold2",
  stock: "10",
  sort_order: "",
  description: "",
};
const EMPTY_CATEGORY = { label: "", slug: "", sort_order: "0" };

function splitTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function slugifyLabel(label: string): string {
  return label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function productMatchesCategory(p: Product, slug: string): boolean {
  const s = slug.toLowerCase();
  const tokens = splitTokens(p.filters);
  return tokens.includes(s) || p.filters.toLowerCase().includes(s);
}

function InventoryInner() {
  const store = useStore();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState(false);

  // Product modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<Record<string, string>>({ ...EMPTY });
  const [uploaded, setUploaded] = useState<string[]>([]);
  const [urlInput, setUrlInput] = useState("");
  const [uploading, setUploading] = useState(false);
  const [autoWebp, setAutoWebp] = useState<boolean>(() => getAutoWebpEnabled());
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryItems, setLibraryItems] = useState<MediaItem[]>([]);
  const [libraryConfigured, setLibraryConfigured] = useState<boolean | null>(
    null,
  );
  const [migratingMedia, setMigratingMedia] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [orderDrafts, setOrderDrafts] = useState<Record<string, string>>({});
  const [groupMode, setGroupMode] = useState<"grouped" | "all">("grouped");
  const [selectedGroupKey, setSelectedGroupKey] = useState<string>("all");
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});

  // Category modal state
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCatId, setEditingCatId] = useState<number | null>(null);
  const [catForm, setCatForm] = useState<Record<string, string>>({
    ...EMPTY_CATEGORY,
  });
  const [catSlugTouched, setCatSlugTouched] = useState(false);
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<number | null>(
    null,
  );
  const [deletingCatId, setDeletingCatId] = useState<number | null>(null);

  async function load() {
    try {
      const [prodRes, catRes] = await Promise.all([
        api.get<Product[]>("/products"),
        api.get<Category[]>("/categories"),
      ]);
      const loadedProducts = (prodRes.data as Product[]) ?? [];
      setProducts(loadedProducts);
      setOrderDrafts({});
      setCategories((catRes.data as Category[]) ?? []);
    } catch {
      setError(true);
    }
  }
  useEffect(() => {
    void load();
  }, []);

  async function syncStorefront() {
    await Promise.all([store.refreshProducts(), store.refreshCategories()]);
  }

  async function syncExternalImagesToWebp() {
    setMigratingMedia(true);
    try {
      const r = await api.post<{
        migratedCount: number;
        reusedCount: number;
        updatedProducts: number;
        originalBytesTotal: number;
        webpBytesTotal: number;
      }>("/admin/media/migrate-webp", { includeHero: false });
      const report = r.data;
      const savedNote =
        report &&
        report.originalBytesTotal > report.webpBytesTotal &&
        report.webpBytesTotal > 0
          ? ` (${formatBytes(report.originalBytesTotal)} → ${formatBytes(report.webpBytesTotal)})`
          : "";
      showToast(
        (r.message || "Cloudflare WebP migration completed.") + savedNote,
      );
      await load();
      await syncStorefront();
    } catch (err) {
      showToast(
        (err as Error).message || "Could not migrate product images.",
        "error",
      );
    } finally {
      setMigratingMedia(false);
    }
  }

  // ── Product sequence helpers ──────────────────────────────────────────────
  async function commitProductOrder(nextList: Product[], toastMessage: string) {
    if (!products || savingOrder) return;
    const previous = products;
    const normalized = nextList.map((item, idx) => ({
      ...item,
      sort_order: idx + 1,
    }));
    setProducts(normalized);
    setOrderDrafts({});
    setSavingOrder(true);
    try {
      await api.put("/products/reorder", {
        orderedIds: normalized.map((item) => item.id),
      });
      showToast(toastMessage);
      await store.refreshProducts();
    } catch (err) {
      setProducts(previous);
      setOrderDrafts({});
      showToast(
        (err as Error).message || "Could not update product sequence.",
        "error",
      );
    } finally {
      setSavingOrder(false);
    }
  }

  function reorderInList(
    subset: Product[],
    fromIdx: number,
    toIdx: number,
    toastMessage: string,
  ) {
    if (!products || savingOrder) return;
    if (
      fromIdx < 0 ||
      fromIdx >= subset.length ||
      toIdx < 0 ||
      toIdx >= subset.length ||
      fromIdx === toIdx
    ) {
      return;
    }
    const reorderedSubset = [...subset];
    const [moved] = reorderedSubset.splice(fromIdx, 1);
    reorderedSubset.splice(toIdx, 0, moved);

    const subsetIds = new Set(subset.map((p) => p.id));
    const nextProducts = [...products];
    const slotIndices: number[] = [];
    for (let i = 0; i < products.length; i++) {
      if (subsetIds.has(products[i].id)) slotIndices.push(i);
    }
    slotIndices.forEach((globalIdx, k) => {
      if (reorderedSubset[k]) nextProducts[globalIdx] = reorderedSubset[k];
    });

    void commitProductOrder(nextProducts, toastMessage);
  }

  function moveSubsetStep(
    subset: Product[],
    index: number,
    delta: -1 | 1,
    groupLabel?: string,
  ) {
    const target = index + delta;
    if (target < 0 || target >= subset.length) return;
    const moved = subset[index];
    const scope = groupLabel ? ` in ${groupLabel}` : "";
    reorderInList(
      subset,
      index,
      target,
      `"${moved.name}" moved to #${target + 1}${scope}`,
    );
  }

  function moveSubsetToFirst(
    subset: Product[],
    index: number,
    groupLabel?: string,
  ) {
    if (index <= 0) return;
    const moved = subset[index];
    const scope = groupLabel ? ` in ${groupLabel}` : "";
    reorderInList(
      subset,
      index,
      0,
      `"${moved.name}" placed first (#1)${scope}`,
    );
  }

  function moveSubsetToPosition(
    draftKey: string,
    subset: Product[],
    currentIndex: number,
    rawValue: string,
    groupLabel?: string,
  ) {
    if (!products || savingOrder) return;
    const parsed = Number.parseInt(rawValue.trim(), 10);
    if (!Number.isFinite(parsed)) {
      setOrderDrafts((prev) => {
        const next = { ...prev };
        delete next[draftKey];
        return next;
      });
      return;
    }
    const clampedTarget = Math.max(1, Math.min(parsed, subset.length)) - 1;
    if (clampedTarget === currentIndex) {
      setOrderDrafts((prev) => {
        const next = { ...prev };
        delete next[draftKey];
        return next;
      });
      return;
    }
    const moved = subset[currentIndex];
    const scope = groupLabel ? ` in ${groupLabel}` : "";
    reorderInList(
      subset,
      currentIndex,
      clampedTarget,
      `"${moved.name}" moved to #${clampedTarget + 1}${scope}`,
    );
  }

  // ── Product modal handlers ────────────────────────────────────────────────
  function openAdd() {
    setEditingId(null);
    const defaultFilter = categories[0]?.slug ?? "featured";
    const nextPos = String((products?.length ?? 0) + 1);
    setForm({ ...EMPTY, filters: defaultFilter, sort_order: nextPos });
    setUploaded([]);
    setUrlInput("");
    setLibraryOpen(false);
    setModalOpen(true);
  }
  function openEdit(p: Product) {
    setEditingId(p.id);
    const first = (p.img.split(",")[0] || "").trim();
    const isUploaded =
      first.includes(".") || first.startsWith("http") || first.startsWith("/");
    const idx = products ? products.findIndex((item) => item.id === p.id) : -1;
    const currentPos = p.sort_order ?? (idx >= 0 ? idx + 1 : 1);
    setForm({
      name: p.name,
      meta: p.meta,
      price: String(p.price),
      filters: p.filters,
      img: isUploaded ? "gold2" : p.img,
      stock: String(p.stock),
      sort_order: String(currentPos),
      description: p.description,
    });
    setUploaded(
      isUploaded
        ? p.img
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [],
    );
    setUrlInput("");
    setLibraryOpen(false);
    setModalOpen(true);
  }

  async function toggleMediaLibrary() {
    if (libraryOpen) {
      setLibraryOpen(false);
      return;
    }
    setLibraryOpen(true);
    setLibraryLoading(true);
    try {
      const r = await api.get<MediaItem[]>("/admin/media");
      setLibraryItems((r.data as MediaItem[]) ?? []);
      setLibraryConfigured(
        Boolean((r as unknown as { configured?: boolean }).configured),
      );
    } catch (err) {
      showToast(
        (err as Error).message || "Could not load Cloudflare media",
        "error",
      );
    } finally {
      setLibraryLoading(false);
    }
  }

  function toggleLibraryImage(url: string) {
    setUploaded((prev) =>
      prev.includes(url) ? prev.filter((item) => item !== url) : [...prev, url],
    );
  }

  function toggleProductCategory(slug: string) {
    const tokens = splitTokens(form.filters ?? "");
    const exists = tokens.includes(slug.toLowerCase());
    const next = exists
      ? tokens.filter((t) => t !== slug.toLowerCase())
      : [...tokens, slug.toLowerCase()];
    setForm((f) => ({ ...f, filters: next.join(", ") }));
  }

  async function onFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setUploading(true);
    try {
      const optimized = await Promise.all(
        files.map((file) =>
          optimizeImageWithStats(file, {
            maxWidth: 1200,
            maxHeight: 1600,
            quality: 0.82,
            webpOnly: autoWebp,
          }),
        ),
      );

      if (autoWebp && optimized.some((item) => !item.isWebp)) {
        showToast(
          "Your browser could not encode one of the files to WebP. Please upload WebP or turn off Auto-WebP.",
          "error",
        );
        return;
      }

      const fd = new FormData();
      if (autoWebp) {
        fd.append("webp_only", "true");
      }
      for (const item of optimized) {
        fd.append("files", item.file);
      }
      const r = await api.post<never>("/upload-multiple", fd);
      const urls = ((r as unknown as { urls?: string[] }).urls ?? []).filter(
        Boolean,
      );
      setUploaded((prev) => [...prev, ...urls]);

      const origTotal = optimized.reduce(
        (sum, item) => sum + item.originalBytes,
        0,
      );
      const finalTotal = optimized.reduce(
        (sum, item) => sum + item.finalBytes,
        0,
      );
      const savedNote =
        autoWebp && origTotal > finalTotal
          ? ` (${formatBytes(origTotal)} → ${formatBytes(finalTotal)})`
          : "";
      showToast(
        `${urls.length} ${autoWebp ? "WebP " : ""}${urls.length === 1 ? "image" : "images"} added to product gallery${savedNote}`,
      );
    } catch (err) {
      showToast((err as Error).message || "Upload failed", "error");
    } finally {
      e.target.value = "";
      setUploading(false);
    }
  }

  function addImageUrl() {
    const raw = urlInput.trim();
    if (!raw) return;
    const entries = raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s && !/^(javascript|data|vbscript):/i.test(s));
    if (entries.length === 0) {
      showToast("Please enter a valid image URL or path.", "error");
      return;
    }
    setUploaded((prev) => {
      const next = [...prev];
      for (const item of entries) {
        if (!next.includes(item)) next.push(item);
      }
      return next;
    });
    setUrlInput("");
  }

  function moveImage(index: number, delta: -1 | 1) {
    setUploaded((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!(form.filters ?? "").trim()) {
      showToast(
        "Please select or enter at least one category filter.",
        "error",
      );
      return;
    }
    const img = uploaded.length > 0 ? uploaded.join(",") : form.img;
    const parsedOrder = Number.parseInt((form.sort_order ?? "").trim(), 10);
    const payload = {
      name: form.name,
      meta: form.meta,
      description: form.description,
      price: Number(form.price),
      filters: form.filters,
      img,
      stock: Number(form.stock || "0"),
      ...(Number.isFinite(parsedOrder) && parsedOrder > 0
        ? { sort_order: parsedOrder }
        : {}),
    };
    try {
      if (editingId) {
        await api.put(`/products/${editingId}`, payload);
        showToast("Product updated successfully");
      } else {
        await api.post("/products", payload);
        showToast("Product added successfully");
      }
      setModalOpen(false);
      await load();
      await syncStorefront();
    } catch (err) {
      showToast((err as Error).message, "error");
    }
  }

  async function remove(id: number) {
    if (!window.confirm("Delete this piece permanently?")) return;
    try {
      await api.del(`/products/${id}`);
      showToast("Product deleted successfully");
      await load();
      await syncStorefront();
    } catch (err) {
      showToast((err as Error).message, "error");
    }
  }

  // ── Category modal handlers ───────────────────────────────────────────────
  function openAddCategory() {
    setConfirmDeleteCatId(null);
    setEditingCatId(null);
    const nextOrder =
      categories.length > 0
        ? Math.max(...categories.map((c) => c.sort_order)) + 1
        : 1;
    setCatForm({ label: "", slug: "", sort_order: String(nextOrder) });
    setCatSlugTouched(false);
    setCatModalOpen(true);
  }

  function openEditCategory(c: Category) {
    setConfirmDeleteCatId(null);
    setEditingCatId(c.id);
    setCatForm({
      label: c.label,
      slug: c.slug,
      sort_order: String(c.sort_order),
    });
    setCatSlugTouched(true);
    setCatModalOpen(true);
  }

  async function submitCategory(e: FormEvent) {
    e.preventDefault();
    const label = (catForm.label ?? "").trim();
    const slug = (catForm.slug ?? "").trim().toLowerCase();
    const sort_order = Number(catForm.sort_order || "0");
    if (!label) {
      showToast("Category name is required.", "error");
      return;
    }
    try {
      if (editingCatId) {
        await api.put(`/categories/${editingCatId}`, {
          label,
          slug,
          sort_order,
        });
        showToast("Category updated successfully");
      } else {
        await api.post("/categories", {
          label,
          slug: slug || undefined,
          sort_order,
        });
        showToast("Category added successfully");
      }
      setCatModalOpen(false);
      await load();
      await syncStorefront();
    } catch (err) {
      showToast((err as Error).message, "error");
    }
  }

  async function removeCategory(c: Category) {
    if (deletingCatId === c.id) return;
    setDeletingCatId(c.id);
    setConfirmDeleteCatId(null);
    try {
      await api.del(`/categories/${c.id}`);
      const slugLower = c.slug.toLowerCase();
      setCategories((prev) => prev.filter((item) => item.id !== c.id));
      setProducts((prev) =>
        prev
          ? prev.map((p) => {
              const tokens = splitTokens(p.filters);
              if (!tokens.includes(slugLower)) return p;
              return {
                ...p,
                filters: tokens.filter((t) => t !== slugLower).join(" "),
              };
            })
          : prev,
      );
      setSelectedGroupKey((prev) => (prev === c.slug ? "all" : prev));
      showToast(`Category "${c.label}" deleted`);
      await Promise.all([load(), syncStorefront()]);
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setDeletingCatId(null);
    }
  }

  const set = (k: string) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  if (error)
    return (
      <div className="wrap">
        <div id="loader">
          <span style={{ color: "red" }}>Backend Connection Refused.</span>{" "}
          Ensure the API server is active.
        </div>
      </div>
    );
  if (!products)
    return (
      <div className="wrap">
        <div id="loader">Fetching Master Inventory...</div>
      </div>
    );

  const catLabelBySlug = new Map(
    categories.map((c) => [c.slug.toLowerCase(), c.label]),
  );
  const selectedTokens = splitTokens(form.filters ?? "");
  const globalIndexById = new Map(products.map((p, idx) => [p.id, idx]));

  const categoryGroups: Array<{
    key: string;
    label: string;
    slug: string;
    items: Product[];
  }> = categories.map((c) => ({
    key: c.slug,
    label: c.label,
    slug: c.slug,
    items: products.filter((p) => productMatchesCategory(p, c.slug)),
  }));
  const uncategorizedProducts = products.filter(
    (p) => !categories.some((c) => productMatchesCategory(p, c.slug)),
  );
  if (uncategorizedProducts.length > 0) {
    categoryGroups.push({
      key: "__uncategorized",
      label: "Other / Uncategorized",
      slug: "",
      items: uncategorizedProducts,
    });
  }

  const activeGroupKey =
    selectedGroupKey === "all" ||
    categoryGroups.some((g) => g.key === selectedGroupKey)
      ? selectedGroupKey
      : "all";
  const visibleGroups =
    activeGroupKey === "all"
      ? categoryGroups
      : categoryGroups.filter((g) => g.key === activeGroupKey);

  function renderProductRow(
    p: Product,
    index: number,
    subset: Product[],
    groupKey: string,
    groupLabel?: string,
  ) {
    const tokens = splitTokens(p.filters);
    const imgs = getProductImages(p.img);
    const draftKey = `${groupKey}:${p.id}`;
    const draftVal = orderDrafts[draftKey] ?? String(index + 1);
    const globalPos = (globalIndexById.get(p.id) ?? index) + 1;

    return (
      <tr key={draftKey}>
        <td>
          <div className="seq-cell">
            <input
              type="number"
              min={1}
              max={subset.length}
              className="seq-input"
              aria-label={`Display position for ${p.name}${groupLabel ? ` in ${groupLabel}` : ""}`}
              value={draftVal}
              disabled={savingOrder}
              onChange={(e) =>
                setOrderDrafts((prev) => ({
                  ...prev,
                  [draftKey]: e.target.value,
                }))
              }
              onBlur={(e) =>
                moveSubsetToPosition(
                  draftKey,
                  subset,
                  index,
                  e.target.value,
                  groupLabel,
                )
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  moveSubsetToPosition(
                    draftKey,
                    subset,
                    index,
                    (e.target as HTMLInputElement).value,
                    groupLabel,
                  );
                }
              }}
            />
            <div className="seq-arrows">
              <button
                type="button"
                className="seq-btn"
                disabled={savingOrder || index === 0}
                aria-label={`Move ${p.name} up`}
                title="Move up"
                onClick={() => moveSubsetStep(subset, index, -1, groupLabel)}
              >
                ↑
              </button>
              <button
                type="button"
                className="seq-btn"
                disabled={savingOrder || index === subset.length - 1}
                aria-label={`Move ${p.name} down`}
                title="Move down"
                onClick={() => moveSubsetStep(subset, index, 1, groupLabel)}
              >
                ↓
              </button>
            </div>
            {index === 0 ? (
              <span className="seq-first-label">First</span>
            ) : (
              <button
                type="button"
                className="seq-top-btn"
                disabled={savingOrder}
                title={
                  groupLabel
                    ? `Put first in ${groupLabel}`
                    : "Put first overall"
                }
                onClick={() => moveSubsetToFirst(subset, index, groupLabel)}
              >
                Put First
              </button>
            )}
          </div>
        </td>
        <td>
          <div className="tbl-piece">
            {imgs[0] && (
              <img
                src={imgs[0]}
                alt={p.name}
                referrerPolicy="no-referrer"
                className="tbl-thumb"
              />
            )}
            <div>
              <div style={{ fontFamily: "var(--fd)", fontSize: "1.02rem" }}>
                {p.name}
              </div>
              <span className="tbl-photo-count">
                #{p.id} · {groupLabel ? `Overall #${globalPos} · ` : ""}
                {imgs.length > 0
                  ? `${imgs.length} ${imgs.length === 1 ? "photo" : "photos"}`
                  : "Color swatch"}
              </span>
            </div>
          </div>
        </td>
        <td style={{ color: "var(--mu)", fontSize: "0.85rem" }}>{p.meta}</td>
        <td className="tbl-num">₹{p.price.toLocaleString("en-IN")}</td>
        <td className="tbl-num">{p.stock}</td>
        <td className="tbl-cats">
          {tokens.map((t, i) => (
            <span key={t}>
              {i > 0 && (
                <span className="tbl-sep" aria-hidden="true">
                  {" "}
                  ·{" "}
                </span>
              )}
              <span>{catLabelBySlug.get(t) ?? t}</span>
            </span>
          ))}
        </td>
        <td>
          <button
            className="btn-submit"
            style={{ padding: "0.4rem 0.9rem", marginRight: "0.5rem" }}
            onClick={() => openEdit(p)}
          >
            Edit
          </button>
          <button
            className="btn-cancel"
            style={{ padding: "0.4rem 0.9rem" }}
            onClick={() => remove(p.id)}
          >
            Delete
          </button>
        </td>
      </tr>
    );
  }

  return (
    <div className="wrap">
      <div id="dcontent">
        {/* ── CATEGORIES MANAGEMENT SECTION ── */}
        <section className="cat-section">
          <div className="sec-head">
            <div>Collection Categories</div>
            <button className="btn-add" onClick={openAddCategory}>
              + Add Category
            </button>
          </div>
          <div className="cat-grid">
            {categories.map((c) => {
              const count = products.filter((p) =>
                splitTokens(p.filters).includes(c.slug.toLowerCase()),
              ).length;
              const isConfirming = confirmDeleteCatId === c.id;
              const isDeleting = deletingCatId === c.id;
              return (
                <div className="cat-card" key={c.id}>
                  <div className="cat-card-top">
                    <div className="cat-label">{c.label}</div>
                    <span className="cat-order">Order #{c.sort_order}</span>
                  </div>
                  <div className="cat-meta-row">
                    <span className="cat-slug">{c.slug}</span>
                    <span>
                      {count} {count === 1 ? "piece" : "pieces"}
                    </span>
                  </div>
                  <div className="cat-actions">
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          className="btn-danger-confirm"
                          disabled={isDeleting}
                          onClick={() => void removeCategory(c)}
                        >
                          {isDeleting ? "Deleting…" : "Confirm Delete"}
                        </button>
                        <button
                          type="button"
                          className="btn-cancel"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteCatId(null)}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn-submit"
                          disabled={isDeleting}
                          onClick={() => openEditCategory(c)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn-cancel"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteCatId(c.id)}
                        >
                          {isDeleting ? "Deleting…" : "Delete"}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
            {categories.length === 0 && (
              <div
                style={{
                  color: "var(--mu)",
                  fontStyle: "italic",
                  padding: "1rem 0",
                }}
              >
                No categories configured yet. Click “+ Add Category” to create
                one.
              </div>
            )}
          </div>
        </section>

        {/* ── PRODUCTS MASTER TABLE ── */}
        <div className="sec-head">
          <div>
            <div>Catalogue Master Data</div>
            <p className="sec-sub">
              Grouped by category so you can adjust display order directly
              within each collection or across all pieces.
            </p>
          </div>
          <div className="sec-head-actions">
            <button
              type="button"
              className="btn-sync-webp"
              disabled={migratingMedia}
              onClick={() => void syncExternalImagesToWebp()}
            >
              {migratingMedia
                ? "Converting to R2 WebP…"
                : "Sync Images → Cloudflare WebP"}
            </button>
            <button className="btn-add" onClick={openAdd}>
              + Add New Piece
            </button>
          </div>
        </div>

        <div className="tbl-w">
          <div className="tbl-toolbar">
            <div
              className="tbl-seg"
              role="tablist"
              aria-label="Product grouping mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={groupMode === "grouped"}
                className={`tbl-seg-btn${groupMode === "grouped" ? " active" : ""}`}
                onClick={() => setGroupMode("grouped")}
              >
                By Category
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={groupMode === "all"}
                className={`tbl-seg-btn${groupMode === "all" ? " active" : ""}`}
                onClick={() => setGroupMode("all")}
              >
                All Pieces ({products.length})
              </button>
            </div>

            {groupMode === "grouped" && categoryGroups.length > 0 && (
              <div
                className="tbl-group-tabs"
                aria-label="Filter category group"
              >
                <button
                  type="button"
                  className={`tbl-group-tab${activeGroupKey === "all" ? " active" : ""}`}
                  onClick={() => setSelectedGroupKey("all")}
                >
                  All Groups
                </button>
                {categoryGroups.map((g) => (
                  <button
                    key={g.key}
                    type="button"
                    className={`tbl-group-tab${activeGroupKey === g.key ? " active" : ""}`}
                    onClick={() => {
                      setSelectedGroupKey(g.key);
                      setCollapsedGroups((prev) => ({
                        ...prev,
                        [g.key]: false,
                      }));
                    }}
                  >
                    {g.label} ({g.items.length})
                  </button>
                ))}
              </div>
            )}
          </div>

          <table>
            <thead>
              <tr>
                <th>Sequence</th>
                <th>Garment Name</th>
                <th>Category Meta</th>
                <th>Display Price</th>
                <th>Stock</th>
                <th>Categories</th>
                <th>Actions</th>
              </tr>
            </thead>
            {groupMode === "all" ? (
              <tbody>
                {products.map((p, idx) =>
                  renderProductRow(p, idx, products, "all"),
                )}
              </tbody>
            ) : (
              visibleGroups.map((group) => {
                const isCollapsed = Boolean(collapsedGroups[group.key]);
                return (
                  <tbody key={group.key}>
                    <tr className="cat-group-row">
                      <td colSpan={7}>
                        <button
                          type="button"
                          className="cat-group-toggle"
                          aria-expanded={!isCollapsed}
                          onClick={() =>
                            setCollapsedGroups((prev) => ({
                              ...prev,
                              [group.key]: !prev[group.key],
                            }))
                          }
                        >
                          <span className="cat-group-title">{group.label}</span>
                          <span className="cat-group-meta">
                            {group.items.length}{" "}
                            {group.items.length === 1 ? "piece" : "pieces"}
                            {group.slug ? ` · ${group.slug}` : ""}
                          </span>
                          <span
                            className="cat-group-chevron"
                            aria-hidden="true"
                          >
                            {isCollapsed ? "Show" : "Hide"}
                          </span>
                        </button>
                      </td>
                    </tr>
                    {!isCollapsed &&
                      (group.items.length === 0 ? (
                        <tr className="cat-group-empty">
                          <td colSpan={7}>
                            No pieces assigned to {group.label} yet.
                          </td>
                        </tr>
                      ) : (
                        group.items.map((p, idx) =>
                          renderProductRow(
                            p,
                            idx,
                            group.items,
                            group.key,
                            group.label,
                          ),
                        )
                      ))}
                  </tbody>
                );
              })
            )}
          </table>
        </div>
      </div>

      {/* ── PRODUCT ADD / EDIT MODAL ── */}
      <div className={`tb-modal${modalOpen ? " open" : ""}`}>
        <div className="tb-modal-overlay" onClick={() => setModalOpen(false)} />
        <div className="tb-modal-box">
          <button
            className="tb-modal-close"
            aria-label="Close modal"
            onClick={() => setModalOpen(false)}
          >
            &times;
          </button>
          <h2 className="tb-modal-title">
            {editingId
              ? "Edit Haute Couture Piece"
              : "Add New Haute Couture Piece"}
          </h2>
          <form onSubmit={submit}>
            <div className="form-group">
              <label>Garment Name</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={set("name")}
                placeholder="e.g. The Monogram Drape"
              />
            </div>
            <div className="form-group">
              <label>Category / Meta</label>
              <input
                type="text"
                required
                value={form.meta}
                onChange={set("meta")}
                placeholder="e.g. SARI · GOLD EMBROIDERY"
              />
            </div>
            <div className="form-group">
              <label>Display Price (INR)</label>
              <input
                type="number"
                required
                min="0"
                value={form.price}
                onChange={set("price")}
                placeholder="e.g. 135000"
              />
            </div>
            <div className="form-row-split">
              <div className="form-group">
                <label>Stock Quantity</label>
                <input
                  type="number"
                  required
                  min="0"
                  value={form.stock}
                  onChange={set("stock")}
                  placeholder="e.g. 10"
                />
              </div>
              <div className="form-group">
                <label>Display Sequence (#1 appears first)</label>
                <input
                  type="number"
                  min="1"
                  max={(products?.length ?? 0) + 1}
                  value={form.sort_order}
                  onChange={set("sort_order")}
                  placeholder="e.g. 1"
                />
              </div>
            </div>
            <div className="form-group">
              <label>Categories &amp; Engine Filters</label>
              {categories.length > 0 && (
                <div className="cat-chips">
                  {categories.map((c) => {
                    const active = selectedTokens.includes(
                      c.slug.toLowerCase(),
                    );
                    return (
                      <button
                        type="button"
                        key={c.id}
                        className={`cat-chip${active ? " active" : ""}`}
                        onClick={() => toggleProductCategory(c.slug)}
                      >
                        {active ? "✓ " : ""}
                        {c.label}
                      </button>
                    );
                  })}
                </div>
              )}
              <input
                type="text"
                required
                value={form.filters}
                onChange={set("filters")}
                placeholder="e.g. featured, cherry, bridal"
              />
            </div>
            <div className="form-group">
              <label>Swatch Color CSS Class / Background</label>
              <select
                value={form.img}
                onChange={set("img")}
                disabled={uploaded.length > 0}
              >
                {SWATCHES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>
                Upload Product Gallery Images (Cloudflare R2 · Select multiple
                files)
              </label>
              <label className="webp-toggle-row">
                <input
                  type="checkbox"
                  checked={autoWebp}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setAutoWebp(next);
                    setAutoWebpEnabled(next);
                  }}
                />
                <span>
                  Auto-convert uploads to WebP only (smaller size &amp; faster
                  loading)
                </span>
              </label>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={onFiles}
                disabled={uploading}
              />
              {uploading && (
                <div
                  style={{
                    fontSize: "0.8rem",
                    color: "var(--mu)",
                    marginTop: "0.4rem",
                  }}
                >
                  {autoWebp
                    ? "Converting to WebP & uploading to Cloudflare R2…"
                    : "Uploading selected images to Cloudflare R2…"}
                </div>
              )}
              <div className="url-add-row">
                <input
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addImageUrl();
                    }
                  }}
                  placeholder="Or paste Cloudflare / image URL (comma-separated supported)"
                />
                <button
                  type="button"
                  className="btn-cancel"
                  onClick={addImageUrl}
                >
                  + Add URL
                </button>
                <button
                  type="button"
                  className="btn-cancel"
                  onClick={() => void toggleMediaLibrary()}
                >
                  {libraryOpen ? "Hide R2 Library" : "Browse R2"}
                </button>
              </div>
              {libraryOpen && (
                <div className="r2-library-panel">
                  {libraryLoading ? (
                    <div className="r2-library-empty">
                      Loading images from Cloudflare R2…
                    </div>
                  ) : libraryItems.length === 0 ? (
                    <div className="r2-library-empty">
                      {libraryConfigured
                        ? "No images found in your Cloudflare R2 bucket yet. Upload files above to store them."
                        : "Add your Cloudflare R2 environment variables in Secrets to browse bucket images, or upload files above for preview."}
                    </div>
                  ) : (
                    <div className="r2-library-grid">
                      {libraryItems.map((item) => {
                        const selected = uploaded.includes(item.url);
                        const label = item.key.split("/").pop() ?? item.key;
                        return (
                          <button
                            key={item.key}
                            type="button"
                            className={`r2-library-item${selected ? " selected" : ""}`}
                            onClick={() => toggleLibraryImage(item.url)}
                            title={item.key}
                          >
                            <img
                              src={assetUrl(item.url)}
                              alt={label}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                            />
                            <span className="r2-library-badge">
                              {selected ? "✓ Added" : "+ Use"}
                            </span>
                            <span className="r2-library-name">{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
            {uploaded.length > 0 && (
              <div className="form-group">
                <label>
                  Product Gallery ({uploaded.length}{" "}
                  {uploaded.length === 1 ? "image" : "images"} · #1 is Main
                  Cover)
                </label>
                <div className="image-preview-container">
                  {uploaded.filter(Boolean).map((u, i) => (
                    <div key={`${u}-${i}`} className="preview-item">
                      <img
                        src={assetUrl(u)}
                        alt={`Gallery ${i + 1}`}
                        referrerPolicy="no-referrer"
                      />
                      <span className="preview-number">{i + 1}</span>
                      {i === 0 && <span className="preview-main">Cover</span>}
                      <button
                        type="button"
                        className="preview-remove"
                        aria-label={`Remove image ${i + 1}`}
                        onClick={() =>
                          setUploaded((p) => p.filter((_, idx) => idx !== i))
                        }
                      >
                        ×
                      </button>
                      <div className="preview-reorder">
                        <button
                          type="button"
                          disabled={i === 0}
                          aria-label="Move image earlier"
                          onClick={() => moveImage(i, -1)}
                        >
                          ‹
                        </button>
                        <button
                          type="button"
                          disabled={i === uploaded.length - 1}
                          aria-label="Move image later"
                          onClick={() => moveImage(i, 1)}
                        >
                          ›
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="form-group">
              <label>Piece Description</label>
              <textarea
                rows={3}
                required
                value={form.description}
                onChange={set("description")}
                placeholder="Describe the intricate craftsmanship, texture, drape..."
              />
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "1rem",
                marginTop: "1.5rem",
              }}
            >
              <button
                type="button"
                className="btn-cancel"
                onClick={() => setModalOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn-submit">
                {editingId ? "Save Changes" : "Submit Piece"}
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* ── CATEGORY ADD / EDIT MODAL ── */}
      <div className={`tb-modal${catModalOpen ? " open" : ""}`}>
        <div
          className="tb-modal-overlay"
          onClick={() => setCatModalOpen(false)}
        />
        <div
          className="tb-modal-box"
          style={{ width: "min(480px, calc(100% - 2rem))" }}
        >
          <button
            className="tb-modal-close"
            aria-label="Close modal"
            onClick={() => setCatModalOpen(false)}
          >
            &times;
          </button>
          <h2 className="tb-modal-title">
            {editingCatId ? "Edit Category" : "Add New Category"}
          </h2>
          <form onSubmit={submitCategory}>
            <div className="form-group">
              <label>Category Name (shown on storefront)</label>
              <input
                type="text"
                required
                value={catForm.label}
                onChange={(e) => {
                  const label = e.target.value;
                  setCatForm((f) => ({
                    ...f,
                    label,
                    slug:
                      !catSlugTouched && !editingCatId
                        ? slugifyLabel(label)
                        : f.slug,
                  }));
                }}
                placeholder="e.g. Bridal Couture"
              />
            </div>
            <div className="form-group">
              <label>Filter Key / Slug</label>
              <input
                type="text"
                required
                pattern="[a-z0-9-]+"
                title="Lowercase letters, numbers, and hyphens only"
                value={catForm.slug}
                onChange={(e) => {
                  setCatSlugTouched(true);
                  setCatForm((f) => ({
                    ...f,
                    slug: e.target.value
                      .toLowerCase()
                      .replace(/[^a-z0-9-]/g, ""),
                  }));
                }}
                placeholder="e.g. bridal-couture"
              />
              <small style={{ color: "var(--mu)", fontSize: "0.75rem" }}>
                Used to match products to this category. Changing this on an
                existing category updates linked products automatically.
              </small>
            </div>
            <div className="form-group">
              <label>Display Order</label>
              <input
                type="number"
                required
                min="0"
                value={catForm.sort_order}
                onChange={(e) =>
                  setCatForm((f) => ({ ...f, sort_order: e.target.value }))
                }
              />
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "1rem",
                marginTop: "1.5rem",
              }}
            >
              <button
                type="button"
                className="btn-cancel"
                onClick={() => setCatModalOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn-submit">
                {editingCatId ? "Save Category" : "Create Category"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

export function Inventory() {
  usePageStyle(inventoryCss, "tb-inventory-style");
  return (
    <AdminGate>
      <AdminNav active="inventory" />
      <InventoryInner />
    </AdminGate>
  );
}
