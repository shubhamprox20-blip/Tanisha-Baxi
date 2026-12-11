import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { showToast } from "../../lib/toast";
import { useAuth } from "../../context/AuthContext";

export interface ShippingAddressForm {
  recipient_name: string;
  phone: string;
  house: string;
  street: string;
  landmark: string;
  city: string;
  state: string;
  pincode: string;
  country: string;
}

interface ShippingAddressModalProps {
  open: boolean;
  itemSummary: string;
  totalRupees: number;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (address: ShippingAddressForm) => Promise<void>;
}

const EMPTY_FORM: ShippingAddressForm = {
  recipient_name: "",
  phone: "",
  house: "",
  street: "",
  landmark: "",
  city: "",
  state: "",
  pincode: "",
  country: "India",
};

export function ShippingAddressModal({
  open,
  itemSummary,
  totalRupees,
  submitting,
  onClose,
  onConfirm,
}: ShippingAddressModalProps) {
  const { user } = useAuth();
  const [form, setForm] = useState<ShippingAddressForm>(EMPTY_FORM);
  const [loadingProfile, setLoadingProfile] = useState(false);

  useEffect(() => {
    if (!open || !user) return;
    let cancelled = false;
    setLoadingProfile(true);

    api
      .get<Record<string, unknown>>("/profile")
      .then((res) => {
        if (cancelled) return;
        const p = (res.data ?? {}) as Record<string, string | null | undefined>;
        const fullName = [p.first_name, p.last_name]
          .filter(Boolean)
          .join(" ")
          .trim();
        setForm({
          recipient_name:
            fullName ||
            [user.first_name, user.last_name].filter(Boolean).join(" ").trim(),
          phone: p.phone || user.phone || "",
          house: p.house || "",
          street: p.street || "",
          landmark: p.landmark || "",
          city: p.city || "",
          state: p.state || "",
          pincode: p.pincode || "",
          country: p.country || "India",
        });
      })
      .catch(() => {
        if (cancelled) return;
        setForm({
          ...EMPTY_FORM,
          recipient_name: [user.first_name, user.last_name]
            .filter(Boolean)
            .join(" ")
            .trim(),
          phone: user.phone || "",
        });
      })
      .finally(() => {
        if (!cancelled) setLoadingProfile(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, user]);

  if (!open) return null;

  const setField =
    (key: keyof ShippingAddressForm) => (e: { target: { value: string } }) =>
      setForm((prev) => ({ ...prev, [key]: e.target.value }));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const required: Array<[keyof ShippingAddressForm, string]> = [
      ["recipient_name", "Full Name"],
      ["phone", "Phone Number"],
      ["house", "House / Flat / Studio"],
      ["street", "Street / Area"],
      ["city", "City"],
      ["state", "State"],
      ["pincode", "Pincode"],
      ["country", "Country"],
    ];
    for (const [key, label] of required) {
      if (!form[key].trim()) {
        showToast(`Please enter your ${label}.`, "error");
        return;
      }
    }
    await onConfirm({
      recipient_name: form.recipient_name.trim(),
      phone: form.phone.trim(),
      house: form.house.trim(),
      street: form.street.trim(),
      landmark: form.landmark.trim(),
      city: form.city.trim(),
      state: form.state.trim(),
      pincode: form.pincode.trim(),
      country: form.country.trim() || "India",
    });
  }

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "0.72rem 0.85rem",
    borderRadius: "6px",
    border: "1px solid var(--bd, rgba(29, 22, 21, 0.16))",
    background: "var(--bg, #f5f0e8)",
    color: "var(--tx, #1d1615)",
    fontSize: "0.88rem",
    fontFamily: "var(--fb, Inter, sans-serif)",
    outline: "none",
    boxSizing: "border-box",
  };

  const labelStyle: React.CSSProperties = {
    display: "block",
    fontSize: "0.72rem",
    textTransform: "uppercase",
    letterSpacing: "0.08em",
    color: "var(--mu, #6f615e)",
    marginBottom: "0.35rem",
    fontFamily: "var(--fb, Inter, sans-serif)",
  };

  return (
    <div
      id="shippingAddressModal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shippingModalTitle"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 960,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "1rem",
      }}
    >
      <div
        onClick={() => {
          if (!submitting) onClose();
        }}
        style={{
          position: "absolute",
          inset: 0,
          background: "rgba(18, 10, 10, 0.72)",
          backdropFilter: "blur(6px)",
        }}
      />
      <div
        style={{
          position: "relative",
          width: "min(580px, 100%)",
          maxHeight: "92vh",
          overflowY: "auto",
          background: "var(--sf, #fbf7f2)",
          color: "var(--tx, #1d1615)",
          border: "1px solid var(--bd, rgba(29, 22, 21, 0.14))",
          borderRadius: "10px",
          padding: "2rem",
          boxShadow: "0 24px 60px rgba(0, 0, 0, 0.35)",
          zIndex: 1,
        }}
      >
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          aria-label="Close shipping address dialog"
          style={{
            position: "absolute",
            top: "1rem",
            right: "1rem",
            background: "transparent",
            border: "none",
            color: "var(--mu, #6f615e)",
            fontSize: "1.1rem",
            cursor: "pointer",
            padding: "0.25rem 0.45rem",
          }}
        >
          ✕
        </button>

        <div
          style={{
            fontSize: "0.7rem",
            letterSpacing: "0.18em",
            textTransform: "uppercase",
            color: "var(--gold, #990000)",
            marginBottom: "0.4rem",
            fontFamily: "var(--fb, Inter, sans-serif)",
          }}
        >
          Atelier Dispatch Details
        </div>

        <h2
          id="shippingModalTitle"
          style={{
            fontFamily: "var(--fd, 'Cormorant Garamond', serif)",
            fontSize: "1.85rem",
            fontWeight: 400,
            margin: "0 0 1rem",
          }}
        >
          Where should we dispatch your order?
        </h2>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "1rem",
            padding: "0.85rem 1rem",
            marginBottom: "1.25rem",
            borderRadius: "6px",
            background: "rgba(216, 181, 91, 0.08)",
            border: "1px solid var(--bd, rgba(29, 22, 21, 0.12))",
            fontSize: "0.88rem",
            fontFamily: "var(--fb, Inter, sans-serif)",
          }}
        >
          <span style={{ fontWeight: 500 }}>{itemSummary}</span>
          <span
            style={{
              fontWeight: 600,
              color: "var(--gold, #990000)",
              whiteSpace: "nowrap",
            }}
          >
            ₹{totalRupees.toLocaleString("en-IN")}
          </span>
        </div>

        {loadingProfile ? (
          <div
            style={{
              padding: "1.5rem 0",
              textAlign: "center",
              color: "var(--mu, #6f615e)",
              fontSize: "0.9rem",
            }}
          >
            Loading your saved details…
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                gap: "0.85rem",
              }}
            >
              <div>
                <label style={labelStyle}>Recipient Full Name *</label>
                <input
                  style={inputStyle}
                  value={form.recipient_name}
                  onChange={setField("recipient_name")}
                  placeholder="e.g. Ananya Mehra"
                />
              </div>
              <div>
                <label style={labelStyle}>Phone Number *</label>
                <input
                  style={inputStyle}
                  type="tel"
                  value={form.phone}
                  onChange={setField("phone")}
                  placeholder="+91 98XXXXXXXX"
                />
              </div>
              <div>
                <label style={labelStyle}>House / Flat / Building *</label>
                <input
                  style={inputStyle}
                  value={form.house}
                  onChange={setField("house")}
                  placeholder="Apartment or house number"
                />
              </div>
              <div>
                <label style={labelStyle}>Street / Locality *</label>
                <input
                  style={inputStyle}
                  value={form.street}
                  onChange={setField("street")}
                  placeholder="Road, colony, sector"
                />
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={labelStyle}>Landmark (Optional)</label>
                <input
                  style={inputStyle}
                  value={form.landmark}
                  onChange={setField("landmark")}
                  placeholder="Near landmark or gate instructions"
                />
              </div>
              <div>
                <label style={labelStyle}>City *</label>
                <input
                  style={inputStyle}
                  value={form.city}
                  onChange={setField("city")}
                  placeholder="City"
                />
              </div>
              <div>
                <label style={labelStyle}>State *</label>
                <input
                  style={inputStyle}
                  value={form.state}
                  onChange={setField("state")}
                  placeholder="State"
                />
              </div>
              <div>
                <label style={labelStyle}>Pincode *</label>
                <input
                  style={inputStyle}
                  value={form.pincode}
                  onChange={setField("pincode")}
                  placeholder="Postal code"
                />
              </div>
              <div>
                <label style={labelStyle}>Country *</label>
                <input
                  style={inputStyle}
                  value={form.country}
                  onChange={setField("country")}
                  placeholder="Country"
                />
              </div>
            </div>

            <p
              style={{
                marginTop: "1rem",
                fontSize: "0.78rem",
                color: "var(--mu, #6f615e)",
                textAlign: "right",
              }}
            >
              Next step: secure payment via Razorpay before your order is
              placed.
            </p>

            <div
              style={{
                display: "flex",
                gap: "0.75rem",
                marginTop: "0.85rem",
                justifyContent: "flex-end",
                flexWrap: "wrap",
              }}
            >
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                style={{
                  padding: "0.85rem 1.25rem",
                  borderRadius: "4px",
                  border: "1px solid var(--bd, rgba(29, 22, 21, 0.2))",
                  background: "transparent",
                  color: "var(--tx, #1d1615)",
                  fontSize: "0.84rem",
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                style={{
                  padding: "0.85rem 1.65rem",
                  borderRadius: "4px",
                  border: "none",
                  background: "var(--gold, #990000)",
                  color: "#ffffff",
                  fontSize: "0.84rem",
                  fontWeight: 500,
                  letterSpacing: "0.1em",
                  textTransform: "uppercase",
                  cursor: submitting ? "wait" : "pointer",
                  opacity: submitting ? 0.72 : 1,
                }}
              >
                {submitting ? "Opening Razorpay…" : "Proceed to Payment"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
