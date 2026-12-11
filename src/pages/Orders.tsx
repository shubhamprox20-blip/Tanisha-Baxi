import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import {
  fetchGoogleAccountOrders,
  type FlattenedOrderItem,
} from "../lib/firebase";
import { getImageInfo } from "../lib/productImage";
import ordersCss from "../styles/orders.css?inline";
import { usePageStyle } from "../hooks/usePageStyle";
import { useThemeToggle } from "../hooks/useTheme";
import { useAuth } from "../context/AuthContext";
import { useStore } from "../context/StoreContext";

function mergeOrders(
  apiOrders: FlattenedOrderItem[],
  googleOrders: FlattenedOrderItem[],
): FlattenedOrderItem[] {
  const map = new Map<string, FlattenedOrderItem>();

  for (const item of googleOrders) {
    const key = `${item.id}:${item.product_id}:${item.size ?? ""}`;
    map.set(key, item);
  }
  for (const item of apiOrders) {
    const key = `${item.id}:${item.product_id}:${item.size ?? ""}`;
    const existing = map.get(key);
    map.set(
      key,
      existing ? { ...existing, ...item, img: item.img || existing.img } : item,
    );
  }

  return Array.from(map.values()).sort(
    (a, b) =>
      new Date(b.ordered_at).getTime() - new Date(a.ordered_at).getTime(),
  );
}

