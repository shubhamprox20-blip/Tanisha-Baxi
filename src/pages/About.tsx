import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, LogOut, Package, User } from "lucide-react";
import homeCss from "../styles/home.css?inline";
import { usePageStyle } from "../hooks/usePageStyle";
import { useThemeToggle } from "../hooks/useTheme";
import { useAuth } from "../context/AuthContext";
import { useStore } from "../context/StoreContext";
import { api, assetUrl } from "../lib/api";
import { showToast } from "../lib/toast";
import { Drawers } from "../components/storefront/Drawers";

const ABOUT_IMAGES_CACHE_KEY = "tb_cache_about_images_v1";
const DEFAULT_BRAND_IMAGE = "/assets/brand_heritage.png";
const DEFAULT_FOUNDER_IMAGE = "/assets/founder.png";

function readCachedAboutImages(): { brand: string; founder: string } {
  try {
    const raw = window.localStorage.getItem(ABOUT_IMAGES_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        brand?: string;
        founder?: string;
      };
      return {
        brand: parsed.brand || DEFAULT_BRAND_IMAGE,
        founder: parsed.founder || DEFAULT_FOUNDER_IMAGE,
      };
    }
  } catch {
    // Ignore storage access errors
  }
  return { brand: DEFAULT_BRAND_IMAGE, founder: DEFAULT_FOUNDER_IMAGE };
}

