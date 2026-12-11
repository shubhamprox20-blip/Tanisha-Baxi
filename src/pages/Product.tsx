import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import productCss from "../styles/product.css?inline";
import { usePageStyle } from "../hooks/usePageStyle";
import { useThemeToggle } from "../hooks/useTheme";
import { api } from "../lib/api";
import { getProductImages } from "../lib/productImage";
import { useStore, type Product as ProductType } from "../context/StoreContext";

const SIZES = ["XS", "S", "M", "L", "XL", "XXL", "XXXL"];

export function Product() {
  usePageStyle(productCss, "tb-product-style");
  const [params] = useSearchParams();
  const pid = params.get("id");
  const toggleTheme = useThemeToggle();
  const store = useStore();
  const navigate = useNavigate();
  const [product, setProduct] = useState<ProductType | null>(null);
  const [state, setState] = useState<
    "loading" | "ready" | "notfound" | "error" | "none"
  >("loading");
  const [imgIndex, setImgIndex] = useState(0);
  const [size, setSize] = useState("XS");
  const [helpOpen, setHelpOpen] = useState(false);
  const [sizeChartOpen, setSizeChartOpen] = useState(false);
  const [themeVersion, setThemeVersion] = useState(0);
  const [imageViewerOpen, setImageViewerOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [descExpanded, setDescExpanded] = useState(false);
  const [descOverflowing, setDescOverflowing] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const descRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    setImgIndex(0);
    setDescExpanded(false);
    setDescOverflowing(false);
    if (!pid) {
      setState("none");
      return;
    }
    const cachedMatch = store.products.find((item) => String(item.id) === pid);
    if (cachedMatch) {
      setProduct(cachedMatch);
      setState("ready");
    } else {
      setState("loading");
    }
    api
      .get<ProductType>(`/products/${pid}`)
      .then((r) => {
        setProduct(r.data as ProductType);
        setState("ready");
      })
      .catch((e) => {
        if (!cachedMatch) {
          setState(
            (e as { status?: number }).status === 404 ? "notfound" : "error",
          );
        }
      });
  }, [pid]);

  const images = useMemo(() => {
    if (!product) return [];
    return getProductImages(product.img);
  }, [product]);

  useLayoutEffect(() => {
    const el = descRef.current;
    if (!el || descExpanded) return;

    const measure = () => {
      setDescOverflowing(el.scrollHeight > el.clientHeight + 2);
    };
    measure();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [product?.description, descExpanded, state]);

  useEffect(() => {
    if (images.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") {
        setImgIndex((i) => (i - 1 + images.length) % images.length);
      } else if (e.key === "ArrowRight") {
        setImgIndex((i) => (i + 1) % images.length);
      } else if (e.key === "Escape" && imageViewerOpen) {
        setImageViewerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [images.length, imageViewerOpen]);

  const boxClass = product && images.length === 0 ? product.img : "";
  const navLogo =
    document.documentElement.getAttribute("data-theme") === "dark"
      ? "/assets/TB-04.png"
      : "/assets/TB-05.png";
  void themeVersion; // navLogo recomputes when themeVersion changes

  function onToggleTheme() {
    toggleTheme();
    setThemeVersion((v) => v + 1);
  }

  function contactWhatsApp() {
    const name = product?.name ?? "this product";
    const message = `Hi Tanesha Baxi,\n\nI'm interested in "${name}".\n\nI have a few questions regarding:\n\n• Size Recommendation\n• Fabric Details\n• Availability\n• Delivery Time\n\nCould you please assist me? 😊`;
    window.open(
      "https://wa.me/9183268890?text=" + encodeURIComponent(message),
      "_blank",
    );
  }

  return (
    <>
      <header id="header">
        <Link to="/" aria-label="Home" className="nbrand-wrap">
          <img
            id="navLogo"
            className="nbrand-img"
            src={navLogo}
            alt="Tanesha Baxi"
          />
          <span className="nbrand-text">TANESHA BAXI</span>
        </Link>

        <div
          className="nact"
          style={{ display: "flex", alignItems: "center", gap: "12px" }}
        >
          <Link to="/" className="npill">
            <span className="back-text">Back to Collection</span>
            <span className="back-icon">←</span>
          </Link>

          <button
            className="cart-btn"
            aria-label="Shopping Cart"
            onClick={() => navigate("/?openCart=1")}
          >
            🛒
            {store.cartCount > 0 && (
              <span className="cart-badge">{store.cartCount}</span>
            )}
          </button>
          <button
            className="ibtn"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
          >
            ◐
          </button>
        </div>
      </header>

      <div id="product-root">
        {state === "loading" && (
          <div className="loader">Loading piece details...</div>
        )}
        {state === "none" && <div className="loader">No piece selected.</div>}
        {state === "notfound" && <div className="loader">Piece not found.</div>}
        {state === "error" && (
          <div className="loader">
            Backend connection error. Please ensure the server is running.
          </div>
        )}
        {state === "ready" && product && (
          <div className="p-container">
            <div className="p-image-side">
              <div
                className={`p-image-box ${boxClass}`}
                onTouchStart={(e) => {
                  touchStartX.current = e.touches[0]?.clientX ?? null;
                }}
                onTouchEnd={(e) => {
                  if (touchStartX.current === null || images.length <= 1)
                    return;
                  const endX =
                    e.changedTouches[0]?.clientX ?? touchStartX.current;
                  const dx = endX - touchStartX.current;
                  touchStartX.current = null;
                  if (Math.abs(dx) > 36) {
                    setImgIndex((i) =>
                      dx < 0
                        ? (i + 1) % images.length
                        : (i - 1 + images.length) % images.length,
                    );
                  }
                }}
              >
                {images.length > 0 ? (
                  <>
                    <img
                      id="main-product-image"
                      src={images[imgIndex] ?? images[0]}
                      alt={`${product.name} — view ${imgIndex + 1}`}
                      referrerPolicy="no-referrer"
                      onClick={() => {
                        setZoom(1);
                        setImageViewerOpen(true);
                      }}
                      style={{ cursor: "zoom-in" }}
                    />
                    {images.length > 1 && (
                      <>
                        <button
                          type="button"
                          className="p-nav-btn p-nav-prev"
                          onClick={() =>
                            setImgIndex(
                              (i) => (i - 1 + images.length) % images.length,
                            )
                          }
                          aria-label="Previous image"
                        >
                          ‹
                        </button>
                        <button
                          type="button"
                          className="p-nav-btn p-nav-next"
                          onClick={() =>
                            setImgIndex((i) => (i + 1) % images.length)
                          }
                          aria-label="Next image"
                        >
                          ›
                        </button>
                        <div className="p-img-counter" aria-live="polite">
                          {imgIndex + 1} / {images.length}
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <div className="p-fig" />
                )}
              </div>
              {images.length > 1 && (
                <div
                  className="p-thumbs"
                  role="tablist"
                  aria-label="Product gallery views"
                >
                  {images.map((src, idx) => (
                    <button
                      key={`${src}-${idx}`}
                      type="button"
                      role="tab"
                      aria-selected={idx === imgIndex}
                      aria-label={`View image ${idx + 1} of ${images.length}`}
                      className={`p-thumb${idx === imgIndex ? " active" : ""}`}
                      onClick={() => setImgIndex(idx)}
                    >
                      <img
                        src={src}
                        alt={`${product.name} thumbnail ${idx + 1}`}
                        referrerPolicy="no-referrer"
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="p-info-side">
              <div className="p-header-block">
                <div className="p-meta">{product.meta}</div>
                <h1 className="p-title">{product.name}</h1>
                <div className="p-price-row">
                  <span className="p-price">
                    ₹{product.price.toLocaleString("en-IN")}
                  </span>
                  <span className="p-tax-note">
                    Incl. of all taxes · Made to Order
                  </span>
                </div>
              </div>

              {(() => {
                const rawLines = product.description.split("\n");
                const visibleLines = descExpanded
                  ? rawLines
                  : rawLines.filter((line) => line.trim().length > 0);
                const showToggle = descOverflowing || descExpanded;
                return (
                  <>
                    <p
                      ref={descRef}
                      className={`p-desc${!descExpanded ? " clamped" : ""}${showToggle ? " has-toggle" : ""}`}
                    >
                      {visibleLines.map((line, i) => (
                        <span key={i}>
                          {line}
                          {i < visibleLines.length - 1 && <br />}
                        </span>
                      ))}
                    </p>
                    {showToggle && (
                      <button
                        type="button"
                        className="p-read-more"
                        aria-expanded={descExpanded}
                        onClick={() => setDescExpanded((v) => !v)}
                      >
                        {descExpanded ? "Read less" : "Read more"}
                      </button>
                    )}
                  </>
                );
              })()}

              <div className="p-size-section">
                <div className="p-size-header">
                  <div className="p-size-title">Select Size</div>
                  <button
                    type="button"
                    className="size-guide"
                    onClick={() => setSizeChartOpen(true)}
                  >
                    Size Guide
                  </button>
                </div>
                <div className="p-sizes">
                  {SIZES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`size-btn${size === s ? " active" : ""}`}
                      onClick={() => setSize(s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-actions">
                <button
                  type="button"
                  className="bgold"
                  onClick={() => store.checkout(product.id, size)}
                >
                  Buy Now
                </button>
                <button
                  type="button"
                  className="bsec"
                  onClick={() => store.addToCart(product.id, size)}
                >
                  Add to Cart
                </button>
                <button
                  type="button"
                  className="bsec bsec-consult"
                  onClick={() => setHelpOpen(true)}
                >
                  Consult Studio
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Help Dialog */}
      <div
        id="helpDialog"
        className="help-overlay"
        style={{ display: helpOpen ? "flex" : "none" }}
        onClick={(e) => {
          if (e.target === e.currentTarget) setHelpOpen(false);
        }}
      >
        <div className="help-box">
          <button className="help-close" onClick={() => setHelpOpen(false)}>
            ✕
          </button>
          <div className="help-title">Need Assistance?</div>
          <div className="help-subtitle">
            We're here to help you before placing your order.
          </div>
          <div className="help-list">
            <div className="help-item">✔ Size Recommendation</div>
            <div className="help-item">✔ Fabric Details</div>
            <div className="help-item">✔ Shipping Queries</div>
            <div className="help-item">✔ Custom Orders</div>
          </div>
          <button className="wa-chat-btn" onClick={contactWhatsApp}>
            💬 Chat on WhatsApp
          </button>
        </div>
      </div>

      {/* Size Chart Popup */}
      <div
        id="sizeChartModal"
        className="size-chart-modal"
        style={{ display: sizeChartOpen ? "flex" : "none" }}
        onClick={(e) => {
          if (e.target === e.currentTarget) setSizeChartOpen(false);
        }}
      >
        <div className="size-chart-content">
          <button
            className="size-chart-close"
            onClick={() => setSizeChartOpen(false)}
          >
            ✕
          </button>
          <img src="/assets/sizechart.png" alt="Size Chart" />
        </div>
      </div>
      {imageViewerOpen && images[imgIndex] && (
        <div className="image-viewer" onClick={() => setImageViewerOpen(false)}>
          <button
            type="button"
            className="viewer-close"
            onClick={() => setImageViewerOpen(false)}
            aria-label="Close zoom viewer"
          >
            ✕
          </button>

          {images.length > 1 && (
            <>
              <button
                type="button"
                className="viewer-nav viewer-prev"
                aria-label="Previous image"
                onClick={(e) => {
                  e.stopPropagation();
                  setZoom(1);
                  setImgIndex((i) => (i - 1 + images.length) % images.length);
                }}
              >
                ‹
              </button>
              <button
                type="button"
                className="viewer-nav viewer-next"
                aria-label="Next image"
                onClick={(e) => {
                  e.stopPropagation();
                  setZoom(1);
                  setImgIndex((i) => (i + 1) % images.length);
                }}
              >
                ›
              </button>
              <div
                className="viewer-counter"
                onClick={(e) => e.stopPropagation()}
              >
                {imgIndex + 1} / {images.length}
              </div>
            </>
          )}

          <img
            src={images[imgIndex]}
            alt={`${product?.name ?? ""} — view ${imgIndex + 1}`}
            referrerPolicy="no-referrer"
            className="viewer-image"
            style={{
              transform: `scale(${zoom})`,
            }}
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => {
              e.preventDefault();

              if (e.deltaY < 0) setZoom((z) => Math.min(z + 0.2, 5));
              else setZoom((z) => Math.max(z - 0.2, 1));
            }}
          />
        </div>
      )}
    </>
  );
}
