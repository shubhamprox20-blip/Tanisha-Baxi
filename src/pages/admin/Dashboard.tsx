import { useEffect, useState } from "react";
import adminCss from "../../styles/admin.css?inline";
import { usePageStyle } from "../../hooks/usePageStyle";
import { api, assetUrl } from "../../lib/api";
import {
  formatBytes,
  getAutoWebpEnabled,
  optimizeImageWithStats,
  setAutoWebpEnabled,
} from "../../lib/optimizeImage";
import { AdminGate } from "../../components/admin/AdminGate";
import { AdminNav } from "../../components/admin/AdminNav";

import { showToast } from "../../lib/toast";

interface Order {
  id: number;
  product_name: string | null;
  client_email: string;
  client_name?: string | null;
  client_phone?: string | null;
  shipping_address?: string | null;
  dispatch_status?: "pending" | "processing" | "dispatched" | "delivered";
  amount: number;
  status: string;
  ordered_at?: string;
}
interface Appointment {
  id: number;
  client_name: string;
  consultation_type: string;
  appointment_date: string;
}
interface AdminUser {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  city: string;
  state: string;
  country: string;
  role: string;
  created_at: string;
}
interface Dashboard {
  metrics: {
    total_revenue: number;
    total_orders: number;
    today_visitors: number;
  };
  orders: Order[];
  appointments: Appointment[];
}

