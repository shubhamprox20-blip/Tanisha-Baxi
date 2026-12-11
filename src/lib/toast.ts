/**
 * Toast notification — ported verbatim from the original scriptforyou.js so the
 * look and animation are identical. Creates a fixed container lazily and uses
 * the existing CSS variables (--sf, --bd, --tx, --gold, --cherry).
 */
export function showToast(
  message: string,
  type: "success" | "error" = "success",
): void {
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.style.cssText =
      "position:fixed;bottom:clamp(0.75rem,3vw,2rem);right:clamp(0.75rem,3vw,2rem);max-width:calc(100vw - 1.5rem);z-index:9999;display:flex;flex-direction:column;gap:0.75rem;pointer-events:none;";
    document.body.appendChild(container);
  }

  const toast = document.createElement("div");
  toast.style.cssText =
    "background:var(--sf,#1b1312);border:1px solid var(--bd,rgba(216,181,91,0.2));color:var(--tx,#f9f5f2);padding:0.9rem 1.25rem;border-radius:var(--r-md,12px);font-size:0.875rem;box-shadow:var(--sh,0 16px 40px rgba(0,0,0,0.4));transform:translateY(20px);opacity:0;transition:all 0.4s cubic-bezier(0.16, 1, 0.3, 1);display:flex;align-items:center;gap:0.75rem;pointer-events:auto;min-width:min(280px,calc(100vw - 1.5rem));max-width:100%;box-sizing:border-box;border-left:4px solid var(--gold,#d8b55b);";
  if (type === "error") {
    toast.style.borderLeftColor = "var(--cherry)";
  }

  const icon = document.createElement("span");
  icon.textContent = type === "success" ? "✓" : "⚠️";
  icon.style.color = type === "success" ? "var(--gold)" : "var(--cherry)";
  icon.style.fontWeight = "bold";

  const text = document.createElement("span");
  text.textContent = message;

  toast.appendChild(icon);
  toast.appendChild(text);
  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.style.transform = "translateY(0)";
    toast.style.opacity = "1";
  });

  setTimeout(() => {
    toast.style.transform = "translateY(-20px)";
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 400);
  }, 4000);
}
