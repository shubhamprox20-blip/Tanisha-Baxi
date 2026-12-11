import { useState } from "react";
import { Link } from "react-router-dom";
import { useThemeToggle } from "../../hooks/useTheme";
import { useAuth } from "../../context/AuthContext";
import { showToast } from "../../lib/toast";

type Active = "dashboard" | "inventory" | "clients";

/** Shared admin top nav, matching the original Operations Hub markup. */
export function AdminNav({ active }: { active: Active }) {
  const toggleTheme = useThemeToggle();
  const { logout } = useAuth();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await logout();
      showToast("Signed out of admin panel");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <nav className="nav">
      <div className="brand">
        Tanesha Baxi <span>Operations Hub</span>
      </div>
      <div className="nv-right">
        <div className="nv-links">
          <Link to="/">← Return to Storefront</Link>
          <Link to="/admin" className={active === "dashboard" ? "active" : ""}>
            Dashboard
          </Link>
          <Link
            to="/inventory"
            className={active === "inventory" ? "active" : ""}
          >
            Inventory
          </Link>
          <Link to="/clients" className={active === "clients" ? "active" : ""}>
            Clients
          </Link>
        </div>
        <button
          className="ibtn"
          onClick={toggleTheme}
          aria-label="Toggle theme"
        >
          ◐
        </button>
        <button
          type="button"
          className="admin-signout-btn"
          onClick={handleSignOut}
          disabled={signingOut}
          aria-label="Sign out of admin panel"
        >
          {signingOut ? "Signing out…" : "Sign Out"}
        </button>
      </div>
    </nav>
  );
}