export function Orders() {
  usePageStyle(ordersCss, "tb-orders-style");
  const { user, loading: authLoading } = useAuth();
  const store = useStore();
  const toggleTheme = useThemeToggle();
  const [themeVersion, setThemeVersion] = useState(0);

  const [orders, setOrders] = useState<FlattenedOrderItem[]>([]);
  const [loading, setLoading] = useState(true);

  const navLogo =
    document.documentElement.getAttribute("data-theme") === "dark"
      ? "/assets/TB-04.png"
      : "/assets/TB-05.png";
  void themeVersion;

  function onToggleTheme() {
    toggleTheme();
    setThemeVersion((v) => v + 1);
  }

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setOrders([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    Promise.all([
      api
        .get<FlattenedOrderItem[]>("/orders/mine")
        .then((r) => (r.data as FlattenedOrderItem[]) ?? [])
        .catch(() => [] as FlattenedOrderItem[]),
      fetchGoogleAccountOrders().catch(() => [] as FlattenedOrderItem[]),
    ])
      .then(([apiOrders, googleOrders]) => {
        if (cancelled) return;
        setOrders(mergeOrders(apiOrders, googleOrders));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, authLoading]);

  function effectiveState(order: FlattenedOrderItem): string {
    if (order.status === "cancelled") return "cancelled";
    const ds = (order.dispatch_status || "").toLowerCase();
    if (ds === "delivered") return "delivered";
    if (ds === "dispatched") return "dispatched";
    if (ds === "processing") return "processing";
    if (order.status === "paid") return "paid";
    return "pending";
  }

  function statusLabel(state: string) {
    switch (state) {
      case "paid":
        return "Confirmed";
      case "processing":
        return "Preparing";
      case "dispatched":
        return "Dispatched";
      case "delivered":
        return "Delivered";
      case "cancelled":
        return "Cancelled";
      default:
        return "Pending";
    }
  }

  function statusClass(state: string) {
    switch (state) {
      case "paid":
      case "processing":
        return "prep";
      case "dispatched":
        return "ship";
      case "delivered":
        return "done";
      case "cancelled":
        return "cancel";
      default:
        return "pending";
    }
  }

  return (
    <>
      <header className="orders-nav">
        <Link to="/" aria-label="Home" className="orders-brand">
          <img className="orders-brand-img" src={navLogo} alt="Tanesha Baxi" />
          <span className="orders-brand-text">TANESHA BAXI</span>
        </Link>

        <div className="orders-nav-actions">
          <Link to="/" className="orders-nav-pill">
            ← Collection
          </Link>
          <button
            type="button"
            className="orders-theme-btn"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
          >
            ◐
          </button>
        </div>
      </header>

      <main className="orders-page">
        <div className="orders-hero">
          <div>
            <div className="orders-kicker">Client Archive</div>
            <h1>My Orders</h1>
          </div>
          {user && (
            <div className="orders-account-meta">
              <div>Google Account</div>
              <div className="orders-account-email">{user.email}</div>
            </div>
          )}
        </div>

        {authLoading || loading ? (
          <div className="orders-loader">Retrieving your atelier orders…</div>
        ) : !user ? (
          <div className="empty-orders">
            <h2>Sign in to view your orders</h2>
            <p>
              Sign in with the Google account you used at checkout to view your
              saved orders, delivery address, and dispatch updates.
            </p>
            <button
              type="button"
              className="shop-btn"
              onClick={() => store.openAuthModal()}
            >
              Continue with Google
            </button>
          </div>
        ) : orders.length === 0 ? (
          <div className="empty-orders">
            <h2>No orders yet</h2>
            <p>
              Pieces ordered under {user.email} will appear here with real-time
              dispatch tracking.
            </p>
            <Link to="/#shop" className="shop-btn">
              Explore Collection
            </Link>
          </div>
        ) : (
          <div className="orders-list">
            {orders.map((order, idx) => {
              const imgInfo = getImageInfo(order.img || "");
              const state = effectiveState(order);
              const isPaidOrFurther =
                order.status === "paid" ||
                state === "processing" ||
                state === "dispatched" ||
                state === "delivered";
              const isDispatchedOrDelivered =
                state === "dispatched" || state === "delivered";
              const isDelivered = state === "delivered";

              return (
                <article
                  key={`${order.id}-${order.product_id}-${idx}`}
                  className="order-card"
                >
                  <div className="order-main-row">
                    <div className="order-thumb">
                      {imgInfo.isUploaded && imgInfo.url ? (
                        <img
                          src={imgInfo.url}
                          alt={order.product_name}
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div
                          className={`pmock ${imgInfo.cssClass || "cherry"}`}
                          style={{ width: "100%", height: "100%" }}
                          aria-label={order.product_name}
                        />
                      )}
                    </div>

                    <div className="order-summary">
                      <div className="order-top">
                        <div>
                          <div className="order-ref">
                            Order #TXN-{1000 + order.id}
                          </div>
                          <h3>{order.product_name}</h3>
                        </div>
                        <span className={`status-pill ${statusClass(state)}`}>
                          {statusLabel(state)}
                        </span>
                      </div>

                      <div className="order-price-row">
                        <span className="order-price">
                          ₹
                          {(order.unit_price * order.quantity).toLocaleString(
                            "en-IN",
                          )}
                        </span>
                        <span className="order-specs">
                          Size {order.size || "XS"} · Qty {order.quantity}
                        </span>
                      </div>

                      <div className="order-meta-grid">
                        <div>
                          <strong>Ordered:</strong>{" "}
                          {new Date(order.ordered_at).toLocaleDateString(
                            "en-IN",
                            {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            },
                          )}
                        </div>
                        <div>
                          <strong>Est. Delivery:</strong>{" "}
                          {new Date(order.expected_delivery).toLocaleDateString(
                            "en-IN",
                            {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            },
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {order.shipping_address && (
                    <div className="order-address-line">
                      <strong>Dispatch To</strong>
                      {order.shipping_address}
                    </div>
                  )}

                  <div className="timeline" aria-label="Order progress">
                    <div className="step active">✓ Placed</div>
                    <div className={`step ${isPaidOrFurther ? "active" : ""}`}>
                      ✓ Confirmed
                    </div>
                    <div
                      className={`step ${isDispatchedOrDelivered ? "active" : ""}`}
                    >
                      ✓ Dispatched
                    </div>
                    <div className={`step ${isDelivered ? "active" : ""}`}>
                      ✓ Delivered
                    </div>
                  </div>

                  <div className="order-actions">
                    <Link
                      to={`/product?id=${order.product_id}`}
                      className="action-btn primary"
                    >
                      View Piece
                    </Link>

                    <a
                      href={`https://wa.me/9183268890?text=${encodeURIComponent(
                        `Hi Tanesha Baxi, I need assistance with Order #TXN-${1000 + order.id} (${order.product_name}).`,
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                      className="action-btn"
                    >
                      Concierge Help
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </>
  );
}
