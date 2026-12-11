import { useEffect, useState, type FormEvent } from "react";
import {
  Link,
  useLocation,
  useSearchParams,
  useNavigate,
} from "react-router-dom";
import { ChevronDown, LogOut, Package, User } from "lucide-react";
import homeCss from "../styles/home.css?inline";
import { usePageStyle } from "../hooks/usePageStyle";
import { useStorefrontEffects } from "../hooks/useStorefrontEffects";
import { useThemeToggle } from "../hooks/useTheme";
import { useAuth } from "../context/AuthContext";
import { useStore } from "../context/StoreContext";
import { getImageInfo } from "../lib/productImage";
import { showToast } from "../lib/toast";
import { api, assetUrl } from "../lib/api";
import { Drawers } from "../components/storefront/Drawers";
import {
  SupportModals,
  type ModalName,
} from "../components/storefront/SupportModals";

export function Home() {
  usePageStyle(homeCss, "tb-home-style");
  const { user, logout } = useAuth();
  const store = useStore();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const toggleTheme = useThemeToggle();
  const [theme, setTheme] = useState(
    document.documentElement.getAttribute("data-theme") ?? "light",
  );

  useEffect(() => {
    const observer = new MutationObserver(() => {
      setTheme(document.documentElement.getAttribute("data-theme") ?? "light");
    });

    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    return () => observer.disconnect();
  }, []);
  useStorefrontEffects(true);

  const [menuOpen, setMenuOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [favsOpen, setFavsOpen] = useState(false);
  const [userDropdown, setUserDropdown] = useState(false);
  const [modal, setModal] = useState<ModalName>(null);
  const [activeFilter, setActiveFilter] = useState("featured");
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const HERO_CACHE_KEY = "tb_cache_hero_v1";
  const DEFAULT_HERO_SETTINGS = {
    hero_title: "BECOMING",
    hero_subtitle: "a better you",
    hero_sublabel: "Drop 1",
    hero_description:
      "Fluid demi-couture silhouettes crafted for effortless presence.",
    hero_cta_text: "Open collection →",
    hero_text_align: "left" as "left" | "right",
  };

  const [heroImage, setHeroImage] = useState(() => {
    try {
      const raw = window.localStorage.getItem(HERO_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { image?: string };
        if (parsed.image) return parsed.image;
      }
    } catch {
      // Ignore cache read error
    }
    return "/assets/hero_banner.jpg";
  });
  const [heroSettings, setHeroSettings] = useState(() => {
    try {
      const raw = window.localStorage.getItem(HERO_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          settings?: typeof DEFAULT_HERO_SETTINGS;
        };
        if (parsed.settings?.hero_title) return parsed.settings;
      }
    } catch {
      // Ignore cache read error
    }
    return DEFAULT_HERO_SETTINGS;
  });

  useEffect(() => {
    interface HeroSettingsPayload {
      hero_image_url?: string | null;
      hero_title?: string;
      hero_subtitle?: string;
      hero_sublabel?: string;
      hero_description?: string;
      hero_cta_text?: string;
      hero_text_align?: "left" | "right";
    }

    async function loadHero() {
      try {
        const response = await api.get("/hero-image");
        const s = (response.settings ?? undefined) as
          HeroSettingsPayload | undefined;
        const rawUrl = (s?.hero_image_url ??
          (response.url as string | null | undefined) ??
          "") as string;
        const nextImg =
          typeof rawUrl === "string" && rawUrl.trim() !== ""
            ? assetUrl(rawUrl.trim()) || "/assets/hero_banner.jpg"
            : "/assets/hero_banner.jpg";
        setHeroImage(nextImg);
        const nextSettings = s
          ? {
              hero_title: s.hero_title || "BECOMING",
              hero_subtitle: s.hero_subtitle ?? "",
              hero_sublabel: s.hero_sublabel ?? "",
              hero_description: s.hero_description ?? "",
              hero_cta_text: s.hero_cta_text || "Open collection →",
              hero_text_align:
                s.hero_text_align === "right"
                  ? ("right" as const)
                  : ("left" as const),
            }
          : DEFAULT_HERO_SETTINGS;
        if (s) setHeroSettings(nextSettings);
        try {
          window.localStorage.setItem(
            HERO_CACHE_KEY,
            JSON.stringify({ image: nextImg, settings: nextSettings }),
          );
        } catch {
          // Ignore storage quota errors
        }
      } catch (err) {
        console.error("Failed to load hero settings:", err);
      }
    }

    void loadHero();
  }, []);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 768);

    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const header = document.getElementById("header");
    if (!header) return;

    const updateNavHeight = () => {
      // Only record un-scrolled header height so scroll shrinking doesn't shift layout.
      if (header.classList.contains("scrolled")) return;
      const h = Math.ceil(header.getBoundingClientRect().height);
      if (h > 0) {
        document.documentElement.style.setProperty("--nav-h", `${h}px`);
      }
    };

    updateNavHeight();
    const ro = new ResizeObserver(updateNavHeight);
    ro.observe(header);
    window.addEventListener("resize", updateNavHeight);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", updateNavHeight);
    };
  }, []);

  useEffect(() => {
    const cat = searchParams.get("category");
    if (cat) {
      setActiveFilter(cat);
    }
  }, [searchParams]);

  useEffect(() => {
    if (!location.hash) return;
    const target = document.getElementById(location.hash.slice(1));
    if (target) {
      window.setTimeout(
        () => target.scrollIntoView({ behavior: "smooth" }),
        60,
      );
    }
  }, [location.hash]);

  useEffect(() => {
    if (searchParams.get("openCart") !== "1") return;

    // Remove the query immediately so it doesn't trigger again
    navigate("/", { replace: true });

    if (user) {
      setCartOpen(true);
    } else {
      store.openAuthModal();
    }
  }, [searchParams, user, store, navigate]);

  // Close the user dropdown on any outside click.
  useEffect(() => {
    const handler = () => setUserDropdown(false);
    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  }, []);

  function handleUserNav(e: React.MouseEvent) {
    e.stopPropagation();
    if (!user) {
      store.openAuthModal();
      return;
    }
    setUserDropdown((v) => !v);
  }

  async function handleLogout() {
    await logout();
    setUserDropdown(false);
    showToast("Logged out successfully", "success");
  }

  const filterTabs =
    store.categories.length > 0
      ? store.categories.map((c) => ({ key: c.slug, label: c.label }))
      : [{ key: "all", label: "All Pieces" }];

  const effectiveFilter =
    filterTabs.some((f) => f.key === activeFilter) || activeFilter === "all"
      ? activeFilter
      : (filterTabs[0]?.key ?? "all");

  const visibleProducts = store.products.filter((p) => {
    if (effectiveFilter === "all") return true;
    const tokens = p.filters
      .toLowerCase()
      .split(/[\s,]+/)
      .filter(Boolean);
    return (
      tokens.includes(effectiveFilter.toLowerCase()) ||
      p.filters.toLowerCase().includes(effectiveFilter.toLowerCase())
    );
  });

  return (
    <>
      {/* INTRO */}
      <div id="intro" role="dialog" aria-label="Tanesha Baxi intro">
        <div id="ibg" />
        <div id="ic">
          <img
            id="mono"
            src={theme === "dark" ? "/assets/TB-02.png" : "/assets/TB-01.png"}
            alt="Tanesha Baxi Photo Logo"
          />
          <div
            id="isub"
            style={{
              color: theme === "dark" ? "#ffffff" : "#000000",
            }}
          >
            "meet your finest self"
          </div>
        </div>
        <div id="iline" />
      </div>

      {/* NAV */}
      <header id="header">
        <a href="#" aria-label="Home" className="nbrand-wrap">
          <img
            id="logoImg"
            className="nbrand-img"
            src={theme === "dark" ? "/assets/TB-04.png" : "/assets/TB-05.png"}
            alt="Tanesha Baxi"
          />
          <span className="nbrand-text">TANESHA BAXI</span>
        </a>
        <div className="nact">
          {/* <a href="#shop" className="npill"><span>Shop</span></a>
          <a href="#founder" className="npill"><span>Founder</span></a>
          <a href="#support" className="npill"><span>Support</span></a> */}
          <button
            className="npill"
            onClick={() => {
              setCartOpen(false);
              setFavsOpen(true);
            }}
          >
            <span>
              {isMobile ? (
                <>
                  ♡ <span>{store.favCount}</span>
                </>
              ) : (
                <>
                  ♡ Favourites (<span>{store.favCount}</span>)
                </>
              )}
            </span>
          </button>
          <button
            className="npill"
            onClick={() => {
              setFavsOpen(false);
              setCartOpen(true);
            }}
          >
            <span>
              {isMobile ? (
                <>
                  🛒 <span>{store.cartCount}</span>
                </>
              ) : (
                <>
                  🛒 Cart (<span>{store.cartCount}</span>)
                </>
              )}
            </span>
          </button>
          <div id="userMenu">
            <button
              className={`npill user-nav-btn${userDropdown ? " open" : ""}`}
              onClick={handleUserNav}
              aria-label={
                user
                  ? `Account menu for ${user.first_name || user.email}`
                  : "Sign in"
              }
              aria-expanded={user ? userDropdown : undefined}
            >
              <span
                className={
                  user ? "user-icon-badge signed-in" : "user-icon-badge"
                }
                aria-hidden="true"
              >
                {user ? (
                  (
                    user.first_name?.trim()?.[0] ||
                    user.email?.trim()?.[0] ||
                    "A"
                  ).toUpperCase()
                ) : (
                  <User size={15} strokeWidth={1.65} />
                )}
              </span>
              <span id="userNavText">
                {user ? user.first_name || "Account" : "Sign In"}
              </span>
              <span
                id="userArrow"
                style={{ display: user ? "inline-flex" : "none" }}
                aria-hidden="true"
              >
                <ChevronDown size={13} strokeWidth={1.75} />
              </span>
            </button>
            <div id="userDropdown" className={userDropdown ? "open" : ""}>
              <Link to="/profile">
                <User size={15} strokeWidth={1.65} aria-hidden="true" />
                <span>My Profile</span>
              </Link>
              <Link to="/orders">
                <Package size={15} strokeWidth={1.65} aria-hidden="true" />
                <span>My Orders</span>
              </Link>
              <hr />
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  void handleLogout();
                }}
              >
                <LogOut size={15} strokeWidth={1.65} aria-hidden="true" />
                <span>Logout</span>
              </a>
            </div>
          </div>
          <button
            className="ibtn"
            onClick={toggleTheme}
            aria-label="Toggle theme"
          >
            ◐
          </button>
          <button
            className="ibtn"
            onClick={() => setMenuOpen(true)}
            aria-label="Open menu"
          >
            ☰
          </button>
        </div>
      </header>

      {/* MENU OVERLAY */}
      <div
        id="moverlay"
        className={menuOpen ? "open" : ""}
        aria-hidden={!menuOpen}
      >
        <button
          id="closeMenu"
          aria-label="Close Menu"
          onClick={() => setMenuOpen(false)}
        >
          &times;
        </button>
        <div className="mcl">
          <div className="mi" style={{ borderBottom: "none", marginBottom: 0 }}>
            <span className="mi-t" style={{ pointerEvents: "none" }}>
              The Collection
            </span>
            <span className="mi-num" style={{ top: "30%" }}>
              01
            </span>
          </div>
          <div className="sub-banners">
            {filterTabs.map((f) => (
              <a
                key={f.key}
                className="sb-link"
                href="#shop"
                onClick={() => {
                  setActiveFilter(f.key);
                  setMenuOpen(false);
                }}
              >
                {f.label}
              </a>
            ))}
          </div>
          <Link className="mi" to="/about" onClick={() => setMenuOpen(false)}>
            <span className="mi-t">About &amp; Founder</span>
            <span className="mi-s">The Brand · Philosophy</span>
            <span className="mi-num">02</span>
          </Link>
          <a className="mi" href="#support" onClick={() => setMenuOpen(false)}>
            <span className="mi-t">Support</span>
            <span className="mi-s">Client Care · Orders</span>
            <span className="mi-num">03</span>
          </a>
        </div>
      </div>

      {/* MAIN */}
      <main id="main" className="home-main">
        {/* HERO */}
        <section
          id="hero"
          className={
            heroSettings.hero_text_align === "right"
              ? "hero-align-right"
              : "hero-align-left"
          }
        >
          <div className="hero-img-wrap">
            {heroImage ? (
              <img
                src={heroImage}
                className="hero-img"
                alt={heroSettings.hero_title || "Tanesha Baxi"}
                decoding="async"
                fetchPriority="high"
              />
            ) : null}
            <div className="hero-scrim" aria-hidden="true" />
          </div>
          <div className="hero-overlay-inner" />
          <a
            href="#shop"
            className="hero-scroll-cue"
            aria-label="Discover Now — scroll to collection"
            onClick={(e) => {
              e.preventDefault();
              document
                .getElementById("shop")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
          >
            <span className="hero-scroll-text">Discover Now</span>
            <span className="hero-scroll-line" aria-hidden="true" />
          </a>
        </section>

        <div className="gold-div" />

        {/* SHOP */}
        <section className="sec" id="shop">
          <div className="wrap">
            <div className="shead reveal">
              <div>
                <h2 className="stitle">The Collection</h2>
              </div>
            </div>
            <div
              className="p-filters reveal"
              style={{ transitionDelay: ".1s" }}
            >
              {filterTabs.map((f) => (
                <button
                  key={f.key}
                  className={`pf-btn${effectiveFilter === f.key ? " active" : ""}`}
                  onClick={() => setActiveFilter(f.key)}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="pgrid" id="pgrid">
              {store.productsError ? (
                <p
                  style={{
                    gridColumn: "1/-1",
                    textAlign: "center",
                    color: "#ff5555",
                    padding: "4rem 0",
                  }}
                >
                  Backend API connection failed.
                  <br />
                  Ensure the backend server is running.
                </p>
              ) : visibleProducts.length === 0 ? (
                <p
                  style={{
                    gridColumn: "1/-1",
                    textAlign: "center",
                    color: "var(--mu)",
                    padding: "5rem 0",
                    fontStyle: "italic",
                  }}
                >
                  Connecting to secure inventory database...
                </p>
              ) : (
                visibleProducts.map((p, idx) => {
                  const info = getImageInfo(p.img);
                  const isFav = store.favoriteIds.has(p.id);
                  return (
                    <article
                      className="pc reveal"
                      data-c={p.filters.toLowerCase()}
                      key={`${effectiveFilter}-${p.id}`}
                      style={{ transitionDelay: `${0.07 * (idx % 4)}s` }}
                    >
                      <Link
                        to={`/product?id=${p.id}`}
                        className={`pm ${info.cssClass}`}
                      >
                        {info.isUploaded ? (
                          <img
                            src={info.url}
                            alt={p.name}
                            referrerPolicy="no-referrer"
                            loading={idx < 4 ? "eager" : "lazy"}
                            decoding="async"
                            fetchPriority={idx < 2 ? "high" : "auto"}
                            style={{
                              width: "100%",
                              height: "100%",
                              objectFit: "cover",
                              objectPosition: "center top",
                              display: "block",
                            }}
                            className="pmfill"
                          />
                        ) : (
                          <>
                            <div className="pmfill" />
                            <div className="pfig" />
                          </>
                        )}
                        <button
                          className={`fav-toggle-btn${isFav ? " active" : ""}`}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            store.toggleFavorite(p.id);
                          }}
                        >
                          {isFav ? "♥" : "♡"}
                        </button>
                        <div className="pm-overlay">
                          <span className="pm-overlay-text">
                            View details →
                          </span>
                        </div>
                      </Link>
                      <div className="pi">
                        <div className="pmeta">{p.meta}</div>
                        <h3 className="pname">
                          <Link to={`/product?id=${p.id}`}>{p.name}</Link>
                        </h3>
                        <p className="pdesc">{p.description}</p>
                        <div className="prow">
                          <span className="pprice">
                            ₹{p.price.toLocaleString("en-IN")}
                          </span>
                          <button
                            className="pbtn"
                            onClick={(e) => {
                              e.preventDefault();
                              store.addToCart(p.id, "M");
                            }}
                          >
                            <span>Add to Cart</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </div>
        </section>

        <div className="gold-div" />

        {/* SUPPORT */}
        <section className="sec" id="support">
          <div className="wrap">
            <div className="shead reveal">
              <div>
                <h2 className="stitle">Support</h2>
              </div>
            </div>
            <div className="sgrid">
              <article
                className="scard reveal"
                style={{ transitionDelay: ".05s", cursor: "pointer" }}
                onClick={() => setModal("appointment")}
              >
                <div className="contact-head">
                  <div className="sico">✉</div>
                  <div className="contact-info">
                    <div className="contact-phone">+91 9183268890</div>
                    {/* <div className="contact-email">admin@taneshabaxi.com</div> */}
                  </div>
                </div>
                <h4>Contact Us</h4>
                <p>
                  Request a private studio consultation, fitting appointment, or
                  custom couture enquiry.
                </p>
              </article>
              <article
                className="scard reveal"
                style={{ transitionDelay: ".1s" }}
              >
                <div className="sico">✦</div>
                <h4>Customised Couture</h4>
                <p>
                  We specialise in customised couture for women, men and kids.
                  <br />
                  You can reach out to us at{" "}
                  <a href="mailto:taneshabaxi@gmail.com" className="scard-link">
                    taneshabaxi@gmail.com
                  </a>
                  <br />
                  IG-{" "}
                  <a
                    href="https://www.instagram.com/taneshabaxi/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="scard-link"
                  >
                    @taneshabaxi
                  </a>
                </p>
              </article>
            </div>
          </div>
        </section>
      </main>

      <footer>
        <div className="wrap reveal">
          <div className="fbar" />
          <div className="ftr">
            <a href="#" aria-label="Home">
              <img
                id="footerLogo"
                className="fbrand-img"
                src={
                  theme === "dark" ? "/assets/TB-02.png" : "/assets/TB-01.png"
                }
                alt="Tanesha Baxi"
              />
            </a>
            <nav className="flinks">
              <a href="#shop" className="flink">
                Collection
              </a>
              <Link to="/about" className="flink">
                About
              </Link>
              <a href="#support" className="flink">
                Support
              </a>
            </nav>
            <div className="fcopy2">
              © 2026 Tanesha Baxi. All rights reserved.
            </div>
          </div>
        </div>
      </footer>

      <Drawers
        cartOpen={cartOpen}
        favsOpen={favsOpen}
        onClose={() => {
          setCartOpen(false);
          setFavsOpen(false);
        }}
      />
      <SupportModals active={modal} onClose={() => setModal(null)} />
    </>
  );
}