export function About() {
  usePageStyle(homeCss, "tb-home-style");
  const { user, logout } = useAuth();
  const store = useStore();
  const toggleTheme = useThemeToggle();
  const [theme, setTheme] = useState(
    document.documentElement.getAttribute("data-theme") ?? "light",
  );

  const [menuOpen, setMenuOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [favsOpen, setFavsOpen] = useState(false);
  const [userDropdown, setUserDropdown] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [aboutImages, setAboutImages] = useState<{
    brand: string;
    founder: string;
  }>(() => readCachedAboutImages());

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    let active = true;
    async function loadAboutImages() {
      try {
        const res = await api.get<{
          brand_image_url?: string | null;
          founder_image_url?: string | null;
        }>("/about-images");
        if (!active) return;
        const payload = res.data;
        const next = {
          brand:
            typeof payload?.brand_image_url === "string" &&
            payload.brand_image_url.trim()
              ? assetUrl(payload.brand_image_url.trim()) || DEFAULT_BRAND_IMAGE
              : DEFAULT_BRAND_IMAGE,
          founder:
            typeof payload?.founder_image_url === "string" &&
            payload.founder_image_url.trim()
              ? assetUrl(payload.founder_image_url.trim()) ||
                DEFAULT_FOUNDER_IMAGE
              : DEFAULT_FOUNDER_IMAGE,
        };
        setAboutImages(next);
        try {
          window.localStorage.setItem(
            ABOUT_IMAGES_CACHE_KEY,
            JSON.stringify(next),
          );
        } catch {
          // Ignore storage quota errors
        }
      } catch {
        // Keep cached or default images if API fails
      }
    }
    void loadAboutImages();
    return () => {
      active = false;
    };
  }, []);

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

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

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

  return (
    <>
      {/* NAV */}
      <header id="header">
        <Link to="/" aria-label="Home" className="nbrand-wrap">
          <img
            id="logoImg"
            className="nbrand-img"
            src={theme === "dark" ? "/assets/TB-04.png" : "/assets/TB-05.png"}
            alt="Tanesha Baxi"
          />
          <span className="nbrand-text">TANESHA BAXI</span>
        </Link>
        <div className="nact">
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
              <Link
                key={f.key}
                className="sb-link"
                to={`/?category=${encodeURIComponent(f.key)}#shop`}
                onClick={() => setMenuOpen(false)}
              >
                {f.label}
              </Link>
            ))}
          </div>
          <Link className="mi" to="/about" onClick={() => setMenuOpen(false)}>
            <span className="mi-t">About &amp; Founder</span>
            <span className="mi-s">The Brand · Philosophy</span>
            <span className="mi-num">02</span>
          </Link>
          <Link
            className="mi"
            to="/#support"
            onClick={() => setMenuOpen(false)}
          >
            <span className="mi-t">Support</span>
            <span className="mi-s">Client Care · Orders</span>
            <span className="mi-num">03</span>
          </Link>
        </div>
      </div>

      {/* MAIN */}
      <main id="main" className="about-main">
        <div className="about-shell">
          <div className="about-back-row">
            <Link to="/" className="about-back-link">
              ← Back to Storefront
            </Link>
          </div>

          {/* 1. ABOUT THE BRAND (TOP) */}
          <section
            className="about-brand-sec"
            aria-labelledby="about-brand-heading"
          >
            <div className="about-brand-copy">
              <h1 id="about-brand-heading" className="about-title">
                About the Brand
              </h1>
              <div className="about-prose">
                <p>
                  We are demi-couture womenswear brand built on the idea of
                  being a little bit of everything. In a world that constantly
                  asks you to define your style, to fit into one box, to choose
                  one version of yourself, what do you choose?
                </p>
                <p>
                  Truth be, you were never meant to be just one thing. You are
                  shaped by everything you&apos;ve seen, everyone you&apos;ve
                  met, every place you&apos;ve been, every story you&apos;ve
                  loved. You are an amalgamation of all of these experiences. We
                  respect individuality and refuse to confine you to a single
                  style. The brand focuses on creating value-for-money pieces
                  using quality materials, couture-level finishings, and
                  customized fits.
                </p>
                <p>
                  We build our pieces with longevity and keeping in mind the
                  diverse needs of todays clients.
                  <br />
                  We make a little bit of everything!!
                </p>
                <p className="about-signature">
                  Tanesha Baxi is not one identity. It is fluid and layered. It
                  is human. We are a little bit of everything.
                </p>
              </div>
            </div>

            <div className="about-brand-media">
              <div className="about-brand-frame">
                <img
                  src={aboutImages.brand}
                  alt="Tanesha Baxi Brand Heritage"
                  loading="eager"
                  referrerPolicy="no-referrer"
                />
              </div>
            </div>
          </section>

          <div className="about-divider" aria-hidden="true" />

          {/* 2. ABOUT THE FOUNDER (BELOW) */}
          <section
            id="founder"
            className="about-founder-sec"
            aria-labelledby="about-founder-heading"
          >
            <div className="about-founder-media">
              <div className="about-founder-frame">
                <img
                  src={aboutImages.founder}
                  alt="Tanesha Baxi"
                  loading="eager"
                  referrerPolicy="no-referrer"
                />
                <div className="fglow" aria-hidden="true" />
              </div>
            </div>

            <div className="about-founder-copy">
              <p className="about-kicker">The Founder · Designer</p>
              <h2 id="about-founder-heading" className="about-title">
                Tanesha Baxi
              </h2>
              <div className="about-prose">
                <p>
                  Fashion designer, the founder and someone who&apos;s always
                  believed that fashion is much more than clothing. I&apos;ve
                  always been drawn to art in every form dance, painting,
                  theatre, storytelling and I think fashion is simply another
                  way of expressing what&apos;s already within us.
                </p>
                <p>
                  I&apos;m a graduate of NIFT, where I specialized in Fashion
                  Design and Couture. Over the years, I&apos;ve worked across
                  design and styling with multiple brands such as Sahil Kochhar,
                  ACQUIRE, AMRTA, and I was also a finalist for the LIVA Miss
                  Diva Fashion Designer 2024. Every experience has shaped the
                  way I think about fashion, but more importantly, it&apos;s
                  strengthened what I&apos;ve always believed.
                </p>
                <p>
                  I love femininity, I love sensuality, and I love creating
                  clothes that make women feel comfortable, confident, and
                  completely themselves. If my work can help someone express who
                  they are a little more honestly, then I&apos;ve done what I
                  came here to do.
                </p>
              </div>
            </div>
          </section>
        </div>
      </main>

      <footer>
        <div className="wrap">
          <div className="fbar" />
          <div className="ftr">
            <Link to="/" aria-label="Home">
              <img
                id="footerLogo"
                className="fbrand-img"
                src={
                  theme === "dark" ? "/assets/TB-02.png" : "/assets/TB-01.png"
                }
                alt="Tanesha Baxi"
              />
            </Link>
            <nav className="flinks">
              <Link to="/#shop" className="flink">
                Collection
              </Link>
              <Link to="/about" className="flink">
                About
              </Link>
              <Link to="/#support" className="flink">
                Support
              </Link>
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
    </>
  );
}
