import { useState } from "react";
import { api } from "../../lib/api";
import {
  signInWithGooglePopup,
  upsertFirestoreUserProfile,
} from "../../lib/firebase";
import { showToast } from "../../lib/toast";
import { useStore } from "../../context/StoreContext";

export function AuthModal() {
  const { authModalOpen, closeAuthModal, completeAuthModal, refreshAuth } =
    useStore();
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!authModalOpen) return null;

  async function handleGoogleContinue() {
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const { idToken } = await signInWithGooglePopup();
      const res = await api.post("/auth/google", { idToken });
      await upsertFirestoreUserProfile().catch(() => undefined);
      await refreshAuth();
      showToast(res.message || "Signed in with Google", "success");
      completeAuthModal();
    } catch (err) {
      const code = (err as { code?: string })?.code ?? "";
      let message = (err as Error).message || "Could not sign in with Google.";
      if (code === "auth/popup-closed-by-user") {
        message =
          "Sign-in window was closed before completing. Please try again and keep the Google pop-up open until it finishes.";
      } else if (code === "auth/cancelled-popup-request") {
        message =
          "Another sign-in window is already open. Please finish or close it and try again.";
      } else if (code === "auth/popup-blocked") {
        message =
          "Pop-up was blocked by your browser. Please allow pop-ups for this site and try again.";
      } else if (code === "auth/unauthorized-domain") {
        message =
          "This domain is not authorized for Google Sign-In yet. Please open the app from its authorized URL or add the domain in Firebase Auth settings.";
      }
      setErrorMsg(message);
      showToast(message, "error");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      id="authModal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="authModalTitle"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 950,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "1.25rem",
      }}
    >
      <div
        onClick={closeAuthModal}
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
          width: "min(440px, 100%)",
          background: "var(--sf, #fbf7f2)",
          color: "var(--tx, #1d1615)",
          border: "1px solid var(--bd, rgba(29, 22, 21, 0.14))",
          borderRadius: "10px",
          padding: "2.25rem 2rem",
          boxShadow: "0 24px 60px rgba(0, 0, 0, 0.32)",
          zIndex: 1,
          textAlign: "center",
        }}
      >
        <button
          type="button"
          onClick={closeAuthModal}
          aria-label="Close sign in dialog"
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
            lineHeight: 1,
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
            marginBottom: "0.55rem",
            fontFamily: "var(--fb, Inter, sans-serif)",
          }}
        >
          Tanesha Baxi Atelier
        </div>

        <h2
          id="authModalTitle"
          style={{
            fontFamily: "var(--fd, 'Cormorant Garamond', serif)",
            fontSize: "2rem",
            fontWeight: 400,
            margin: "0 0 0.65rem",
            lineHeight: 1.15,
          }}
        >
          Client Access
        </h2>

        <p
          style={{
            fontSize: "0.88rem",
            lineHeight: 1.55,
            color: "var(--mu, #6f615e)",
            margin: "0 0 1.6rem",
            fontFamily: "var(--fb, Inter, sans-serif)",
          }}
        >
          Sign in or create your client account seamlessly with Google to place
          orders, save favourites, and track atelier dispatches.
        </p>

        {errorMsg && (
          <div
            style={{
              marginBottom: "1rem",
              padding: "0.65rem 0.85rem",
              borderRadius: "6px",
              fontSize: "0.8rem",
              background: "rgba(180, 35, 24, 0.1)",
              color: "#b42318",
              border: "1px solid rgba(180, 35, 24, 0.25)",
              textAlign: "left",
            }}
          >
            {errorMsg}
          </div>
        )}

        <button
          type="button"
          onClick={handleGoogleContinue}
          disabled={submitting}
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "0.75rem",
            padding: "0.9rem 1.25rem",
            borderRadius: "6px",
            border: "1px solid var(--bd, rgba(29, 22, 21, 0.2))",
            background: "#ffffff",
            color: "#1f1f1f",
            fontFamily: "var(--fb, Inter, sans-serif)",
            fontSize: "0.92rem",
            fontWeight: 500,
            cursor: submitting ? "wait" : "pointer",
            boxShadow: "0 2px 10px rgba(0, 0, 0, 0.08)",
            opacity: submitting ? 0.72 : 1,
            transition: "transform 0.15s ease, box-shadow 0.15s ease",
          }}
        >
          <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
            <path
              fill="#EA4335"
              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
            />
            <path
              fill="#4285F4"
              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
            />
            <path
              fill="#FBBC05"
              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
            />
            <path
              fill="#34A853"
              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
            />
          </svg>
          <span>
            {submitting ? "Signing in with Google…" : "Continue with Google"}
          </span>
        </button>

        <div
          style={{
            marginTop: "1.25rem",
            fontSize: "0.75rem",
            color: "var(--mu, #6f615e)",
            fontFamily: "var(--fb, Inter, sans-serif)",
          }}
        >
          Your delivery address will be requested securely at checkout.
        </div>
      </div>
    </div>
  );
}