function DashboardInner() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [uploadingHero, setUploadingHero] = useState(false);
  const [autoWebp, setAutoWebp] = useState<boolean>(() => getAutoWebpEnabled());
  const [heroPreviewUrl, setHeroPreviewUrl] = useState(
    "/assets/hero_banner.jpg",
  );
  const [brandImageUrl, setBrandImageUrl] = useState<string | null>(null);
  const [founderImageUrl, setFounderImageUrl] = useState<string | null>(null);
  const [uploadingAboutTarget, setUploadingAboutTarget] = useState<
    "brand" | "founder" | null
  >(null);
  const [updatingOrderId, setUpdatingOrderId] = useState<number | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    Promise.all([
      api.get<never>("/admin/dashboard"),
      api.get<AdminUser[]>("/admin/users"),
      api.get<never>("/hero-image").catch(() => null),
      api
        .get<{
          brand_image_url?: string | null;
          founder_image_url?: string | null;
        }>("/about-images")
        .catch(() => null),
    ])
      .then(([dash, usr, heroRes, aboutRes]) => {
        setData(dash as unknown as Dashboard);
        setUsers((usr.data as AdminUser[]) ?? []);
        const s = (
          heroRes as unknown as {
            url?: string | null;
            settings?: { hero_image_url?: string | null };
          } | null
        )?.settings;
        const rawUrl =
          s?.hero_image_url ??
          (heroRes as unknown as { url?: string | null } | null)?.url;
        if (typeof rawUrl === "string" && rawUrl.trim() !== "") {
          setHeroPreviewUrl(
            assetUrl(rawUrl.trim()) || "/assets/hero_banner.jpg",
          );
        }
        const aboutData = aboutRes?.data;
        setBrandImageUrl(
          aboutData?.brand_image_url
            ? assetUrl(aboutData.brand_image_url)
            : null,
        );
        setFounderImageUrl(
          aboutData?.founder_image_url
            ? assetUrl(aboutData.founder_image_url)
            : null,
        );
      })
      .catch(() => setError(true));
  }, []);

  async function handleAboutImageUpload(
    target: "brand" | "founder",
    file: File,
  ) {
    const label =
      target === "brand" ? "Brand Heritage image" : "Founder Portrait image";
    try {
      setUploadingAboutTarget(target);
      const optimized = await optimizeImageWithStats(file, {
        maxWidth: 1600,
        maxHeight: 2000,
        quality: 0.85,
        webpOnly: autoWebp,
      });

      if (autoWebp && !optimized.isWebp) {
        showToast(
          "Your browser could not encode this image to WebP. Please upload a WebP image or uncheck Auto-WebP.",
          "error",
        );
        return;
      }

      const form = new FormData();
      form.append("target", target);
      if (autoWebp) {
        form.append("webp_only", "true");
      }
      form.append("file", optimized.file);
      const res = await api.post<never>("/admin/upload-about-image", form);
      const newUrl = (res as unknown as { url?: string }).url;
      if (newUrl) {
        const resolved = assetUrl(newUrl) || newUrl;
        if (target === "brand") setBrandImageUrl(resolved);
        else setFounderImageUrl(resolved);
      }
      try {
        window.localStorage.removeItem("tb_cache_about_images_v1");
      } catch {
        // Ignore storage errors
      }
      const savedNote =
        autoWebp && optimized.originalBytes > optimized.finalBytes
          ? ` (${formatBytes(optimized.originalBytes)} → ${formatBytes(optimized.finalBytes)})`
          : "";
      showToast(
        autoWebp
          ? `${label} uploaded as WebP!${savedNote}`
          : `${label} updated!`,
        "success",
      );
    } catch (err) {
      showToast((err as Error).message || "Upload failed.", "error");
    } finally {
      setUploadingAboutTarget(null);
    }
  }

  async function handleAboutImageReset(target: "brand" | "founder") {
    const label =
      target === "brand" ? "Brand Heritage image" : "Founder Portrait image";
    try {
      setUploadingAboutTarget(target);
      await api.del(`/admin/about-image/${target}`);
      if (target === "brand") setBrandImageUrl(null);
      else setFounderImageUrl(null);
      try {
        window.localStorage.removeItem("tb_cache_about_images_v1");
      } catch {
        // Ignore storage errors
      }
      showToast(`${label} restored to default.`, "success");
    } catch (err) {
      showToast(
        (err as Error).message || "Could not restore default image.",
        "error",
      );
    } finally {
      setUploadingAboutTarget(null);
    }
  }

  async function updateDispatchStatus(
    orderId: number,
    dispatchStatus: "pending" | "processing" | "dispatched" | "delivered",
  ) {
    setUpdatingOrderId(orderId);
    try {
      await api.put(`/admin/orders/${orderId}/dispatch`, {
        dispatch_status: dispatchStatus,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              orders: prev.orders.map((ord) =>
                ord.id === orderId
                  ? { ...ord, dispatch_status: dispatchStatus }
                  : ord,
              ),
            }
          : prev,
      );
      showToast(
        `Order #TXN-${1000 + orderId} updated to ${dispatchStatus}.`,
        "success",
      );
    } catch (err) {
      showToast(
        (err as Error).message || "Could not update dispatch status.",
        "error",
      );
    } finally {
      setUpdatingOrderId(null);
    }
  }

  if (error) {
    return (
      <div className="wrap">
        <div id="loader">
          <span style={{ color: "red" }}>Backend Connection Refused.</span>{" "}
          Ensure the API server is active.
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="wrap">
        <div id="loader">Connecting to backend database...</div>
      </div>
    );
  }

  return (
    <div className="wrap">
      <div id="dcontent">
        <div className="mgrid">
          <div className="mtr">
            <div className="mtr-title">Total Revenue ytd</div>
            <div className="mtr-val">
              ₹{data.metrics.total_revenue.toLocaleString("en-IN")}
            </div>
            <div className="mtr-sub">Paid orders</div>
          </div>
          <div className="mtr">
            <div className="mtr-title">Paid Orders</div>
            <div className="mtr-val">{data.metrics.total_orders}</div>
            <div className="mtr-sub">Confirmed</div>
          </div>
          <div className="mtr">
            <div className="mtr-title">Site Traffic Today</div>
            <div className="mtr-val green">
              {data.metrics.today_visitors.toLocaleString()}
            </div>
            <div className="mtr-sub">Unique global visitors</div>
          </div>
        </div>

        <div style={{ marginBottom: "2.75rem" }}>
          <h2 className="sec-head">Orders &amp; Dispatch</h2>
          <div className="tbl-w">
            <table>
              <thead>
                <tr>
                  <th>Order ID</th>
                  <th>Piece(s)</th>
                  <th>Client &amp; Contact</th>
                  <th>Dispatch Address</th>
                  <th>Value</th>
                  <th>Dispatch Status</th>
                </tr>
              </thead>
              <tbody>
                {data.orders.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      style={{
                        textAlign: "center",
                        color: "var(--mu)",
                        padding: "2rem",
                      }}
                    >
                      No orders placed yet.
                    </td>
                  </tr>
                ) : (
                  data.orders.map((o) => {
                    const ds = o.dispatch_status || "pending";
                    return (
                      <tr key={o.id}>
                        <td>
                          <div style={{ color: "var(--mu)", fontWeight: 500 }}>
                            #TXN-{1000 + o.id}
                          </div>
                          <span
                            className={`st ${o.status.toLowerCase()}`}
                            style={{ marginTop: "0.3rem", fontSize: "0.7rem" }}
                          >
                            {o.status}
                          </span>
                        </td>
                        <td
                          style={{
                            fontFamily: "var(--fd)",
                            fontSize: "1.02rem",
                            minWidth: "170px",
                          }}
                        >
                          {o.product_name ?? "—"}
                        </td>
                        <td style={{ minWidth: "180px" }}>
                          <div style={{ fontWeight: 500 }}>
                            {o.client_name || o.client_email}
                          </div>
                          <div
                            style={{ color: "var(--mu)", fontSize: "0.78rem" }}
                          >
                            {o.client_email}
                          </div>
                          {o.client_phone && (
                            <div
                              style={{
                                color: "var(--gold)",
                                fontSize: "0.78rem",
                                marginTop: "0.15rem",
                              }}
                            >
                              {o.client_phone}
                            </div>
                          )}
                        </td>
                        <td
                          style={{
                            minWidth: "240px",
                            maxWidth: "340px",
                            fontSize: "0.82rem",
                            lineHeight: 1.45,
                          }}
                        >
                          {o.shipping_address ? (
                            <span>{o.shipping_address}</span>
                          ) : (
                            <span
                              style={{
                                color: "var(--mu)",
                                fontStyle: "italic",
                              }}
                            >
                              No address provided
                            </span>
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap", fontWeight: 500 }}>
                          ₹{Math.round(o.amount / 100).toLocaleString("en-IN")}
                        </td>
                        <td style={{ minWidth: "155px" }}>
                          <select
                            className={`dispatch-select ${ds}`}
                            value={ds}
                            disabled={updatingOrderId === o.id}
                            aria-label={`Dispatch status for order #TXN-${1000 + o.id}`}
                            onChange={(e) =>
                              updateDispatchStatus(
                                o.id,
                                e.target.value as
                                  | "pending"
                                  | "processing"
                                  | "dispatched"
                                  | "delivered",
                              )
                            }
                          >
                            <option value="pending">Pending</option>
                            <option value="processing">Processing</option>
                            <option value="dispatched">Dispatched</option>
                            <option value="delivered">Delivered</option>
                          </select>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="main-grid">
          <div>
            <h2 className="sec-head">Atelier Bookings</h2>
            <div className="agrid">
              {data.appointments.map((a) => (
                <div className="acard" key={a.id}>
                  <h4>{a.client_name}</h4>
                  <div className="atype">{a.consultation_type}</div>
                  <div className="adate">{a.appointment_date}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="hero-admin-card">
            <h2 className="sec-head">Homepage Hero Banner</h2>
            <p className="hero-admin-hint">
              Upload a wide horizontal cover photo (recommended 16:9).
            </p>

            {/* Live Horizontal Preview */}
            <div className="hero-admin-preview">
              <img
                src={heroPreviewUrl}
                alt="Homepage hero preview"
                referrerPolicy="no-referrer"
              />
            </div>

            <div className="hero-admin-upload-row">
              <label className="hero-admin-label">
                Cover Image (Cloudflare R2)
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
                  Auto-convert upload to WebP only (smaller size &amp; faster
                  loading)
                </span>
              </label>
              <input
                type="file"
                accept="image/*"
                disabled={uploadingHero}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;

                  try {
                    setUploadingHero(true);
                    const optimized = await optimizeImageWithStats(file, {
                      maxWidth: 1920,
                      maxHeight: 1080,
                      quality: 0.84,
                      webpOnly: autoWebp,
                    });

                    if (autoWebp && !optimized.isWebp) {
                      showToast(
                        "Your browser could not encode this image to WebP. Please upload a WebP image or uncheck Auto-WebP.",
                        "error",
                      );
                      return;
                    }

                    const form = new FormData();
                    if (autoWebp) {
                      form.append("webp_only", "true");
                    }
                    form.append("file", optimized.file);
                    const res = await api.post<never>(
                      "/admin/upload-hero",
                      form,
                    );
                    const newUrl = (res as unknown as { url?: string }).url;
                    if (newUrl) {
                      setHeroPreviewUrl(assetUrl(newUrl) || newUrl);
                    }
                    try {
                      window.localStorage.removeItem("tb_cache_hero_v1");
                    } catch {
                      // Ignore storage errors
                    }
                    const savedNote =
                      autoWebp && optimized.originalBytes > optimized.finalBytes
                        ? ` (${formatBytes(optimized.originalBytes)} → ${formatBytes(optimized.finalBytes)})`
                        : "";
                    showToast(
                      autoWebp
                        ? `Hero cover uploaded as WebP!${savedNote}`
                        : "Hero cover image updated!",
                      "success",
                    );
                  } catch (err) {
                    console.error(err);
                    showToast(
                      (err as Error).message || "Upload failed.",
                      "error",
                    );
                  } finally {
                    e.target.value = "";
                    setUploadingHero(false);
                  }
                }}
              />
              {uploadingHero && (
                <div className="hero-admin-uploading">
                  {autoWebp
                    ? "Converting cover to WebP & uploading to Cloudflare R2…"
                    : "Uploading horizontal cover to Cloudflare R2…"}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="about-admin-section">
          <h2 className="sec-head">About &amp; Founder Page Images</h2>
          <div className="about-admin-grid">
            {/* Option 1: Brand Heritage Image */}
            <div className="hero-admin-card">
              <div className="about-admin-head">
                <div>
                  <label className="hero-admin-label">
                    Option 1 · About the Brand
                  </label>
                  <p className="hero-admin-hint" style={{ marginBottom: 0 }}>
                    Displayed alongside the brand philosophy section on{" "}
                    <code>/about</code>.
                  </p>
                </div>
                {brandImageUrl && (
                  <button
                    type="button"
                    className="about-reset-btn"
                    disabled={uploadingAboutTarget === "brand"}
                    onClick={() => void handleAboutImageReset("brand")}
                  >
                    Restore Default
                  </button>
                )}
              </div>

              <div className="about-admin-preview">
                <img
                  src={brandImageUrl || "/assets/brand_heritage.png"}
                  alt="About the Brand preview"
                  referrerPolicy="no-referrer"
                />
              </div>

              <div className="hero-admin-upload-row">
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
                    Auto-convert upload to WebP only (smaller size &amp; faster
                    loading)
                  </span>
                </label>
                <input
                  type="file"
                  accept="image/*"
                  disabled={uploadingAboutTarget === "brand"}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    await handleAboutImageUpload("brand", file);
                    e.target.value = "";
                  }}
                />
                {uploadingAboutTarget === "brand" && (
                  <div className="hero-admin-uploading">
                    {autoWebp
                      ? "Converting image to WebP & uploading to Cloudflare R2…"
                      : "Uploading image to Cloudflare R2…"}
                  </div>
                )}
              </div>
            </div>

            {/* Option 2: Founder Portrait Image */}
            <div className="hero-admin-card">
              <div className="about-admin-head">
                <div>
                  <label className="hero-admin-label">
                    Option 2 · The Founder Portrait
                  </label>
                  <p className="hero-admin-hint" style={{ marginBottom: 0 }}>
                    Displayed in the founder section (<code>#founder</code>) on{" "}
                    <code>/about</code>.
                  </p>
                </div>
                {founderImageUrl && (
                  <button
                    type="button"
                    className="about-reset-btn"
                    disabled={uploadingAboutTarget === "founder"}
                    onClick={() => void handleAboutImageReset("founder")}
                  >
                    Restore Default
                  </button>
                )}
              </div>

              <div className="about-admin-preview">
                <img
                  src={founderImageUrl || "/assets/founder.png"}
                  alt="Founder Portrait preview"
                  referrerPolicy="no-referrer"
                />
              </div>

              <div className="hero-admin-upload-row">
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
                    Auto-convert upload to WebP only (smaller size &amp; faster
                    loading)
                  </span>
                </label>
                <input
                  type="file"
                  accept="image/*"
                  disabled={uploadingAboutTarget === "founder"}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    await handleAboutImageUpload("founder", file);
                    e.target.value = "";
                  }}
                />
                {uploadingAboutTarget === "founder" && (
                  <div className="hero-admin-uploading">
                    {autoWebp
                      ? "Converting image to WebP & uploading to Cloudflare R2…"
                      : "Uploading image to Cloudflare R2…"}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="users-card">
          <h2
            style={{
              margin: "3rem 0 1.5rem",
              fontFamily: "var(--fd)",
              fontWeight: 300,
              fontSize: "1.8rem",
            }}
          >
            Registered Users
          </h2>
          <div className="tbl-w" style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th>City</th>
                  <th>State</th>
                  <th>Country</th>
                  <th>Role</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>{u.id}</td>
                    <td>
                      {u.first_name} {u.last_name}
                    </td>
                    <td style={{ fontSize: "0.8rem" }}>{u.email}</td>
                    <td>{u.phone || "—"}</td>
                    <td>{u.city || "—"}</td>
                    <td>{u.state || "—"}</td>
                    <td>{u.country || "—"}</td>
                    <td>
                      <span className={`st ${u.role}`}>{u.role}</span>
                    </td>
                    <td style={{ fontSize: "0.8rem", color: "var(--mu)" }}>
                      {u.created_at}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AdminDashboard() {
  usePageStyle(adminCss, "tb-admin-style");
  return (
    <AdminGate>
      <AdminNav active="dashboard" />
      <DashboardInner />
    </AdminGate>
  );
}
